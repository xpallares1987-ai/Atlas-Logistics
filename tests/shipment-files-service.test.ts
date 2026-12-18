/**
 * @file shipment-files-service.test.ts
 * @description Integration tests for the shipment file and milestone services
 * (ADR 0091): validation errors, source-trust arbitration, ownership recompute
 * on Incoterm change, overrides, links, cancel and outbox events. Uses
 * namespaced `test_sfs_*` fixtures and deletes only its own rows.
 * @module @atlas/tests/shipment-files-service
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { db } from "../src/db/index.js";
import {
  addresses,
  companies,
  bookings,
  shipments,
  shipmentFiles,
  filePhaseSegments,
  fileMilestones,
  fileMilestoneEstimates,
  fileLinks,
} from "../src/db/schema/index.js";
import { scmOutboxMessages } from "../src/db/schema/scm_foundation.js";
import { outboxBus } from "../src/scm/kernel/outbox-bus.js";
import {
  ensureFileSegments,
  fileIdForShipment,
} from "../src/modules/shipment-files/file-backfill.service.js";
import {
  addLink,
  cancelFile,
  createFile,
  findFileByShipment,
  getFile,
  listFiles,
  patchFile,
  patchSegment,
  removeLink,
} from "../src/modules/shipment-files/shipment-files.service.js";
import {
  addMilestone,
  patchMilestone,
} from "../src/modules/shipment-files/file-milestones.service.js";
import {
  AddMilestoneBodySchema,
  FileDomainError,
  PatchMilestoneBodySchema,
  type CreateFileBody,
  type FileCaller,
} from "../src/modules/shipment-files/shipment-files.schemas.js";

const suffix = randomUUID().slice(0, 8);
const coA = `test_sfs_co_a_${suffix}`;
const coB = `test_sfs_co_b_${suffix}`;
const shPrimary = `test_sfs_sh_primary_${suffix}`;
const shLegacy = `test_sfs_sh_legacy_${suffix}`;
const shForeign = `test_sfs_sh_foreign_${suffix}`;
const shLate = `test_sfs_sh_late_${suffix}`;
const bkForeign = `test_sfs_bk_foreign_${suffix}`;
const bkOwn = `test_sfs_bk_own_${suffix}`;

const callerA: FileCaller = {
  userId: `test_sfs_user_a_${suffix}`,
  companyId: coA,
  role: "OPERATOR",
  isSuperAdmin: false,
};
const callerB: FileCaller = { ...callerA, companyId: coB };

const createdFileIds: string[] = [];
const publishSpy = vi.spyOn(outboxBus, "publish");

async function make(body: CreateFileBody, caller = callerA) {
  const agg = await createFile(caller, body);
  createdFileIds.push(agg.file.id);
  return agg;
}

function events(fileId: string, type: string) {
  return publishSpy.mock.calls.filter(
    ([e]) => e.aggregateId === fileId && e.eventType === type,
  );
}

function milestoneOf(agg: Awaited<ReturnType<typeof getFile>>, code: string) {
  const m = agg.milestones.find((x) => x.code === code);
  if (!m) throw new Error(`milestone ${code} not on file`);
  return m;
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

describe("shipment file services", () => {
  beforeAll(async () => {
    await db.insert(companies).values([
      { id: coA, name: `Test SFS Co A ${suffix}` },
      { id: coB, name: `Test SFS Co B ${suffix}` },
    ]);
    await db.insert(shipments).values([
      { id: shPrimary, status: "BOOKED", companyId: coA },
      {
        id: shLegacy,
        status: "BOOKED",
        companyId: coA,
        incoterm: "FOB Shanghai",
      },
      { id: shForeign, status: "BOOKED", companyId: coB },
    ]);
  });

  afterEach(() => {
    publishSpy.mockClear();
  });

  afterAll(async () => {
    publishSpy.mockRestore();
    const fileIds = [
      ...createdFileIds,
      fileIdForShipment(shLegacy),
      fileIdForShipment(shPrimary),
      // listFiles runs the lazy ensure (I5), which creates these files.
      fileIdForShipment(shForeign),
      fileIdForShipment(shLate),
    ];
    const ms = await db
      .select({ id: fileMilestones.id })
      .from(fileMilestones)
      .where(inArray(fileMilestones.fileId, fileIds));
    const msIds = ms.map((m) => m.id);
    if (msIds.length > 0) {
      await db
        .delete(fileMilestoneEstimates)
        .where(inArray(fileMilestoneEstimates.milestoneId, msIds));
    }
    await db
      .delete(fileMilestones)
      .where(inArray(fileMilestones.fileId, fileIds));
    await db
      .delete(filePhaseSegments)
      .where(inArray(filePhaseSegments.fileId, fileIds));
    await db.delete(fileLinks).where(inArray(fileLinks.fileId, fileIds));
    await db.delete(shipmentFiles).where(inArray(shipmentFiles.id, fileIds));
    await db
      .delete(scmOutboxMessages)
      .where(inArray(scmOutboxMessages.aggregateId, fileIds));
    await db.delete(bookings).where(inArray(bookings.id, [bkForeign, bkOwn]));
    await db
      .delete(shipments)
      .where(inArray(shipments.id, [shPrimary, shLegacy, shForeign, shLate]));
    await db.delete(companies).where(inArray(companies.id, [coA, coB]));
  });

  describe("createFile", () => {
    it("rejects the TRADER role with 422", async () => {
      await expectDomainError(
        createFile(callerA, { role: "TRADER" }),
        "ROLE_NOT_YET_SUPPORTED",
        422,
      );
    });

    it("requires actingFor for a provider role", async () => {
      await expectDomainError(
        createFile(callerA, { role: "FORWARDER" }),
        "ACTING_FOR_REQUIRED",
        422,
      );
    });

    it("creates 11 segments, template milestones, DRAFT status and one file.created", async () => {
      const agg = await make({
        role: "BUYER",
        incotermRule: "FOB",
        primaryMode: "SEA_FCL",
      });
      expect(agg.segments).toHaveLength(11);
      expect(agg.milestones.length).toBeGreaterThan(10);
      expect(agg.file.opsStatus).toBe("DRAFT");
      expect(agg.file.companyId).toBe(coA);
      expect(agg.riskTransferPoint).toBe("MAIN_CARRIAGE");
      expect(agg.isCRule).toBe(false);
      const created = events(agg.file.id, "file.created");
      expect(created).toHaveLength(1);
      const evt = created[0][0];
      expect(evt.aggregateType).toBe("shipment_file");
      expect((evt.payload as { companyId: string }).companyId).toBe(coA);
      expect(evt.actor).toMatchObject({
        userId: callerA.userId,
        organizationId: coA,
      });
      expect(evt.actor?.teamIds.length).toBeGreaterThan(0);
    });
  });

  describe("address references (m3)", () => {
    it("refuses an unknown address on create with 422", async () => {
      await expectDomainError(
        createFile(callerA, {
          role: "SELLER",
          buyerAddressId: "test_missing_address",
        }),
        "ADDRESS_NOT_FOUND",
        422,
      );
    });

    it("refuses an unknown address on patch and keeps a known one", async () => {
      const [known] = await db
        .select({ id: addresses.id })
        .from(addresses)
        .limit(1);
      expect(known).toBeDefined();
      const agg = await make({ role: "SELLER", incotermRule: "FOB" });
      await expectDomainError(
        patchFile(callerA, agg.file.id, {
          originAddressId: "test_missing_address",
        }),
        "ADDRESS_NOT_FOUND",
        422,
      );
      const patched = await patchFile(callerA, agg.file.id, {
        originAddressId: known.id,
        sellerAddressId: known.id,
        destinationAddressId: null,
      });
      expect(patched.file.originAddressId).toBe(known.id);
      expect(patched.file.sellerAddressId).toBe(known.id);
    });
  });

  describe("milestone trust (review focus 2)", () => {
    it("arbitrates by source trust and keeps the estimate history", async () => {
      const agg = await make({ role: "SELLER", incotermRule: "CIF" });
      const m = milestoneOf(agg, "BOOKING_CONFIRMED");
      const t1 = new Date("2026-05-01T10:00:00Z");
      const t2 = new Date("2026-05-02T10:00:00Z");

      await patchMilestone(
        callerA,
        agg.file.id,
        m.id,
        { actualAt: t1 },
        { source: "DCSA" },
      );

      await expectDomainError(
        patchMilestone(callerA, agg.file.id, m.id, { actualAt: t2 }),
        "LOWER_TRUST_SOURCE",
        409,
      );
      let current = milestoneOf(await getFile(callerA, agg.file.id), m.code);
      expect(current.actualAt?.getTime()).toBe(t1.getTime());
      expect(current.sourceTrustRank).toBe(80);

      await expectDomainError(
        patchMilestone(callerA, agg.file.id, m.id, {
          correctionReason: "wrong vessel",
        }),
        "CORRECTION_REASON_REQUIRED",
        422,
      );

      await patchMilestone(callerA, agg.file.id, m.id, {
        actualAt: t2,
        correctionReason: "carrier feed wrong",
      });
      current = milestoneOf(await getFile(callerA, agg.file.id), m.code);
      expect(current.actualAt?.getTime()).toBe(t2.getTime());
      expect(current.sourceTrustRank).toBe(100);

      const eta = new Date("2026-06-01T00:00:00Z");
      await patchMilestone(callerA, agg.file.id, m.id, {
        estimatedAt: eta,
      });
      const history = await db
        .select()
        .from(fileMilestoneEstimates)
        .where(eq(fileMilestoneEstimates.milestoneId, m.id));
      expect(history).toHaveLength(1);
      expect(history[0].estimatedAt.getTime()).toBe(eta.getTime());
    });

    it("records DEPARTED with milestone_recorded and one status_changed to IN_TRANSIT", async () => {
      const agg = await make({ role: "SELLER", incotermRule: "CIF" });
      const m = milestoneOf(agg, "DEPARTED");
      const res = await patchMilestone(
        callerA,
        agg.file.id,
        m.id,
        { actualAt: new Date("2026-05-03T00:00:00Z") },
        { source: "DCSA" },
      );
      expect(res.opsStatus).toBe("IN_TRANSIT");
      expect(events(agg.file.id, "file.milestone_recorded")).toHaveLength(1);
      const changed = events(agg.file.id, "file.status_changed");
      expect(changed).toHaveLength(1);
      expect(changed[0][0].payload).toMatchObject({
        from: "DRAFT",
        to: "IN_TRANSIT",
      });

      // A second report that does not move the status emits no status_changed.
      await patchMilestone(callerA, agg.file.id, m.id, {
        estimatedAt: new Date("2026-05-04T00:00:00Z"),
      });
      expect(events(agg.file.id, "file.status_changed")).toHaveLength(1);
    });

    it("does not accept a source on the public milestone bodies", () => {
      const patch = PatchMilestoneBodySchema.parse({
        actualAt: "2026-05-01T00:00:00Z",
        source: "AEAT",
        sourceCode: "x",
      });
      expect(patch).not.toHaveProperty("source");
      expect(patch).not.toHaveProperty("sourceCode");
      const add = AddMilestoneBodySchema.parse({
        segmentCode: "MAIN_CARRIAGE",
        code: "TRANSHIPPED",
        ownerSide: "CARRIER",
        scopeType: "CONTAINER",
        scopeRefId: "x",
        isDeadline: true,
        source: "AEAT",
      });
      expect(add).not.toHaveProperty("source");
      expect(add).not.toHaveProperty("ownerSide");
      expect(add).not.toHaveProperty("scopeType");
      expect(add).not.toHaveProperty("scopeRefId");
      expect(add).not.toHaveProperty("isDeadline");
    });

    it("lets the seller edit its own COMMERCIAL_ORDER milestone, not the buyer's", async () => {
      const agg = await make({ role: "SELLER", incotermRule: "FOB" });
      const order = agg.segments.find(
        (s) => s.segmentCode === "COMMERCIAL_ORDER",
      );
      expect(order?.ownership).toBe("COUNTERPARTY");
      await patchMilestone(
        callerA,
        agg.file.id,
        milestoneOf(agg, "ORDER_CONFIRMED").id,
        { plannedAt: new Date("2026-05-05T00:00:00Z") },
      );
      await expectDomainError(
        patchMilestone(
          callerA,
          agg.file.id,
          milestoneOf(agg, "ORDER_PLACED").id,
          { plannedAt: new Date("2026-05-05T00:00:00Z") },
        ),
        "FILE_SEGMENT_NOT_OWNED",
        403,
      );
    });

    it("lets a counterparty report an actual at rank 10 but not plan or correct", async () => {
      const agg = await make({ role: "BUYER", incotermRule: "FOB" });
      const cargoReady = milestoneOf(agg, "CARGO_READY");
      const res = await patchMilestone(callerA, agg.file.id, cargoReady.id, {
        actualAt: new Date("2026-05-06T00:00:00Z"),
      });
      expect(res.milestone.sourceTrustRank).toBe(10);
      expect(res.opsStatus).toBe("CARGO_READY");
      await expectDomainError(
        patchMilestone(callerA, agg.file.id, cargoReady.id, {
          plannedAt: new Date("2026-05-07T00:00:00Z"),
        }),
        "FILE_SEGMENT_NOT_OWNED",
        403,
      );
      await expectDomainError(
        patchMilestone(callerA, agg.file.id, cargoReady.id, {
          actualAt: new Date("2026-05-08T00:00:00Z"),
          correctionReason: "typo",
        }),
        "FILE_SEGMENT_NOT_OWNED",
        403,
      );
    });

    it("adds a non-template milestone only on an editable segment", async () => {
      const agg = await make({ role: "SELLER", incotermRule: "CIF" });
      const added = await addMilestone(callerA, agg.file.id, {
        segmentCode: "MAIN_CARRIAGE",
        code: "TRANSHIPPED",
        occurrence: 0,
      });
      expect(added.milestone.code).toBe("TRANSHIPPED");
      // Owner side comes from the templates table, not from the client.
      expect(added.milestone.ownerSide).toBe("CARRIER");
      expect(added.milestone.scopeType).toBe("SEGMENT");
      expect(added.milestone.scopeRefId).toBe("");
      await expectDomainError(
        addMilestone(callerA, agg.file.id, {
          segmentCode: "MAIN_CARRIAGE",
          code: "TRANSHIPPED",
          occurrence: 0,
        }),
        "MILESTONE_ALREADY_EXISTS",
        409,
      );
      // CIF: the buyer arranges destination unloading, so the seller cannot add there.
      await expectDomainError(
        addMilestone(callerA, agg.file.id, {
          segmentCode: "IMPORT_CLEARANCE",
          code: "HEALTH_CLEARED",
        }),
        "FILE_SEGMENT_NOT_OWNED",
        403,
      );
    });
  });

  describe("clearing actual and estimate (I7)", () => {
    it("parses null without coercing it to the epoch", () => {
      const body = PatchMilestoneBodySchema.parse({
        actualAt: null,
        estimatedAt: null,
        correctionReason: "typo",
      });
      expect(body.actualAt).toBeNull();
      expect(body.estimatedAt).toBeNull();
    });

    it("clears DEPARTED as a correction and moves the status back", async () => {
      const agg = await make({ role: "SELLER", incotermRule: "CIF" });
      const m = milestoneOf(agg, "DEPARTED");
      const at = new Date("2026-05-03T00:00:00Z");
      const set = await patchMilestone(
        callerA,
        agg.file.id,
        m.id,
        { actualAt: at },
        { source: "DCSA" },
      );
      expect(set.opsStatus).toBe("IN_TRANSIT");

      await expectDomainError(
        patchMilestone(callerA, agg.file.id, m.id, { actualAt: null }),
        "CORRECTION_REASON_REQUIRED",
        422,
      );
      await expectDomainError(
        patchMilestone(callerA, agg.file.id, m.id, {
          actualAt: null,
          correctionReason: "   ",
        }),
        "CORRECTION_REASON_REQUIRED",
        422,
      );

      publishSpy.mockClear();
      const res = await patchMilestone(callerA, agg.file.id, m.id, {
        actualAt: null,
        correctionReason: "wrong vessel",
      });
      expect(res.milestone.actualAt).toBeNull();
      expect(res.milestone.sourceTrustRank).toBe(100);
      expect(res.milestone.source).toBe("MANUAL");
      expect(res.opsStatus).toBe("DRAFT");
      const recorded = events(agg.file.id, "file.milestone_recorded");
      expect(recorded).toHaveLength(1);
      expect(recorded[0][0].payload).toMatchObject({
        actualAt: null,
        cleared: true,
        trustRank: 100,
        correctionReason: "wrong vessel",
        previous: {
          actualAt: at.toISOString(),
          source: "DCSA",
          trustRank: 80,
        },
      });
      expect(
        events(agg.file.id, "file.status_changed")[0][0].payload,
      ).toMatchObject({ from: "IN_TRANSIT", to: "DRAFT" });

      // A later report is accepted again: the cleared row holds no actual.
      const again = await patchMilestone(
        callerA,
        agg.file.id,
        m.id,
        { actualAt: at },
        { source: "EDI" },
      );
      expect(again.milestone.actualAt?.getTime()).toBe(at.getTime());
    });

    it("refuses a clear on a milestone the caller does not own", async () => {
      const agg = await make({ role: "SELLER", incotermRule: "FOB" });
      const m = milestoneOf(agg, "DEPARTED");
      expect(m.editable).toBe(false);
      await expectDomainError(
        patchMilestone(callerA, agg.file.id, m.id, {
          actualAt: null,
          correctionReason: "not mine",
        }),
        "FILE_SEGMENT_NOT_OWNED",
        403,
      );
    });

    it("clears an estimate without a history row", async () => {
      const agg = await make({ role: "SELLER", incotermRule: "CIF" });
      const m = milestoneOf(agg, "ARRIVED");
      await patchMilestone(callerA, agg.file.id, m.id, {
        estimatedAt: new Date("2026-06-01T00:00:00Z"),
      });
      const res = await patchMilestone(callerA, agg.file.id, m.id, {
        estimatedAt: null,
      });
      expect(res.milestone.estimatedAt).toBeNull();
      const history = await db
        .select()
        .from(fileMilestoneEstimates)
        .where(eq(fileMilestoneEstimates.milestoneId, m.id));
      expect(history).toHaveLength(1);
      const recorded = events(agg.file.id, "file.milestone_recorded");
      expect(recorded.at(-1)?.[0].payload).toMatchObject({
        estimatedAt: null,
        estimateCleared: true,
      });
    });
  });

  describe("addMilestone validation (I2)", () => {
    it("rejects a code that does not belong to the segment", async () => {
      const agg = await make({ role: "SELLER", incotermRule: "CIF" });
      await expectDomainError(
        addMilestone(callerA, agg.file.id, {
          segmentCode: "PRODUCTION",
          code: "DEPARTED",
        }),
        "MILESTONE_CODE_NOT_IN_SEGMENT",
        422,
      );
    });

    it("accepts DELIVERED_PER_INCOTERM only in the rule's risk transfer point", async () => {
      const agg = await make({
        role: "SELLER",
        incotermRule: "CIF",
        primaryMode: "SEA_FCL",
      });
      expect(agg.riskTransferPoint).toBe("MAIN_CARRIAGE");
      await expectDomainError(
        addMilestone(callerA, agg.file.id, {
          segmentCode: "PRE_CARRIAGE",
          code: "DELIVERED_PER_INCOTERM",
        }),
        "MILESTONE_CODE_NOT_IN_SEGMENT",
        422,
      );
    });

    it("allows repeat occurrences only for repeatable codes, up to the cap", async () => {
      const agg = await make({ role: "SELLER", incotermRule: "CIF" });
      const second = await addMilestone(callerA, agg.file.id, {
        segmentCode: "MAIN_CARRIAGE",
        code: "TRANSHIPPED",
        occurrence: 1,
      });
      expect(second.milestone.occurrence).toBe(1);
      await expectDomainError(
        addMilestone(callerA, agg.file.id, {
          segmentCode: "MAIN_CARRIAGE",
          code: "TRANSHIPPED",
          occurrence: 21,
        }),
        "MILESTONE_OCCURRENCE_NOT_ALLOWED",
        422,
      );
      await expectDomainError(
        addMilestone(callerA, agg.file.id, {
          segmentCode: "MAIN_CARRIAGE",
          code: "DEPARTED",
          occurrence: 1,
        }),
        "MILESTONE_OCCURRENCE_NOT_ALLOWED",
        422,
      );
    });

    it("derives the COMMERCIAL_ORDER owner side so a buyer cannot add the seller's milestone", async () => {
      const agg = await make({ role: "BUYER", incotermRule: "FOB" });
      // Before the fix, a body ownerSide "BUYER" let the buyer write ORDER_CONFIRMED.
      await expectDomainError(
        addMilestone(
          callerA,
          agg.file.id,
          AddMilestoneBodySchema.parse({
            segmentCode: "COMMERCIAL_ORDER",
            code: "ORDER_CONFIRMED",
            ownerSide: "BUYER",
            occurrence: 0,
          }),
        ),
        "FILE_SEGMENT_NOT_OWNED",
        403,
      );
      const changed = await addMilestone(callerA, agg.file.id, {
        segmentCode: "COMMERCIAL_ORDER",
        code: "ORDER_CHANGED",
      });
      expect(changed.milestone.ownerSide).toBe("BUYER");
    });
  });

  describe("incoterm change (review focus 3)", () => {
    it("flips ownership with one event, keeps milestones, then becomes read-only again", async () => {
      const agg = await make({ role: "BUYER", incotermRule: "DAP" });
      const main = () =>
        getFile(callerA, agg.file.id).then((a) =>
          a.segments.find((s) => s.segmentCode === "MAIN_CARRIAGE")!,
        );
      expect((await main()).ownership).toBe("COUNTERPARTY");
      const count = agg.milestones.length;
      publishSpy.mockClear();

      const fob = await patchFile(callerA, agg.file.id, {
        incotermRule: "FOB",
      });
      expect(
        fob.segments.find((s) => s.segmentCode === "MAIN_CARRIAGE")?.ownership,
      ).toBe("OWN");
      expect(fob.milestones).toHaveLength(count);
      expect(events(agg.file.id, "file.ownership_changed")).toHaveLength(1);

      const dap = await patchFile(callerA, agg.file.id, {
        incotermRule: "DAP",
      });
      expect(dap.milestones).toHaveLength(count);
      expect(
        dap.segments.find((s) => s.segmentCode === "MAIN_CARRIAGE")?.ownership,
      ).toBe("COUNTERPARTY");
      await expectDomainError(
        patchMilestone(
          callerA,
          agg.file.id,
          milestoneOf(dap, "BOOKING_CONFIRMED").id,
          { plannedAt: new Date("2026-05-09T00:00:00Z") },
        ),
        "FILE_SEGMENT_NOT_OWNED",
        403,
      );
    });

    it("keeps a manual service scope across Incoterm changes (R17)", async () => {
      const agg = await make({
        role: "FORWARDER",
        actingFor: "BUYER",
        incotermRule: "FOB",
      });
      const scope = (a: typeof agg, code: string) =>
        a.segments.find((s) => s.segmentCode === code)!;
      expect(scope(agg, "MAIN_CARRIAGE").inServiceScope).toBe(true);
      const narrowed = await patchSegment(
        callerA,
        agg.file.id,
        "MAIN_CARRIAGE",
        {
          inServiceScope: false,
        },
      );
      expect(scope(narrowed, "MAIN_CARRIAGE").inServiceScope).toBe(false);
      expect(scope(narrowed, "MAIN_CARRIAGE").ownership).toBe("OUT_OF_SCOPE");

      const moved = await patchFile(callerA, agg.file.id, {
        incotermRule: "EXW",
      });
      expect(scope(moved, "MAIN_CARRIAGE").inServiceScope).toBe(false);
      expect(scope(moved, "MAIN_CARRIAGE").ownership).toBe("OUT_OF_SCOPE");

      const reset = await patchFile(callerA, agg.file.id, {
        actingFor: "SELLER",
      });
      expect(scope(reset, "MAIN_CARRIAGE").inServiceScope).toBe(false);
    });

    it("requires actingFor when a patch switches to a provider role", async () => {
      const agg = await make({ role: "BUYER", incotermRule: "FOB" });
      await expectDomainError(
        patchFile(callerA, agg.file.id, { role: "FORWARDER" }),
        "ACTING_FOR_REQUIRED",
        422,
      );
      const ok = await patchFile(callerA, agg.file.id, {
        role: "FORWARDER",
        actingFor: "BUYER",
      });
      expect(
        ok.segments.find((s) => s.segmentCode === "MAIN_CARRIAGE")?.ownership,
      ).toBe("PROVIDER_SCOPE");
    });
  });

  describe("additive template milestones (I3)", () => {
    function segmentCodeOf(
      agg: Awaited<ReturnType<typeof getFile>>,
      code: string,
    ) {
      const m = milestoneOf(agg, code);
      return agg.segments.find((s) => s.id === m.segmentId)?.segmentCode;
    }

    it("adds DELIVERED_PER_INCOTERM when the Incoterm goes from null to FOB", async () => {
      const agg = await make({ role: "SELLER", primaryMode: "SEA_FCL" });
      expect(
        agg.milestones.some((m) => m.code === "DELIVERED_PER_INCOTERM"),
      ).toBe(false);
      const res = await patchFile(callerA, agg.file.id, {
        incotermRule: "FOB",
      });
      expect(segmentCodeOf(res, "DELIVERED_PER_INCOTERM")).toBe(
        "MAIN_CARRIAGE",
      );
    });

    it("adds the equipment rows when the mode goes from LCL to FCL", async () => {
      const agg = await make({
        role: "SELLER",
        incotermRule: "FOB",
        primaryMode: "SEA_LCL",
      });
      expect(agg.milestones.some((m) => m.code === "STUFFED")).toBe(false);
      const res = await patchFile(callerA, agg.file.id, {
        primaryMode: "SEA_FCL",
      });
      expect(res.file.primaryMode).toBe("SEA_FCL");
      for (const code of ["EMPTY_RELEASED", "STUFFED", "VGM_CUTOFF"]) {
        expect(res.milestones.some((m) => m.code === code)).toBe(true);
      }
      // Idempotent: a second ensure adds nothing.
      const again = await patchFile(callerA, agg.file.id, { title: "again" });
      expect(again.milestones).toHaveLength(res.milestones.length);
    });

    it("refreshes the owner side of unactualised SYSTEM rows on FOB -> CIF", async () => {
      const agg = await make({ role: "SELLER", incotermRule: "FOB" });
      expect(milestoneOf(agg, "BOOKING_CONFIRMED").ownerSide).toBe("BUYER");
      const res = await patchFile(callerA, agg.file.id, {
        incotermRule: "CIF",
      });
      expect(milestoneOf(res, "BOOKING_CONFIRMED").ownerSide).toBe("SELLER");
      expect(milestoneOf(res, "BOOKING_CONFIRMED").id).toBe(
        milestoneOf(agg, "BOOKING_CONFIRMED").id,
      );
    });

    it("relocates an unactualised DELIVERED_PER_INCOTERM on FOB -> DAP", async () => {
      const agg = await make({ role: "SELLER", incotermRule: "FOB" });
      const before = milestoneOf(agg, "DELIVERED_PER_INCOTERM");
      expect(segmentCodeOf(agg, "DELIVERED_PER_INCOTERM")).toBe(
        "MAIN_CARRIAGE",
      );
      const res = await patchFile(callerA, agg.file.id, {
        incotermRule: "DAP",
      });
      expect(segmentCodeOf(res, "DELIVERED_PER_INCOTERM")).toBe("ON_CARRIAGE");
      expect(milestoneOf(res, "DELIVERED_PER_INCOTERM").id).toBe(before.id);
      expect(
        res.milestones.filter((m) => m.code === "DELIVERED_PER_INCOTERM"),
      ).toHaveLength(1);
    });

    it("never moves or re-owns a row that has an actual", async () => {
      const agg = await make({ role: "BUYER", incotermRule: "FOB" });
      const dpi = milestoneOf(agg, "DELIVERED_PER_INCOTERM");
      await patchMilestone(callerA, agg.file.id, dpi.id, {
        actualAt: new Date("2026-05-10T00:00:00Z"),
      });
      const booking = milestoneOf(agg, "BOOKING_CONFIRMED");
      await patchMilestone(callerA, agg.file.id, booking.id, {
        actualAt: new Date("2026-05-01T00:00:00Z"),
      });
      const res = await patchFile(callerA, agg.file.id, {
        incotermRule: "DAP",
      });
      expect(segmentCodeOf(res, "DELIVERED_PER_INCOTERM")).toBe(
        "MAIN_CARRIAGE",
      );
      expect(milestoneOf(res, "BOOKING_CONFIRMED").ownerSide).toBe("BUYER");
    });
  });

  describe("patchSegment overrides", () => {
    it("requires a reason, writes only override columns and survives ensure", async () => {
      const agg = await make({ role: "BUYER", incotermRule: "DAP" });
      await expectDomainError(
        patchSegment(callerA, agg.file.id, "MAIN_CARRIAGE", {
          overrideArranges: "BUYER",
        }),
        "OVERRIDE_REASON_REQUIRED",
        422,
      );

      const res = await patchSegment(callerA, agg.file.id, "MAIN_CARRIAGE", {
        overrideArranges: "BUYER",
        overrideReason: "buyer books the vessel by contract",
      });
      const seg = res.segments.find((s) => s.segmentCode === "MAIN_CARRIAGE")!;
      expect(seg.arranges).toBe("SELLER");
      expect(seg.overrideArranges).toBe("BUYER");
      expect(seg.ownership).toBe("OWN");
      expect(events(agg.file.id, "file.ownership_changed")).toHaveLength(1);

      // A later recompute (title patch runs ensure) keeps the override effective.
      const again = await patchFile(callerA, agg.file.id, { title: "Renamed" });
      const kept = again.segments.find(
        (s) => s.segmentCode === "MAIN_CARRIAGE",
      )!;
      expect(kept.arranges).toBe("SELLER");
      expect(kept.overrideArranges).toBe("BUYER");
      expect(kept.ownership).toBe("OWN");
    });
  });

  describe("links", () => {
    it("maps the partial unique index violation to SHIPMENT_ALREADY_PRIMARY", async () => {
      const first = await make({ role: "SELLER", incotermRule: "FOB" });
      const second = await make({ role: "SELLER", incotermRule: "FOB" });
      const linked = await addLink(callerA, first.file.id, {
        linkRole: "PRIMARY_SHIPMENT",
        shipmentId: shPrimary,
      });
      expect(linked.links).toHaveLength(1);
      await expectDomainError(
        addLink(callerA, second.file.id, {
          linkRole: "PRIMARY_SHIPMENT",
          shipmentId: shPrimary,
        }),
        "SHIPMENT_ALREADY_PRIMARY",
        409,
      );
      expect((await getFile(callerA, second.file.id)).links).toHaveLength(0);
    });

    it("rejects a shipment of another company", async () => {
      const agg = await make({ role: "SELLER", incotermRule: "FOB" });
      await expectDomainError(
        addLink(callerA, agg.file.id, {
          linkRole: "HOUSE_SHIPMENT",
          shipmentId: shForeign,
        }),
        "NOT_FOUND",
        404,
      );
    });
  });

  describe("removeLink (I4)", () => {
    it("removes a non-primary link and publishes link events", async () => {
      const agg = await make({ role: "SELLER", incotermRule: "FOB" });
      const linked = await addLink(callerA, agg.file.id, {
        linkRole: "HOUSE_SHIPMENT",
        shipmentId: shLegacy,
      });
      expect(events(agg.file.id, "file.link_added")).toHaveLength(1);
      const res = await removeLink(callerA, agg.file.id, linked.links[0].id);
      expect(res.links).toHaveLength(0);
      const removed = events(agg.file.id, "file.link_removed");
      expect(removed).toHaveLength(1);
      expect(removed[0][0].payload).toMatchObject({
        linkId: linked.links[0].id,
        linkRole: "HOUSE_SHIPMENT",
      });
    });

    it("refuses to remove the PRIMARY_SHIPMENT link with 409", async () => {
      const found = await findFileByShipment(callerA, shLegacy);
      const agg = await getFile(callerA, found.id);
      const primary = agg.links.find((l) => l.linkRole === "PRIMARY_SHIPMENT");
      expect(primary).toBeDefined();
      await expectDomainError(
        removeLink(callerA, found.id, primary!.id),
        "PRIMARY_LINK_REQUIRED",
        409,
      );
      expect((await getFile(callerA, found.id)).links).toHaveLength(1);
      expect(events(found.id, "file.link_removed")).toHaveLength(0);
    });
  });

  describe("link target tenancy (R16)", () => {
    it("rejects a booking owned by another company, accepts an own one", async () => {
      const agg = await make({ role: "SELLER", incotermRule: "FOB" });
      await db.insert(bookings).values([
        { id: bkForeign, customerId: coB, status: "PENDING" },
        { id: bkOwn, customerId: coA, status: "PENDING" },
      ]);
      await expectDomainError(
        addLink(callerA, agg.file.id, {
          linkRole: "BOOKING",
          bookingId: bkForeign,
        }),
        "NOT_FOUND",
        404,
      );
      const ok = await addLink(callerA, agg.file.id, {
        linkRole: "BOOKING",
        bookingId: bkOwn,
      });
      expect(ok.links.map((l) => l.bookingId)).toEqual([bkOwn]);
    });

    it("fails closed for an airway bill, which has no owner column", async () => {
      const agg = await make({ role: "SELLER", incotermRule: "FOB" });
      await expectDomainError(
        addLink(callerA, agg.file.id, {
          linkRole: "AIRWAY_BILL",
          airwayBillId: "test_sfs_awb_missing",
        }),
        "NOT_FOUND",
        404,
      );
    });
  });

  describe("cancelFile (ruling R8)", () => {
    it("cancels before handover, then rejects further patches", async () => {
      const agg = await make({ role: "SELLER", incotermRule: "FOB" });
      const res = await cancelFile(callerA, agg.file.id);
      expect(res.file.cancelledAt).toBeInstanceOf(Date);
      expect(res.file.opsStatus).toBe("CANCELLED");
      expect(events(agg.file.id, "file.status_changed")).toHaveLength(1);
      await expectDomainError(
        patchFile(callerA, agg.file.id, { title: "x" }),
        "FILE_CANCELLED",
        409,
      );
    });

    it("refuses to cancel once the derived status reached HANDED_OVER", async () => {
      const agg = await make({ role: "SELLER", incotermRule: "FOB" });
      await patchMilestone(
        callerA,
        agg.file.id,
        milestoneOf(agg, "LOADED_AT_ORIGIN").id,
        { actualAt: new Date("2026-05-10T00:00:00Z") },
      );
      expect((await getFile(callerA, agg.file.id)).file.opsStatus).toBe(
        "HANDED_OVER",
      );
      await expectDomainError(
        cancelFile(callerA, agg.file.id),
        "FILE_ALREADY_HANDED_OVER",
        409,
      );
      expect((await getFile(callerA, agg.file.id)).file.cancelledAt).toBeNull();
    });
  });

  describe("server-computed milestone flags (C1, I1)", () => {
    function flagsOf(
      agg: Awaited<ReturnType<typeof getFile>>,
      segmentCode: string,
    ) {
      const seg = agg.segments.find((s) => s.segmentCode === segmentCode);
      if (!seg) throw new Error(`segment ${segmentCode} missing`);
      return agg.milestones
        .filter((m) => m.segmentId === seg.id)
        .map((m) => ({ code: m.code, e: m.editable, r: m.reportable }));
    }

    it("marks PROVIDER_SCOPE milestones editable and OUT_OF_SCOPE ones reportable", async () => {
      const agg = await make({
        role: "FORWARDER",
        actingFor: "SELLER",
        incotermRule: "FOB",
        primaryMode: "SEA_FCL",
      });
      const exportSeg = agg.segments.find(
        (s) => s.segmentCode === "EXPORT_CLEARANCE",
      );
      expect(exportSeg?.ownership).toBe("PROVIDER_SCOPE");
      const exportFlags = flagsOf(agg, "EXPORT_CLEARANCE");
      expect(exportFlags.length).toBeGreaterThan(0);
      expect(exportFlags.every((f) => f.e && !f.r)).toBe(true);
      const main = flagsOf(agg, "MAIN_CARRIAGE");
      expect(main.length).toBeGreaterThan(0);
      expect(main.every((f) => !f.e && f.r)).toBe(true);
      // The server agrees: an editable PROVIDER_SCOPE milestone accepts a plan.
      const lodged = milestoneOf(agg, "EXPORT_LODGED");
      expect(lodged.editable).toBe(true);
      await patchMilestone(callerA, agg.file.id, lodged.id, {
        plannedAt: new Date("2026-05-01T00:00:00Z"),
      });
    });

    it("decides COMMERCIAL_ORDER per milestone owner side", async () => {
      const agg = await make({ role: "SELLER", incotermRule: "FOB" });
      const order = Object.fromEntries(
        flagsOf(agg, "COMMERCIAL_ORDER").map((f) => [f.code, f]),
      );
      expect(order.ORDER_CONFIRMED).toMatchObject({ e: true, r: false });
      expect(order.ORDER_PLACED).toMatchObject({ e: false, r: true });
    });

    it("clears both flags on a cancelled file", async () => {
      const agg = await make({ role: "SELLER", incotermRule: "FOB" });
      const res = await cancelFile(callerA, agg.file.id);
      expect(res.milestones.length).toBeGreaterThan(0);
      expect(res.milestones.every((m) => !m.editable && !m.reportable)).toBe(
        true,
      );
    });
  });

  describe("tenancy and legacy files", () => {
    it("hides another company's file as 404 and scopes the list", async () => {
      const agg = await make({ role: "SELLER", incotermRule: "FOB" });
      await expectDomainError(getFile(callerB, agg.file.id), "NOT_FOUND", 404);
      await expectDomainError(
        patchFile(callerB, agg.file.id, { title: "x" }),
        "NOT_FOUND",
        404,
      );
      const listB = await listFiles(callerB, {});
      expect(listB.some((f) => f.id === agg.file.id)).toBe(false);
      const listA = await listFiles(callerA, { q: agg.file.fileNumber });
      expect(listA.map((f) => f.id)).toContain(agg.file.id);
      const admin = await listFiles(
        { ...callerB, isSuperAdmin: true },
        { q: agg.file.fileNumber },
      );
      expect(admin.map((f) => f.id)).toContain(agg.file.id);
    });

    it("lists a shipment inserted after startup through the lazy ensure (I5)", async () => {
      await db
        .insert(shipments)
        .values({ id: shLate, status: "BOOKED", companyId: coA });
      const list = await listFiles(callerA, { q: shLate });
      const item = list.find((f) => f.primaryShipmentId === shLate);
      expect(item?.id).toBe(fileIdForShipment(shLate));
      const agg = await getFile(callerA, item!.id);
      expect(agg.segments).toHaveLength(11);
      // A re-ensure with nothing changed does not rewrite the segments.
      const before = agg.segments.map((s) => s.updatedAt?.getTime() ?? null);
      await new Promise((r) => setTimeout(r, 1100));
      await ensureFileSegments(item!.id);
      await listFiles(callerA, { q: shLate });
      const again = await getFile(callerA, item!.id);
      expect(again.segments.map((s) => s.updatedAt?.getTime() ?? null)).toEqual(
        before,
      );
      // Another company's list does not ensure company A's shipments.
      const listB = await listFiles(callerB, { q: shLate });
      expect(listB).toHaveLength(0);
    });

    it("tolerates a legacy provider file with null acting_for on read", async () => {
      const found = await findFileByShipment(callerA, shLegacy);
      expect(found.id).toBe(fileIdForShipment(shLegacy));
      const agg = await getFile(callerA, found.id);
      expect(agg.file.userRole).toBe("FORWARDER");
      expect(agg.file.actingFor).toBeNull();
      expect(agg.file.incotermRule).toBe("FOB");
      expect(agg.segments).toHaveLength(11);
      const list = await listFiles(callerA, { role: "FORWARDER" });
      expect(list.find((f) => f.id === found.id)?.primaryShipmentId).toBe(
        shLegacy,
      );
      await expectDomainError(
        findFileByShipment(callerB, shLegacy),
        "NOT_FOUND",
        404,
      );
    });
  });
});
