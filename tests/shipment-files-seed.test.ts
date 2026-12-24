/**
 * @file shipment-files-seed.test.ts
 * @description Verifies the deterministic demo shipment file (`file_demo_01`):
 * identity, FORWARDER-for-BUYER on FOB, single PRIMARY_SHIPMENT link, fixed 2026
 * actuals, derived IN_TRANSIT status, the three demo legs that make it
 * MULTIMODAL (ADR 0092), the two demo transport documents, and idempotency
 * across repeated seed runs.
 * Creates no rows of its own, so it deletes nothing.
 * @module @atlas/tests/shipment-files-seed
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { db } from "../src/db/index.js";
import {
  shipmentFiles,
  filePhaseSegments,
  fileMilestones,
  fileMilestoneEstimates,
  fileMilestoneCorrections,
  fileLinks,
  fileLegs,
  transportDocuments,
} from "../src/db/schema/index.js";
import {
  DEMO_ACTUALS,
  DEMO_ARRIVED_ESTIMATE,
  seedShipmentFiles,
} from "../src/db/seeds/shipment-files.seed.js";
import { patchMilestone } from "../src/modules/shipment-files/file-milestones.service.js";

async function countWhere(
  query: Promise<Array<{ c: number }>>,
): Promise<number> {
  return Number((await query)[0].c);
}

async function counts() {
  const c = sql<number>`count(*)`;
  return {
    files: await countWhere(
      db
        .select({ c })
        .from(shipmentFiles)
        .where(eq(shipmentFiles.companyId, "c-1")),
    ),
    segments: await countWhere(
      db
        .select({ c })
        .from(filePhaseSegments)
        .where(eq(filePhaseSegments.fileId, "file_demo_01")),
    ),
    milestones: await countWhere(
      db
        .select({ c })
        .from(fileMilestones)
        .where(eq(fileMilestones.fileId, "file_demo_01")),
    ),
    links: await countWhere(
      db
        .select({ c })
        .from(fileLinks)
        .where(eq(fileLinks.fileId, "file_demo_01")),
    ),
    primaries: await countWhere(
      db
        .select({ c })
        .from(fileLinks)
        .where(
          and(
            eq(fileLinks.shipmentId, "sh_demo_01"),
            eq(fileLinks.linkRole, "PRIMARY_SHIPMENT"),
          ),
        ),
    ),
    legs: await countWhere(
      db
        .select({ c })
        .from(fileLegs)
        .where(eq(fileLegs.fileId, "file_demo_01")),
    ),
    documents: await countWhere(
      db
        .select({ c })
        .from(transportDocuments)
        .where(eq(transportDocuments.fileId, "file_demo_01")),
    ),
    estimates: await countWhere(
      db
        .select({ c })
        .from(fileMilestoneEstimates)
        .innerJoin(
          fileMilestones,
          eq(fileMilestones.id, fileMilestoneEstimates.milestoneId),
        )
        .where(eq(fileMilestones.fileId, "file_demo_01")),
    ),
  };
}

/** The database-wide sweep is out of scope here and would touch other suites' shipments. */
const NO_BACKFILL = { backfill: false } as const;

/** The demo file's milestone row with this scope and code. */
async function milestone(
  scopeRefId: string,
  code: "DEPARTED" | "DOCUMENT_ISSUED" | "ORDER_CONFIRMED",
) {
  const [row] = await db
    .select()
    .from(fileMilestones)
    .where(
      and(
        eq(fileMilestones.fileId, "file_demo_01"),
        eq(fileMilestones.scopeRefId, scopeRefId),
        eq(fileMilestones.code, code),
      ),
    );
  return row;
}

async function demoDocuments() {
  return db
    .select()
    .from(transportDocuments)
    .where(eq(transportDocuments.fileId, "file_demo_01"))
    .orderBy(asc(transportDocuments.id));
}

/** Drops the seeded MBL and its milestone so the next run registers it again. */
async function dropDemoMbl(): Promise<void> {
  await db
    .delete(fileMilestones)
    .where(eq(fileMilestones.scopeRefId, "tdoc_demo_01_mbl"));
  await db
    .delete(transportDocuments)
    .where(eq(transportDocuments.id, "tdoc_demo_01_mbl"));
}

let snapshot: typeof fileMilestones.$inferSelect | undefined;
/** Correction ids of the demo file that existed before this suite ran. */
let preexistingCorrectionIds: string[] = [];

