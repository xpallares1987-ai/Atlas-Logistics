/**
 * @file shipment-files-review-fixes.test.ts
 * @description Integration tests for the final-review fixes of the shipment
 * file services (ADR 0091): address references (m3), clearing an actual or an
 * estimate (I7), server-side validation of manually added milestones (I2) and
 * additive template milestones on a file change (I3). Uses namespaced
 * `test_sfr_*` fixtures and deletes only its own rows.
 * @module @atlas/tests/shipment-files-review-fixes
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
  shipmentFiles,
  filePhaseSegments,
  fileMilestones,
  fileMilestoneEstimates,
  fileLinks,
} from "../src/db/schema/index.js";
import { scmOutboxMessages } from "../src/db/schema/scm_foundation.js";
import { outboxBus } from "../src/scm/kernel/outbox-bus.js";
import {
  createFile,
  getFile,
  patchFile,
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

// ==== 1. FIXTURES ====

const suffix = randomUUID().slice(0, 8);
const coA = `test_sfr_co_a_${suffix}`;

const callerA: FileCaller = {
  userId: `test_sfr_user_a_${suffix}`,
  companyId: coA,
  role: "OPERATOR",
  isSuperAdmin: false,
};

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

// ==== 2. TESTS ====

describe("shipment file review fixes", () => {
  beforeAll(async () => {
    await db
      .insert(companies)
      .values({ id: coA, name: `Test SFR Co ${suffix}` });
  });

  afterEach(() => {
    publishSpy.mockClear();
  });

  afterAll(async () => {
    publishSpy.mockRestore();
    const fileIds = [...createdFileIds];
    if (fileIds.length > 0) {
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
    }
    await db.delete(companies).where(eq(companies.id, coA));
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
});
