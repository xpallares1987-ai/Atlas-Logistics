/**
 * @file shipment-files-seed.test.ts
 * @description Verifies the deterministic demo shipment file (`file_demo_01`):
 * identity, FORWARDER-for-BUYER on FOB, single PRIMARY_SHIPMENT link, fixed 2026
 * actuals, derived IN_TRANSIT status, and idempotency across repeated seed runs.
 * Creates no rows of its own, so it deletes nothing.
 * @module @atlas/tests/shipment-files-seed
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */
import { describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { db } from "../src/db/index.js";
import {
  shipmentFiles,
  filePhaseSegments,
  fileMilestones,
  fileMilestoneEstimates,
  fileLinks,
} from "../src/db/schema/index.js";
import { seedShipmentFiles } from "../src/db/seeds/shipment-files.seed.js";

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

describe("seedShipmentFiles", () => {
  it("builds the canonical demo file deterministically and idempotently", async () => {
    await seedShipmentFiles();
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

    const ms = await db
      .select()
      .from(fileMilestones)
      .where(eq(fileMilestones.fileId, "file_demo_01"));
    for (const code of [
      "ORDER_CONFIRMED",
      "CARGO_READY",
      "GATE_IN_FULL",
      "EXPORT_RELEASED",
      "DEPARTED",
    ]) {
      const m = ms.find((x) => x.code === code);
      expect(m?.actualAt, code).toBeInstanceOf(Date);
      expect(m!.actualAt!.getUTCFullYear()).toBe(2026);
      expect(m!.source).toBe("SYSTEM");
    }
    const arrived = ms.find((x) => x.code === "ARRIVED");
    expect(arrived?.estimatedAt).toBeInstanceOf(Date);
    expect(arrived?.actualAt).toBeNull();

    const first = await counts();
    expect(first.primaries).toBe(1);
    await seedShipmentFiles();
    expect(await counts()).toEqual(first);
  });
});
