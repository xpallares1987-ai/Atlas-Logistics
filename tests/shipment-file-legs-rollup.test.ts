/**
 * @file shipment-file-legs-rollup.test.ts
 * @description Service-level tests for leg milestones (delivery 1): LEG-scoped
 * milestones never drive the derived file status, and a leg's first DEPARTED or
 * last ARRIVED actual fills the matching empty segment actual (source SYSTEM),
 * never overwriting one already recorded. Uses `test_sflr_*` fixtures and
 * deletes only its own rows.
 * @module @atlas/tests/shipment-file-legs-rollup
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 * @see docs/superpowers/plans/2026-12-21-shipment-file-legs-delivery-1.md Task 3
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db } from "../src/db/index.js";
import {
  companies,
  fileLegs,
  fileMilestoneCorrections,
  fileMilestones,
  shipmentFiles,
} from "../src/db/schema/index.js";
import type { LegMode } from "../src/scm/engines/shipment-file.vocabulary.js";
import { deleteTestShipmentFiles } from "./helpers/shipment-file-cleanup.js";
import {
  createFile,
  getFile,
} from "../src/modules/shipment-files/shipment-files.service.js";
import {
  getMilestoneHistory,
  patchMilestone,
} from "../src/modules/shipment-files/file-milestones.service.js";
import type {
  CreateFileBody,
  FileCaller,
} from "../src/modules/shipment-files/shipment-files.schemas.js";

// ==== 1. FIXTURES ====

const suffix = randomUUID().slice(0, 8);
const coA = `test_sflr_co_${suffix}`;
const caller: FileCaller = {
  userId: `test_sflr_user_${suffix}`,
  companyId: coA,
  role: "OPERATOR",
  isSuperAdmin: false,
};
const createdFileIds: string[] = [];

/** Buyer's forwarder on EXW: every transport segment is owned and editable. */
const exwBuyersForwarder: CreateFileBody = {
  role: "FORWARDER",
  actingFor: "BUYER",
  incotermRule: "EXW",
  incotermNamedPlace: "Valencia",
  primaryMode: "SEA_FCL",
};

type Agg = Awaited<ReturnType<typeof getFile>>;
type TransportCode = "PRE_CARRIAGE" | "MAIN_CARRIAGE" | "ON_CARRIAGE";

interface TestLeg {
  legId: string;
  departedId: string;
  arrivedId: string;
}

async function make(): Promise<Agg> {
  const agg = await createFile(caller, exwBuyersForwarder);
  createdFileIds.push(agg.file.id);
  return agg;
}

function segmentOf(agg: Agg, code: TransportCode) {
  const s = agg.segments.find((x) => x.segmentCode === code);
  if (!s) throw new Error(`segment ${code} missing`);
  return s;
}

/** Inserts one leg and its DEPARTED/ARRIVED LEG milestones directly. */
async function addLeg(
  agg: Agg,
  code: TransportCode,
  sequence: number,
  mode: LegMode = "SEA",
): Promise<TestLeg> {
  const segment = segmentOf(agg, code);
  const legId = `test_sflr_leg_${randomUUID()}`;
  await db.insert(fileLegs).values({
    id: legId,
    fileId: agg.file.id,
    segmentId: segment.id,
    sequence,
    mode,
  });
  const milestone = (msCode: "DEPARTED" | "ARRIVED") => ({
    id: `test_sflr_fms_${randomUUID()}`,
    fileId: agg.file.id,
    segmentId: segment.id,
    scopeType: "LEG" as const,
    scopeRefId: legId,
    code: msCode,
    occurrence: 0,
    ownerSide: "CARRIER" as const,
    isDeadline: false,
    source: "SYSTEM" as const,
    sourceTrustRank: 50,
  });
  const departed = milestone("DEPARTED");
  const arrived = milestone("ARRIVED");
  await db.insert(fileMilestones).values([departed, arrived]);
  return { legId, departedId: departed.id, arrivedId: arrived.id };
}

/** The SEGMENT-scoped milestone with this code in this segment. */
async function segmentMilestone(agg: Agg, code: TransportCode, msCode: string) {
  const segment = segmentOf(agg, code);
  const [row] = await db
    .select()
    .from(fileMilestones)
    .where(
      and(
        eq(fileMilestones.fileId, agg.file.id),
        eq(fileMilestones.segmentId, segment.id),
        eq(fileMilestones.scopeType, "SEGMENT"),
        eq(
          fileMilestones.code,
          msCode as typeof fileMilestones.$inferSelect.code,
        ),
      ),
    );
  if (!row) throw new Error(`segment milestone ${code}/${msCode} missing`);
  return row;
}

async function opsStatusOf(fileId: string) {
  const [file] = await db
    .select({ opsStatus: shipmentFiles.opsStatus })
    .from(shipmentFiles)
    .where(eq(shipmentFiles.id, fileId));
  return file.opsStatus;
}

const at = (iso: string) => new Date(iso);

// ==== 2. TESTS ====