beforeAll(async () => {
  const rows = await db
    .select({ id: fileMilestoneCorrections.id })
    .from(fileMilestoneCorrections)
    .where(eq(fileMilestoneCorrections.fileId, "file_demo_01"));
  preexistingCorrectionIds = rows.map((r) => r.id);
});

afterAll(async () => {
  // Scoped: only correction rows of the demo file that this suite created
  // (user or system writes), never the ones that existed before.
  const after = await db
    .select({ id: fileMilestoneCorrections.id })
    .from(fileMilestoneCorrections)
    .where(eq(fileMilestoneCorrections.fileId, "file_demo_01"));
  const known = new Set(preexistingCorrectionIds);
  const created = after.map((r) => r.id).filter((id) => !known.has(id));
  if (created.length > 0) {
    await db
      .delete(fileMilestoneCorrections)
      .where(inArray(fileMilestoneCorrections.id, created));
  }
  if (snapshot) {
    const { id, ...rest } = snapshot;
    await db.update(fileMilestones).set(rest).where(eq(fileMilestones.id, id));
  }
  await seedShipmentFiles(NO_BACKFILL);
});

describe("seedShipmentFiles", () => {
  it("builds the canonical demo file deterministically and idempotently", async () => {
    await seedShipmentFiles(NO_BACKFILL);
    const [file] = await db
      .select()
      .from(shipmentFiles)
      .where(eq(shipmentFiles.id, "file_demo_01"));
    expect(file.fileNumber).toBe("FILE-2026-00001");
    expect(file.userRole).toBe("FORWARDER");
    expect(file.actingFor).toBe("BUYER");
    expect(file.incotermRule).toBe("FOB");
    expect(file.opsStatus).toBe("IN_TRANSIT");

    const links = await db
      .select()
      .from(fileLinks)
      .where(eq(fileLinks.fileId, "file_demo_01"));
    const primary = links.filter((l) => l.linkRole === "PRIMARY_SHIPMENT");
    expect(primary).toHaveLength(1);
    expect(primary[0].shipmentId).toBe("sh_demo_01");

    // Segment milestones only: the demo legs carry their own DEPARTED/ARRIVED.
    const ms = await db
      .select()
      .from(fileMilestones)
      .where(
        and(
          eq(fileMilestones.fileId, "file_demo_01"),
          eq(fileMilestones.scopeType, "SEGMENT"),
        ),
      );
    for (const code of [
      "ORDER_CONFIRMED",
      "CARGO_READY",
      "GATE_IN_FULL",
      "EXPORT_RELEASED",
      "DEPARTED",
    ]) {
      const m = ms.find((x) => x.code === code);
      expect(m?.actualAt, code).toBeInstanceOf(Date);
      const expected = DEMO_ACTUALS.find((a) => a.code === code)!.at;
      expect(m!.actualAt!.getTime()).toBe(expected.getTime());
      expect(m!.actualAt!.toISOString()).toMatch(/^2026-/);
      expect(m!.source).toBe("SYSTEM");
    }
    const arrived = ms.find((x) => x.code === "ARRIVED");
    expect(arrived?.estimatedAt).toBeInstanceOf(Date);
    expect(arrived!.estimatedAt!.getTime()).toBe(
      DEMO_ARRIVED_ESTIMATE.getTime(),
    );
    expect(arrived?.actualAt).toBeNull();

    const first = await counts();
    expect(first.primaries).toBe(1);
    await seedShipmentFiles(NO_BACKFILL);
    expect(await counts()).toEqual(first);
  });

  it("rebuilds stale templates and segments when the file was bound to another rule/mode", async () => {
    await seedShipmentFiles(NO_BACKFILL);
    const template = await milestone("", "ORDER_CONFIRMED");
    const issued = await milestone("tdoc_demo_01_mbl", "DOCUMENT_ISSUED");
    await db
      .update(shipmentFiles)
      .set({ incotermRule: "CIF", primaryMode: "SEA_LCL" })
      .where(eq(shipmentFiles.id, "file_demo_01"));
    await db
      .delete(fileMilestones)
      .where(
        and(
          eq(fileMilestones.fileId, "file_demo_01"),
          eq(fileMilestones.code, "GATE_IN_FULL"),
        ),
      );
    await seedShipmentFiles(NO_BACKFILL);
    const [file] = await db
      .select()
      .from(shipmentFiles)
      .where(eq(shipmentFiles.id, "file_demo_01"));
    expect(file.incotermRule).toBe("FOB");
    // The demo legs keep deriving the mode (ADR 0092).
    expect(file.primaryMode).toBe("MULTIMODAL");
    expect(file.opsStatus).toBe("IN_TRANSIT");
    const gate = await db
      .select()
      .from(fileMilestones)
      .where(
        and(
          eq(fileMilestones.fileId, "file_demo_01"),
          eq(fileMilestones.code, "GATE_IN_FULL"),
        ),
      );
    expect(gate).toHaveLength(1);
    expect(gate[0].actualAt!.getTime()).toBe(
      DEMO_ACTUALS.find((a) => a.code === "GATE_IN_FULL")!.at.getTime(),
    );
    const [main] = await db
      .select()
      .from(filePhaseSegments)
      .where(
        and(
          eq(filePhaseSegments.fileId, "file_demo_01"),
          eq(filePhaseSegments.segmentCode, "MAIN_CARRIAGE"),
        ),
      );
    expect(main.arranges).toBe("BUYER");
    // The templates were rebuilt; the document's milestone is not one of them.
    expect((await milestone("", "ORDER_CONFIRMED")).id).not.toBe(template.id);
    expect((await milestone("tdoc_demo_01_mbl", "DOCUMENT_ISSUED")).id).toBe(
      issued.id,
    );
  });

  it("seeds three demo legs that make the file MULTIMODAL, once", async () => {
    await seedShipmentFiles(NO_BACKFILL);
    await seedShipmentFiles(NO_BACKFILL);
    const legs = await db
      .select()
      .from(fileLegs)
      .where(eq(fileLegs.fileId, "file_demo_01"))
      .orderBy(asc(fileLegs.sequence));
    expect(legs.map((l) => [l.id, l.sequence])).toEqual([
      ["fleg_demo_01_1", 1],
      ["fleg_demo_01_2", 2],
      ["fleg_demo_01_3", 3],
    ]);
    const segments = await db
      .select()
      .from(filePhaseSegments)
      .where(eq(filePhaseSegments.fileId, "file_demo_01"));
    const codeOf = new Map(segments.map((s) => [s.id, s.segmentCode]));
    expect(legs.map((l) => codeOf.get(l.segmentId))).toEqual([
      "MAIN_CARRIAGE",
      "MAIN_CARRIAGE",
      "ON_CARRIAGE",
    ]);
    expect(legs.map((l) => l.mode)).toEqual(["SEA", "SEA", "ROAD"]);
    const [file] = await db
      .select()
      .from(shipmentFiles)
      .where(eq(shipmentFiles.id, "file_demo_01"));
    expect(file.primaryMode).toBe("MULTIMODAL");
    const legMilestones = await db
      .select()
      .from(fileMilestones)
      .where(
        and(
          eq(fileMilestones.fileId, "file_demo_01"),
          eq(fileMilestones.scopeType, "LEG"),
        ),
      );
    expect(legMilestones).toHaveLength(6);
  });

  it("seeds a registered MBL and a draft HBL, once", async () => {
    await seedShipmentFiles(NO_BACKFILL);
    await seedShipmentFiles(NO_BACKFILL);
    const docs = await demoDocuments();
    expect(docs.map((d) => d.id)).toEqual([
      "tdoc_demo_01_hbl",
      "tdoc_demo_01_mbl",
    ]);
    const [hbl, mbl] = docs;
    expect(mbl).toMatchObject({
      level: "MASTER",
      documentType: "MBL",
      issuedByAtlas: false,
      status: "ISSUED",
      number: "DEMO-MBL-0001",
      releaseType: "ORIGINAL",
      fromLegId: "fleg_demo_01_1",
      toLegId: "fleg_demo_01_2",
      pdfDocumentId: null,
      airwayBillId: null,
    });
    // The demo legs have no planned departure: the seed's fixed date applies.
    expect(mbl.issuedAt?.toISOString()).toBe("2026-10-02T18:00:00.000Z");
    expect(hbl).toMatchObject({
      level: "HOUSE",
      documentType: "HBL",
      issuedByAtlas: true,
      status: "DRAFT",
      number: null,
      releaseType: "ORIGINAL",
      fromLegId: "fleg_demo_01_1",
      toLegId: "fleg_demo_01_3",
      shipperAddressId: "addr_cust_valencia_citrus",
      consigneeAddressId: "addr_cust_bavarian",
      goodsDescription: "Fresh citrus fruit",
      packages: 40,
      grossWeightKg: 28450,
      pdfDocumentId: null,
      issuedAt: null,
    });
  });

  it("dates the demo MBL at the SEA leg's planned departure", async () => {
    const planned = new Date("2026-10-03T06:00:00Z");
    const departed = await milestone("fleg_demo_01_1", "DEPARTED");
    const setPlanned = (plannedAt: Date | null) =>
      db
        .update(fileMilestones)
        .set({ plannedAt })
        .where(eq(fileMilestones.id, departed.id));
    await dropDemoMbl();
    await setPlanned(planned);
    try {
      await seedShipmentFiles(NO_BACKFILL);
      const [, mbl] = await demoDocuments();
      expect(mbl.issuedAt?.getTime()).toBe(planned.getTime());
    } finally {
      await setPlanned(departed.plannedAt);
      await dropDemoMbl();
    }
  });

  it("takes the HBL parties from the demo file's seller and buyer", async () => {
    const demoFile = eq(shipmentFiles.id, "file_demo_01");
    const dropHbl = () =>
      db
        .delete(transportDocuments)
        .where(eq(transportDocuments.id, "tdoc_demo_01_hbl"));
    const [before] = await db.select().from(shipmentFiles).where(demoFile);
    await dropHbl();
    await db
      .update(shipmentFiles)
      .set({
        sellerAddressId: "addr_cust_iberian",
        buyerAddressId: "addr_cust_shanghai_tech",
      })
      .where(demoFile);
    try {
      await seedShipmentFiles(NO_BACKFILL);
      const [hbl] = await demoDocuments();
      expect(hbl.shipperAddressId).toBe("addr_cust_iberian");
      expect(hbl.consigneeAddressId).toBe("addr_cust_shanghai_tech");
    } finally {
      await db
        .update(shipmentFiles)
        .set({
          sellerAddressId: before.sellerAddressId,
          buyerAddressId: before.buyerAddressId,
        })
        .where(demoFile);
      await dropHbl();
    }
  });

  it("never overwrites a higher-trust actual and does not throw on re-run", async () => {
    const [original] = await db
      .select()
      .from(fileMilestones)
      .where(
        and(
          eq(fileMilestones.fileId, "file_demo_01"),
          eq(fileMilestones.code, "EXPORT_RELEASED"),
        ),
      );
    snapshot = original;
    const customsAt = new Date("2026-09-30T07:00:00Z");
    await patchMilestone(
      {
        userId: "test_seed_user",
        companyId: "c-1",
        role: "OPERATOR",
        isSuperAdmin: false,
      },
      "file_demo_01",
      original.id,
      { actualAt: customsAt },
      { source: "AEAT" },
    );
    await expect(seedShipmentFiles(NO_BACKFILL)).resolves.toBeUndefined();
    const [after] = await db
      .select()
      .from(fileMilestones)
      .where(eq(fileMilestones.id, original.id));
    expect(after.actualAt!.getTime()).toBe(customsAt.getTime());
    expect(after.source).toBe("AEAT");
    expect(after.sourceTrustRank).toBe(90);
  });

  it("writes seed corrections as system writes with a null user", async () => {
    const [first] = await db
      .select()
      .from(fileMilestones)
      .where(
        and(
          eq(fileMilestones.fileId, "file_demo_01"),
          eq(fileMilestones.code, "EXPORT_RELEASED"),
        ),
      );
    const seedAt = first.actualAt;
    // Force the seed to overwrite a SYSTEM actual with a different value.
    await db
      .update(fileMilestones)
      .set({
        actualAt: new Date("2026-01-01T00:00:00Z"),
        source: "SYSTEM",
        sourceTrustRank: 10,
      })
      .where(eq(fileMilestones.id, first.id));
    snapshot ??= first;
    await seedShipmentFiles(NO_BACKFILL);
    const foreign = await db
      .select()
      .from(fileMilestoneCorrections)
      .where(
        and(
          eq(fileMilestoneCorrections.fileId, "file_demo_01"),
          ne(fileMilestoneCorrections.userId, "test_seed_user"),
        ),
      );
    expect(foreign).toHaveLength(0);
    const overwrite = await db
      .select()
      .from(fileMilestoneCorrections)
      .where(eq(fileMilestoneCorrections.milestoneId, first.id));
    expect(overwrite.length).toBeGreaterThan(0);
    expect(
      overwrite.every(
        (r) => r.userId === null || r.userId === "test_seed_user",
      ),
    ).toBe(true);
    expect(seedAt).not.toBeNull();
  });
});
