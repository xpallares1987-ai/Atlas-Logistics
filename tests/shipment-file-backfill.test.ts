/**
 * @file shipment-file-backfill.test.ts
 * @description Integration tests for the idempotent shipment file backfill and
 * segment ensure services (ADR 0091). Uses namespaced `test_file_*` fixtures and
 * deletes only its own rows.
 * @module @atlas/tests/shipment-file-backfill
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { asc, eq, inArray } from "drizzle-orm";
import { db } from "../src/db/index.js";
import {
  companies,
  shipments,
  shipmentFiles,
  filePhaseSegments,
  fileMilestones,
  fileLinks,
} from "../src/db/schema/index.js";
import {
  ensureFilesForShipments,
  fileIdForShipment,
} from "../src/modules/shipment-files/file-backfill.service.js";

const suffix = randomUUID().slice(0, 8);
const coA = `test_file_co_a_${suffix}`;
const coB = `test_file_co_b_${suffix}`;
const shFob = `test_file_sh_fob_${suffix}`;
const shNull = `test_file_sh_null_${suffix}`;
const shSeq1 = `test_file_sh_seq1_${suffix}`;
const shSeq2 = `test_file_sh_seq2_${suffix}`;
const year = 2026;
const coT = `test_file_co_t_${suffix}`;
const coP = `test_file_co_p_${suffix}`;
const shT = `test_file_sh_t_${suffix}`;
const shOrphan = `test_file_sh_orph_${suffix}`;
const shBad = `test_file_sh_bad_${suffix}`;
const shGood = `test_file_sh_good_${suffix}`;
const preFile = `test_file_pre_${suffix}`;
const badFile = `test_file_bad_${suffix}`;

async function filesOf(companyId: string) {
  return db
    .select()
    .from(shipmentFiles)
    .where(eq(shipmentFiles.companyId, companyId));
}

describe("shipment file backfill", () => {
  beforeAll(async () => {
    await db.insert(companies).values([
      { id: coA, name: `Test File Co A ${suffix}` },
      { id: coB, name: `Test File Co B ${suffix}` },
    ]);
    await db.insert(companies).values([
      { id: coT, name: `Test File Co T ${suffix}`, defaultFileRole: "TRADER" },
      { id: coP, name: `Test File Co P ${suffix}` },
    ]);
    await db.insert(shipments).values([
      { id: shT, status: "BOOKED", companyId: coT },
      { id: shOrphan, status: "BOOKED", companyId: coP },
      { id: shBad, status: "BOOKED", companyId: coP },
      { id: shGood, status: "BOOKED", companyId: coP },
      {
        id: shFob,
        status: "BOOKED",
        incoterm: "FOB Shanghai",
        serviceType: "FCL",
        companyId: coA,
        createdAt: new Date("2026-03-01T00:00:00Z"),
      },
      {
        id: shNull,
        status: "BOOKED",
        incoterm: null,
        serviceType: "AIR",
        companyId: coA,
        createdAt: new Date("2026-03-02T00:00:00Z"),
      },
      {
        id: shSeq1,
        status: "BOOKED",
        incoterm: "EXW",
        companyId: coB,
        createdAt: new Date("2026-04-01T00:00:00Z"),
      },
      {
        id: shSeq2,
        status: "BOOKED",
        incoterm: "CIF",
        companyId: coB,
        createdAt: new Date("2026-04-02T00:00:00Z"),
      },
    ]);
  });

  afterAll(async () => {
    const ids = [shFob, shNull, shSeq1, shSeq2, shT, shOrphan, shBad, shGood];
    const cos = [coA, coB, coT, coP];
    const fileIds = [...ids.map(fileIdForShipment), preFile, badFile];
    await db.delete(fileLinks).where(inArray(fileLinks.shipmentId, ids));
    await db
      .delete(fileMilestones)
      .where(inArray(fileMilestones.fileId, fileIds));
    await db
      .delete(filePhaseSegments)
      .where(inArray(filePhaseSegments.fileId, fileIds));
    await db.delete(shipmentFiles).where(inArray(shipmentFiles.companyId, cos));
    await db.delete(shipments).where(inArray(shipments.id, ids));
    await db.delete(companies).where(inArray(companies.id, cos));
  });

  it("maps the demo shipment to the demo file id", () => {
    expect(fileIdForShipment("sh_demo_01")).toBe("file_demo_01");
    expect(fileIdForShipment("abc")).toBe("file_abc");
  });

  it("creates a FOB file with 11 segments and milestones from free-form text", async () => {
    await ensureFilesForShipments({ shipmentIds: [shFob] });
    const [file] = await db
      .select()
      .from(shipmentFiles)
      .where(eq(shipmentFiles.id, fileIdForShipment(shFob)));
    expect(file?.incotermRule).toBe("FOB");
    expect(file?.primaryMode).toBe("SEA_FCL");
    const segs = await db
      .select()
      .from(filePhaseSegments)
      .where(eq(filePhaseSegments.fileId, file!.id));
    expect(segs).toHaveLength(11);
    const ms = await db
      .select()
      .from(fileMilestones)
      .where(eq(fileMilestones.fileId, file!.id));
    expect(ms.length).toBeGreaterThan(0);
  });

  it("tolerates a null incoterm and a null acting_for", async () => {
    await ensureFilesForShipments({ shipmentIds: [shNull] });
    const [file] = await db
      .select()
      .from(shipmentFiles)
      .where(eq(shipmentFiles.id, fileIdForShipment(shNull)));
    expect(file?.incotermRule).toBeNull();
    expect(file?.actingFor).toBeNull();
    const segs = await db
      .select()
      .from(filePhaseSegments)
      .where(eq(filePhaseSegments.fileId, file!.id));
    expect(segs).toHaveLength(11);
    for (const s of segs.filter((x) => x.sequence >= 3)) {
      expect(s.ownership).toBeNull();
    }
  });

  it("is idempotent and numbers files densely per company", async () => {
    const first = await ensureFilesForShipments({ companyId: coB });
    expect(first.created).toBe(2);
    const second = await ensureFilesForShipments({ companyId: coB });
    expect(second.created).toBe(0);
    const files = await filesOf(coB);
    expect(files.map((f) => f.fileNumber).sort()).toEqual([
      `FILE-${year}-00001`,
      `FILE-${year}-00002`,
    ]);
    for (const f of files) {
      const segs = await db
        .select()
        .from(filePhaseSegments)
        .where(eq(filePhaseSegments.fileId, f.id));
      expect(segs).toHaveLength(11);
      const links = await db
        .select()
        .from(fileLinks)
        .where(eq(fileLinks.fileId, f.id));
      expect(links).toHaveLength(1);
    }
  });

  it("falls back to FORWARDER for a TRADER-default company", async () => {
    const r = await ensureFilesForShipments({ shipmentIds: [shT] });
    expect(r).toEqual({ created: 1, failed: 0 });
    const [file] = await filesOf(coT);
    expect(file?.userRole).toBe("FORWARDER");
  });

  it("does not create an orphan file for a shipment already PRIMARY-linked", async () => {
    await db.insert(shipmentFiles).values({
      id: preFile,
      companyId: coP,
      fileNumber: `FILE-2026-90001`,
      userRole: "FORWARDER",
      primaryMode: "MULTIMODAL",
    });
    await db.insert(fileLinks).values({
      id: `test_file_link_${suffix}`,
      fileId: preFile,
      companyId: coP,
      linkRole: "PRIMARY_SHIPMENT",
      shipmentId: shOrphan,
    });
    const r = await ensureFilesForShipments({ shipmentIds: [shOrphan] });
    expect(r).toEqual({ created: 0, failed: 0 });
    const files = await filesOf(coP);
    expect(files.map((f) => f.id)).toEqual([preFile]);
    const segs = await db
      .select()
      .from(filePhaseSegments)
      .where(eq(filePhaseSegments.fileId, preFile));
    expect(segs).toHaveLength(11);
  });

  it("isolates a failing shipment and continues with the rest", async () => {
    // Force the transaction of the shBad shipment to fail; the other must still
    // be processed. Rows are processed in (createdAt, id) order.
    const order = await db
      .select({ id: shipments.id })
      .from(shipments)
      .where(inArray(shipments.id, [shBad, shGood]))
      .orderBy(asc(shipments.createdAt), asc(shipments.id));
    const badIndex = order.findIndex((r) => r.id === shBad);
    const original = db.transaction.bind(db);
    let call = 0;
    const spy = vi.spyOn(db, "transaction").mockImplementation(((
      ...args: Parameters<typeof original>
    ) => {
      const index = call++;
      if (index === badIndex) {
        return Promise.reject(new Error("forced backfill failure"));
      }
      return original(...args);
    }) as typeof db.transaction);
    let r: Awaited<ReturnType<typeof ensureFilesForShipments>>;
    try {
      r = await ensureFilesForShipments({ shipmentIds: [shBad, shGood] });
    } finally {
      spy.mockRestore();
    }
    expect(r).toEqual({ created: 1, failed: 1 });
    const [good] = await db
      .select()
      .from(shipmentFiles)
      .where(eq(shipmentFiles.id, fileIdForShipment(shGood)));
    expect(good).toBeDefined();
  });
});
