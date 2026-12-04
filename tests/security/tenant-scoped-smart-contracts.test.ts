/**
 * @file tenant-scoped-smart-contracts.test.ts
 * @description Proves MLETR transferable records only reach a tenant-bound
 * caller when they belong to its company's shipments, whether named in the
 * path, the query or the body, and that the shared smart escrow sandbox only
 * takes commands from operator staff.
 * @see {@link docs/adr/0076-central-tenant-isolation-guard.md}
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import jwt from "jsonwebtoken";
import { randomBytes } from "node:crypto";
import { eq, inArray } from "drizzle-orm";

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  process.env.JWT_SECRET = "atlas-tenant-guard-test-jwt-secret-32chars-min";
}

import app from "../../src/app.js";
import { db } from "../../src/db/index.js";
import {
  companies,
  mletrEndorsementsLedger,
  mletrTransferableRecords,
  shipments,
} from "../../src/db/schema/index.js";
import { getJWTConfig } from "../../src/config/jwt.js";

// ============================================================================
// 1. FIXTURES
// ============================================================================

const suffix = randomBytes(4).toString("hex");
const OWNER_CO = `test_tenant_sc_owner_${suffix}`;
const FOREIGN_CO = `test_tenant_sc_foreign_${suffix}`;
const shipmentId = `test_tenant_sc_shp_${suffix}`;
const recordId = `test_tenant_sc_mletr_${suffix}`;

function token(payload: { id: string; role: string; companyId?: string }) {
  return `Bearer ${jwt.sign(payload, getJWTConfig().secret, { expiresIn: "1h" })}`;
}

// Staff roles so write probes pass route-rbac; all but c-1 stay tenant-bound.
const ownerAuth = token({
  id: "test_tenant_sc_owner",
  role: "OPERATIONS",
  companyId: OWNER_CO,
});
const foreignAuth = token({
  id: "test_tenant_sc_foreign",
  role: "OPERATIONS",
  companyId: FOREIGN_CO,
});
const operatorStaffAuth = token({
  id: "test_tenant_sc_staff",
  role: "OPERATIONS",
  companyId: "c-1",
});

beforeAll(async () => {
  await app.ready();
  await db
    .insert(companies)
    .values([
      { id: OWNER_CO, name: "Tenant Smart Contracts Owner Co" },
      { id: FOREIGN_CO, name: "Tenant Smart Contracts Foreign Co" },
    ])
    .onConflictDoNothing();
  await db.insert(shipments).values({
    id: shipmentId,
    companyId: OWNER_CO,
    status: "IN_TRANSIT",
    origin: "CNSHA",
    destination: "ESVLC",
  });
  await db.insert(mletrTransferableRecords).values({
    id: recordId,
    shipmentId,
    documentReference: `HBL-SC-${suffix}`,
    currentHolder: "Tenant Smart Contracts Owner Co",
    issuerName: "Tenant Carrier",
    consigneeName: "Tenant Consignee",
    genesisHash: "0".repeat(64),
    latestTxHash: "0".repeat(64),
    createdAt: new Date(),
    updatedAt: new Date(),
  });
}, 60_000);

afterAll(async () => {
  await db
    .delete(mletrEndorsementsLedger)
    .where(eq(mletrEndorsementsLedger.recordId, recordId));
  await db
    .delete(mletrTransferableRecords)
    .where(eq(mletrTransferableRecords.id, recordId));
  await db.delete(shipments).where(eq(shipments.id, shipmentId));
  await db
    .delete(companies)
    .where(inArray(companies.id, [OWNER_CO, FOREIGN_CO]));
});

async function get(url: string, authorization: string) {
  return app.inject({ method: "GET", url, headers: { authorization } });
}

async function post(url: string, authorization: string, payload: object) {
  return app.inject({
    method: "POST",
    url,
    headers: { authorization },
    payload,
  });
}

// ============================================================================
// 2. MLETR RECORDS
// ============================================================================

describe("MLETR records scoped to the caller's shipments", () => {
  it("answers 404 to another company's record by id", async () => {
    for (const url of [
      `/api/smart-contracts/mletr?recordId=${recordId}`,
      `/api/smart-contracts/mletr/verify/${recordId}`,
    ]) {
      const res = await get(url, foreignAuth);
      expect(res.statusCode).toBe(404);
    }
  });

  it("refuses another company's record by shipment", async () => {
    const res = await get(
      `/api/smart-contracts/mletr?shipmentId=${shipmentId}`,
      foreignAuth,
    );
    expect(res.statusCode).toBe(403);
  });

  it("serves the record to its owner and to operator staff", async () => {
    for (const authorization of [ownerAuth, operatorStaffAuth]) {
      const res = await get(
        `/api/smart-contracts/mletr?recordId=${recordId}`,
        authorization,
      );
      expect(res.statusCode).toBe(200);
    }
  });

  it("hides the demo record from a tenant-bound caller", async () => {
    const res = await get("/api/smart-contracts/mletr", foreignAuth);
    expect(res.statusCode).toBe(404);
  });

  it("refuses to endorse or surrender another company's record", async () => {
    const endorse = await post(
      "/api/smart-contracts/mletr/endorse",
      foreignAuth,
      {
        recordId,
        toParty: "Foreign Bank",
        toRole: "BANK",
        transferType: "PLEDGE_TO_BANK",
      },
    );
    expect(endorse.statusCode).toBe(404);

    const surrender = await post(
      "/api/smart-contracts/mletr/surrender",
      foreignAuth,
      { recordId },
    );
    expect(surrender.statusCode).toBe(404);

    const [row] = await db
      .select({
        holder: mletrTransferableRecords.currentHolder,
        status: mletrTransferableRecords.status,
      })
      .from(mletrTransferableRecords)
      .where(eq(mletrTransferableRecords.id, recordId));
    expect(row.holder).toBe("Tenant Smart Contracts Owner Co");
    expect(row.status).not.toBe("SURRENDERED");
  });
});

// ============================================================================
// 3. SHARED ESCROW SANDBOX
// ============================================================================

describe("Smart escrow sandbox only takes operator commands", () => {
  for (const [url, payload] of [
    [
      "/api/smart-contracts/select-preset",
      { scenarioId: "tampered_seal_dispute" },
    ],
    [
      "/api/smart-contracts/trigger-dispute",
      { reason: "Tenant probe dispute" },
    ],
    ["/api/smart-contracts/deposit-escrow", { amountUsd: 1 }],
  ] as const) {
    it(`refuses ${url} to another company's staff`, async () => {
      const res = await post(url, foreignAuth, payload);
      expect(res.statusCode).toBe(403);
      expect(res.json().code).toBe("TENANT_ACCESS_DENIED");
    });
  }

  it("still lets any company read the sandbox ledger and presets", async () => {
    for (const url of [
      "/api/smart-contracts/ledger",
      "/api/smart-contracts/presets",
    ]) {
      const res = await get(url, foreignAuth);
      expect(res.statusCode).toBe(200);
    }
  });

  it("lets operator staff switch the sandbox preset", async () => {
    const res = await post(
      "/api/smart-contracts/select-preset",
      operatorStaffAuth,
      { scenarioId: "shanghai_valencia_full_success" },
    );
    expect(res.statusCode).toBe(200);
  });
});