describe("leg milestone roll-up", () => {
  beforeAll(async () => {
    await db
      .insert(companies)
      .values({ id: coA, name: `Test SFLR Co ${suffix}` });
  });

  afterAll(async () => {
    await deleteTestShipmentFiles(createdFileIds);
    await db.delete(companies).where(eq(companies.id, coA));
  });

  it("leg milestones do not drive status", async () => {
    const agg = await make();
    const pickedUp = await segmentMilestone(agg, "PRE_CARRIAGE", "PICKED_UP");
    await patchMilestone(caller, agg.file.id, pickedUp.id, {
      actualAt: at("2026-11-01T08:00:00Z"),
    });
    const before = await opsStatusOf(agg.file.id);

    const leg = await addLeg(agg, "PRE_CARRIAGE", 1, "ROAD");
    const res = await patchMilestone(caller, agg.file.id, leg.arrivedId, {
      actualAt: at("2026-11-01T12:00:00Z"),
    });
    expect(res.opsStatus).toBe(before);
    expect(await opsStatusOf(agg.file.id)).toBe(before);
  });

  describe("MAIN_CARRIAGE legs", () => {
    let agg: Agg;
    let leg1: TestLeg;
    let leg2: TestLeg;

    beforeAll(async () => {
      agg = await make();
      leg1 = await addLeg(agg, "MAIN_CARRIAGE", 1);
      leg2 = await addLeg(agg, "MAIN_CARRIAGE", 2);
    });

    it("first MAIN leg DEPARTED fills segment DEPARTED", async () => {
      await patchMilestone(caller, agg.file.id, leg1.departedId, {
        actualAt: at("2026-11-02T10:00:00Z"),
      });
      const departed = await segmentMilestone(agg, "MAIN_CARRIAGE", "DEPARTED");
      expect(departed.actualAt?.toISOString()).toBe("2026-11-02T10:00:00.000Z");
      expect(departed.source).toBe("SYSTEM");
    });

    it("second MAIN leg DEPARTED fills nothing", async () => {
      await patchMilestone(caller, agg.file.id, leg2.departedId, {
        actualAt: at("2026-11-05T10:00:00Z"),
      });
      const departed = await segmentMilestone(agg, "MAIN_CARRIAGE", "DEPARTED");
      expect(departed.actualAt?.toISOString()).toBe("2026-11-02T10:00:00.000Z");
    });

    it("first MAIN leg ARRIVED fills nothing", async () => {
      await patchMilestone(caller, agg.file.id, leg1.arrivedId, {
        actualAt: at("2026-11-04T10:00:00Z"),
      });
      const arrived = await segmentMilestone(agg, "MAIN_CARRIAGE", "ARRIVED");
      expect(arrived.actualAt).toBeNull();
    });

    it("last MAIN leg ARRIVED fills ARRIVED", async () => {
      await patchMilestone(caller, agg.file.id, leg2.arrivedId, {
        actualAt: at("2026-11-20T10:00:00Z"),
      });
      const arrived = await segmentMilestone(agg, "MAIN_CARRIAGE", "ARRIVED");
      expect(arrived.actualAt?.toISOString()).toBe("2026-11-20T10:00:00.000Z");
      expect(arrived.source).toBe("SYSTEM");
    });
  });

  it("PRE leg ARRIVED fills nothing", async () => {
    const agg = await make();
    const leg = await addLeg(agg, "PRE_CARRIAGE", 1, "ROAD");
    await patchMilestone(caller, agg.file.id, leg.arrivedId, {
      actualAt: at("2026-11-01T12:00:00Z"),
    });
    const gateIn = await segmentMilestone(agg, "PRE_CARRIAGE", "GATE_IN_FULL");
    expect(gateIn.actualAt).toBeNull();
  });

  it("ON leg DEPARTED fills OUT_FOR_DELIVERY", async () => {
    const agg = await make();
    const leg = await addLeg(agg, "ON_CARRIAGE", 1, "ROAD");
    await patchMilestone(caller, agg.file.id, leg.departedId, {
      actualAt: at("2026-11-22T07:00:00Z"),
    });
    const out = await segmentMilestone(agg, "ON_CARRIAGE", "OUT_FOR_DELIVERY");
    expect(out.actualAt?.toISOString()).toBe("2026-11-22T07:00:00.000Z");
  });

  describe("never overwrites an existing actual", () => {
    let agg: Agg;
    let leg: TestLeg;

    beforeAll(async () => {
      agg = await make();
      leg = await addLeg(agg, "MAIN_CARRIAGE", 1);
      const departed = await segmentMilestone(agg, "MAIN_CARRIAGE", "DEPARTED");
      await patchMilestone(caller, agg.file.id, departed.id, {
        actualAt: at("2026-11-01T00:00:00Z"),
      });
    });

    it("keeps the hand-entered segment DEPARTED after the leg actual", async () => {
      await patchMilestone(caller, agg.file.id, leg.departedId, {
        actualAt: at("2026-11-02T00:00:00Z"),
      });
      const departed = await segmentMilestone(agg, "MAIN_CARRIAGE", "DEPARTED");
      expect(departed.actualAt?.toISOString()).toBe("2026-11-01T00:00:00.000Z");
      expect(departed.source).toBe("MANUAL");
    });

    it("keeps it after the leg actual is corrected", async () => {
      await patchMilestone(caller, agg.file.id, leg.departedId, {
        actualAt: at("2026-11-03T00:00:00Z"),
        correctionReason: "Carrier corrected the sailing date",
      });
      const departed = await segmentMilestone(agg, "MAIN_CARRIAGE", "DEPARTED");
      expect(departed.actualAt?.toISOString()).toBe("2026-11-01T00:00:00.000Z");
    });

    it("leg milestone history records the correction", async () => {
      const rows = await db
        .select()
        .from(fileMilestoneCorrections)
        .where(eq(fileMilestoneCorrections.milestoneId, leg.departedId));
      expect(rows).toHaveLength(1);
      const history = await getMilestoneHistory(
        agg.file.id,
        leg.departedId,
        caller,
      );
      expect(history.corrections).toHaveLength(1);
      expect(history.corrections[0].field).toBe("ACTUAL");
      expect(history.corrections[0].reason).toBe(
        "Carrier corrected the sailing date",
      );
    });
  });
});
