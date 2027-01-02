/**
 * @file einvoicing.routes.test.ts
 * @description Route tests for /api/einvoicing/profile: unknown profile reads as INCOMPLETE, a write yields the right schedule, validation rejects bad input, and another company never sees or changes this company's profile. Uses two test_ companies and removes only what it created.
 * @module @atlas/modules/einvoicing/routes.test
 * @see docs/superpowers/specs/2026-12-26-b2b-einvoicing-phase-1-scope-design.md
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../../middleware/auth.js", () => ({
  authMiddleware: vi.fn(
    async (req: { user?: unknown; headers: Record<string, unknown> }) => {
      req.user = req.headers["x-test-foreign"]
        ? {
            id: "test-einv-foreign",
            role: "COMPLIANCE",
            companyId: "test_einv_co_b",
          }
        : {
            id: "test-einv-user",
            role: "COMPLIANCE",
            companyId: "test_einv_co",
          };
    },
  ),
  requireRole: vi.fn(() => async () => {}),
}));

import { eq, inArray } from "drizzle-orm";
import app from "../../app.js";
import { db } from "../../db/index.js";
import { companies } from "../../db/schema/core/entities.js";
import { einvoicingProfiles } from "../../db/schema/einvoicing.js";

// ==== 1. FIXTURES ====

const COMPANIES = ["test_einv_co", "test_einv_co_b"];
const FOREIGN = { "x-test-foreign": "1" };

interface ProfileView {
  profile: {
    priorYearVatTurnoverEur: number | null;
    entityKind: string | null;
    channelMode: string | null;
  };
  applicability: { status: string; issueReceiveFrom: string | null };
  obligationsToday: { issueReceive: boolean };
}

async function getProfile(headers: Record<string, string> = {}) {
  const res = await app.inject({
    method: "GET",
    url: "/api/einvoicing/profile",
    headers,
  });
  return res;
}

async function putProfile(payload: unknown) {
  return app.inject({
    method: "PUT",
    url: "/api/einvoicing/profile",
    payload: payload as Record<string, unknown>,
  });
}

// ==== 2. TESTS ====

describe("E-invoicing profile routes", () => {
  beforeAll(async () => {
    await app.ready();
    await db
      .insert(companies)
      .values(COMPANIES.map((id) => ({ id, name: `Test ${id}` })))
      .onConflictDoNothing();
  }, 60_000);

  afterAll(async () => {
    await db
      .delete(einvoicingProfiles)
      .where(inArray(einvoicingProfiles.companyId, COMPANIES));
    await db.delete(companies).where(inArray(companies.id, COMPANIES));
    await app.close();
  });

  it("reads an unknown profile as INCOMPLETE with no dates", async () => {
    await db
      .delete(einvoicingProfiles)
      .where(eq(einvoicingProfiles.companyId, "test_einv_co"));
    const res = await getProfile();
    expect(res.statusCode).toBe(200);
    const body = res.json() as ProfileView;
    expect(body.profile.priorYearVatTurnoverEur).toBeNull();
    expect(body.applicability.status).toBe("INCOMPLETE");
    expect(body.applicability.issueReceiveFrom).toBeNull();
  });

  it("stores turnover above EUR 8,000,000 and returns the 2027 schedule", async () => {
    const res = await putProfile({
      priorYearVatTurnoverEur: 9_000_000,
      entityKind: null,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as ProfileView;
    expect(body.profile.priorYearVatTurnoverEur).toBe(9_000_000);
    expect(body.applicability.status).toBe("DETERMINED");
    expect(body.applicability.issueReceiveFrom).toBe("2027-10-06");
    expect(typeof body.obligationsToday.issueReceive).toBe("boolean");

    const again = (await getProfile()).json() as ProfileView;
    expect(again.profile.priorYearVatTurnoverEur).toBe(9_000_000);
  });

  it("keeps a rest-group tenant INCOMPLETE until the entity kind is set", async () => {
    const res = await putProfile({
      priorYearVatTurnoverEur: 1_000,
      entityKind: null,
    });
    expect((res.json() as ProfileView).applicability.status).toBe("INCOMPLETE");

    const full = await putProfile({
      priorYearVatTurnoverEur: 1_000,
      entityKind: "INDIVIDUAL",
    });
    const body = full.json() as ProfileView;
    expect(body.applicability.status).toBe("DETERMINED");
    expect(body.applicability.issueReceiveFrom).toBe("2028-10-06");
  });

  it("rejects negative turnover and unknown entity kinds with 400", async () => {
    expect(
      (await putProfile({ priorYearVatTurnoverEur: -5, entityKind: null }))
        .statusCode,
    ).toBe(400);
    expect(
      (await putProfile({ priorYearVatTurnoverEur: 1, entityKind: "TRUST" }))
        .statusCode,
    ).toBe(400);
  });

  it("never exposes or changes another company's profile", async () => {
    await putProfile({ priorYearVatTurnoverEur: 9_000_000, entityKind: null });
    const foreign = (await getProfile(FOREIGN)).json() as ProfileView;
    expect(foreign.profile.priorYearVatTurnoverEur).toBeNull();
    expect(foreign.applicability.status).toBe("INCOMPLETE");
  });

  it("ignores a companyId sent in the body; the caller's company is the only one written", async () => {
    await db
      .delete(einvoicingProfiles)
      .where(eq(einvoicingProfiles.companyId, "test_einv_co_b"));
    const res = await putProfile({
      priorYearVatTurnoverEur: 1,
      entityKind: null,
      companyId: "test_einv_co_b",
    });
    expect(res.statusCode).toBe(200);
    const rows = await db
      .select()
      .from(einvoicingProfiles)
      .where(eq(einvoicingProfiles.companyId, "test_einv_co_b"));
    expect(rows).toHaveLength(0);
  });

  it("stores, preserves when omitted, clears on null, and rejects invalid channelMode", async () => {
    const saved = await putProfile({
      priorYearVatTurnoverEur: 9_000_000,
      entityKind: "LEGAL_ENTITY",
      channelMode: "SPFE",
    });
    expect(saved.statusCode).toBe(200);
    expect((saved.json() as ProfileView).profile.channelMode).toBe("SPFE");

    const preserved = await putProfile({
      priorYearVatTurnoverEur: 9_500_000,
      entityKind: "LEGAL_ENTITY",
    });
    expect(preserved.statusCode).toBe(200);
    expect((preserved.json() as ProfileView).profile.channelMode).toBe("SPFE");

    const cleared = await putProfile({
      priorYearVatTurnoverEur: 9_500_000,
      entityKind: "LEGAL_ENTITY",
      channelMode: null,
    });
    expect(cleared.statusCode).toBe(200);
    expect((cleared.json() as ProfileView).profile.channelMode).toBeNull();

    const invalid = await putProfile({
      priorYearVatTurnoverEur: 9_500_000,
      entityKind: "LEGAL_ENTITY",
      channelMode: "UNKNOWN",
    });
    expect(invalid.statusCode).toBe(400);
  });

  it("evaluates per-invoice scope using the caller company's profile", async () => {
    await putProfile({
      priorYearVatTurnoverEur: 9_000_000,
      entityKind: "LEGAL_ENTITY",
      channelMode: "SPFE",
    });

    const reqRes = await app.inject({
      method: "POST",
      url: "/api/einvoicing/scope/evaluate",
      payload: {
        recipient: { isBusiness: true, establishmentCountry: "ES" },
        invoiceDate: "2027-10-06",
      },
    });
    expect(reqRes.statusCode).toBe(200);
    expect(reqRes.json()).toMatchObject({
      status: "REQUIRED",
      pdfCompanionRequired: true,
      statusReportingRequired: true,
      ruleId: "EINV-SCOPE-OVER-8M",
    });

    const foreignRes = await app.inject({
      method: "POST",
      url: "/api/einvoicing/scope/evaluate",
      headers: FOREIGN,
      payload: {
        recipient: { isBusiness: true, establishmentCountry: "ES" },
        invoiceDate: "2027-10-06",
      },
    });
    expect(foreignRes.statusCode).toBe(200);
    expect(foreignRes.json()).toMatchObject({
      status: "INCOMPLETE",
    });

    const exemptRes = await app.inject({
      method: "POST",
      url: "/api/einvoicing/scope/evaluate",
      payload: {
        recipient: { isBusiness: true, establishmentCountry: "DE" },
        invoiceDate: "2028-02-01",
      },
    });
    expect(exemptRes.statusCode).toBe(200);
    expect(exemptRes.json()).toMatchObject({
      status: "EXEMPT",
      exemptionCode: "RECIPIENT_NOT_ESTABLISHED_ES",
    });
  });
});
