/**
 * @file shipment-files-scope.test.ts
 * @description Service-level tests for the provider-only service-scope rules of
 * `patchSegment` (ADR 0091 phase 2): only providers toggle `inServiceScope`, only
 * on scopable phases, while the arranger override stays open to every role.
 * Uses `test_sfp2_*` fixtures and deletes only its own rows.
 * @module @atlas/tests/shipment-files-scope
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 * @see docs/superpowers/specs/2026-12-19-shipment-file-phase-2-design.md section 6.4
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "../src/db/index.js";
import { companies } from "../src/db/schema/index.js";
import { deleteTestShipmentFiles } from "./helpers/shipment-file-cleanup.js";
import {
  createFile,
  getFile,
  patchFile,
  patchSegment,
} from "../src/modules/shipment-files/shipment-files.service.js";
import { patchMilestone } from "../src/modules/shipment-files/file-milestones.service.js";
import {
  FileDomainError,
  type CreateFileBody,
  type FileCaller,
} from "../src/modules/shipment-files/shipment-files.schemas.js";

const suffix = randomUUID().slice(0, 8);
const coA = `test_sfp2_co_${suffix}`;
const caller: FileCaller = {
  userId: `test_sfp2_user_${suffix}`,
  companyId: coA,
  role: "OPERATOR",
  isSuperAdmin: false,
};

const createdFileIds: string[] = [];

async function make(body: CreateFileBody) {
  const agg = await createFile(caller, body);
  createdFileIds.push(agg.file.id);
  return agg;
}

async function expectDomainError(
  p: Promise<unknown>,
  code: string,
  status: number,
) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(FileDomainError);
  expect((err as FileDomainError).code).toBe(code);
  expect((err as FileDomainError).status).toBe(status);
}

type Agg = Awaited<ReturnType<typeof getFile>>;

function seg(agg: Agg, code: string) {
  const s = agg.segments.find((x) => x.segmentCode === code);
  if (!s) throw new Error(`segment ${code} missing`);
  return s;
}

const buyersForwarder: CreateFileBody = {
  role: "FORWARDER",
  actingFor: "BUYER",
  incotermRule: "FOB",
  incotermNamedPlace: "Shanghai",
  primaryMode: "SEA_FCL",
};

describe("service scope rules of patchSegment", () => {
  beforeAll(async () => {
    await db
      .insert(companies)
      .values({ id: coA, name: `Test SFP2 Co ${suffix}` });
  });

  afterAll(async () => {
    await deleteTestShipmentFiles(createdFileIds);
    await db.delete(companies).where(eq(companies.id, coA));
  });

  it("seller cannot toggle scope", async () => {
    const agg = await make({ role: "SELLER", incotermRule: "FOB" });
    await expectDomainError(
      patchSegment(caller, agg.file.id, "EXPORT_CLEARANCE", {
        inServiceScope: true,
      }),
      "SERVICE_SCOPE_PROVIDER_ONLY",
      422,
    );
  });

  it("seller can override arranges with a reason", async () => {
    const agg = await make({ role: "SELLER", incotermRule: "FOB" });
    const res = await patchSegment(caller, agg.file.id, "MAIN_CARRIAGE", {
      overrideArranges: "SELLER",
      overrideReason: "Agreed in the sales contract",
    });
    expect(seg(res, "MAIN_CARRIAGE").overrideArranges).toBe("SELLER");
    await expectDomainError(
      patchSegment(caller, agg.file.id, "MAIN_CARRIAGE", {
        overrideArranges: "BUYER",
      }),
      "OVERRIDE_REASON_REQUIRED",
      422,
    );
  });

  it("forwarder cannot scope PRODUCTION", async () => {
    const agg = await make(buyersForwarder);
    await expectDomainError(
      patchSegment(caller, agg.file.id, "PRODUCTION", { inServiceScope: true }),
      "SEGMENT_NOT_SCOPABLE",
      422,
    );
  });

  it("buyer's forwarder on FOB scopes EXPORT_CLEARANCE and reports at trust 60", async () => {
    const agg = await make(buyersForwarder);
    expect(seg(agg, "EXPORT_CLEARANCE").ownership).toBe("OUT_OF_SCOPE");
    const scoped = await patchSegment(caller, agg.file.id, "EXPORT_CLEARANCE", {
      inServiceScope: true,
    });
    expect(seg(scoped, "EXPORT_CLEARANCE").ownership).toBe("PROVIDER_SCOPE");
    // Every EXPORT_CLEARANCE code is a template row, so report on one of them.
    const lodged = scoped.milestones.find((m) => m.code === "EXPORT_LODGED");
    if (!lodged) throw new Error("EXPORT_LODGED missing");
    const res = await patchMilestone(caller, agg.file.id, lodged.id, {
      actualAt: new Date("2026-05-01T00:00:00Z"),
    });
    expect(res.milestone.sourceTrustRank).toBe(60);
  });

  it("scope off makes milestones read-only, on restores editing", async () => {
    const agg = await make(buyersForwarder);
    const editableOn = (a: Agg) => {
      const id = seg(a, "EXPORT_CLEARANCE").id;
      return a.milestones.filter((m) => m.segmentId === id);
    };
    const on = await patchSegment(caller, agg.file.id, "EXPORT_CLEARANCE", {
      inServiceScope: true,
    });
    expect(editableOn(on).length).toBeGreaterThan(0);
    expect(editableOn(on).every((m) => m.editable)).toBe(true);
    const off = await patchSegment(caller, agg.file.id, "EXPORT_CLEARANCE", {
      inServiceScope: false,
    });
    expect(editableOn(off).every((m) => !m.editable)).toBe(true);
    const back = await patchSegment(caller, agg.file.id, "EXPORT_CLEARANCE", {
      inServiceScope: true,
    });
    expect(editableOn(back).every((m) => m.editable)).toBe(true);
  });

  it("role or principal change resets the extra phase", async () => {
    const agg = await make(buyersForwarder);
    await patchSegment(caller, agg.file.id, "EXPORT_CLEARANCE", {
      inServiceScope: true,
    });
    const changed = await patchFile(caller, agg.file.id, {
      role: "CUSTOMS_BROKER",
    });
    expect(changed.file.actingFor).toBe("BUYER");
    expect(seg(changed, "EXPORT_CLEARANCE").inServiceScope).toBe(false);
  });
});
