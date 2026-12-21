/**
 * @file shipment-file-legs-migration.test.ts
 * @description Checks the `file_legs` schema (delivery 1 of the shipment file
 * legs): unique sequence per file, mode and vessel-field CHECKs, cascade from
 * the file, SET NULL from the proposal link, and the retired `route_segments`.
 * @module @atlas/tests/shipment-file-legs-migration
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { db } from "../src/db/index.js";
import { deleteTestShipmentFiles } from "./helpers/shipment-file-cleanup.js";

// ==== 1. FIXTURES ====

const COMPANY_ID = "c-1";
const FILE_ID = "test_sflg_file";
const CASCADE_FILE_ID = "test_sflg_cascade";
const SEGMENT_ID = "test_sflg_seg";
const CASCADE_SEGMENT_ID = "test_sflg_cseg";
const LINK_ID = "test_sflg_link";
const SHIPMENT_ID = "test_sflg_shipment";
const NOW = Math.floor(Date.now() / 1000);

/** Runs a statement and returns the combined error text, or null on success. */
async function failureOf(
  statement: ReturnType<typeof sql>,
): Promise<string | null> {
  try {
    await db.run(statement);
    return null;
  } catch (err) {
    const cause = err instanceof Error ? err.cause : undefined;
    return `${(err as Error).message} ${cause instanceof Error ? cause.message : ""}`;
  }
}

/** Inserts a leg with the given overrides; `file_id`/`segment_id` default to the main fixture. */
function insertLeg(
  id: string,
  opts: {
    fileId?: string;
    segmentId?: string;
    sequence: number;
    mode: string;
    imo?: string | null;
    loadType?: string | null;
    linkId?: string | null;
  },
) {
  return sql`INSERT INTO file_legs
    (id, file_id, segment_id, sequence, mode, imo_number, load_type, proposed_from_link_id, created_at, updated_at)
    VALUES (${id}, ${opts.fileId ?? FILE_ID}, ${opts.segmentId ?? SEGMENT_ID}, ${opts.sequence}, ${opts.mode},
      ${opts.imo ?? null}, ${opts.loadType ?? null}, ${opts.linkId ?? null}, ${NOW}, ${NOW})`;
}

async function seedFile(fileId: string, segmentId: string, number: string) {
  await db.run(sql`INSERT INTO shipment_files
    (id, company_id, file_number, user_role, primary_mode, created_at, updated_at)
    VALUES (${fileId}, ${COMPANY_ID}, ${number}, 'SELLER', 'SEA_FCL', ${NOW}, ${NOW})`);
  await db.run(sql`INSERT INTO file_phase_segments
    (id, file_id, segment_code, sequence, created_at, updated_at)
    VALUES (${segmentId}, ${fileId}, 'MAIN_CARRIAGE', 5, ${NOW}, ${NOW})`);
}

// ==== 2. TESTS ====

describe("file_legs schema", () => {
  beforeAll(async () => {
    await seedFile(FILE_ID, SEGMENT_ID, "FILE-TEST-SFLG-1");
    await seedFile(CASCADE_FILE_ID, CASCADE_SEGMENT_ID, "FILE-TEST-SFLG-2");
  });

  afterAll(async () => {
    await db.run(sql`DELETE FROM file_legs WHERE id LIKE 'test_sflg_%'`);
    await deleteTestShipmentFiles([FILE_ID, CASCADE_FILE_ID]);
    await db.run(sql`DELETE FROM shipments WHERE id = ${SHIPMENT_ID}`);
  });

  it("creates the table with the unique (file_id, sequence) index", async () => {
    const rows = await db.all<{ name: string }>(
      sql`SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_file_legs_file_sequence'`,
    );
    expect(rows).toHaveLength(1);
    await db.run(
      insertLeg("test_sflg_a", {
        sequence: 1,
        mode: "SEA",
        imo: "9321483",
        loadType: "FCL",
      }),
    );
    const dup = await failureOf(
      insertLeg("test_sflg_b", { sequence: 1, mode: "SEA" }),
    );
    expect(dup).toContain("UNIQUE");
  });

  it("rejects an unknown mode", async () => {
    const failure = await failureOf(
      insertLeg("test_sflg_c", { sequence: 2, mode: "BOAT" }),
    );
    expect(failure).toContain("file_legs_mode");
  });

  it("rejects load type or IMO on a non sea/barge leg", async () => {
    const air = await failureOf(
      insertLeg("test_sflg_d", { sequence: 3, mode: "AIR", loadType: "FCL" }),
    );
    expect(air).toContain("file_legs_vessel_fields");
    const road = await failureOf(
      insertLeg("test_sflg_e", { sequence: 4, mode: "ROAD", imo: "9321483" }),
    );
    expect(road).toContain("file_legs_vessel_fields");
  });

  it("sets proposed_from_link_id to null when the link is deleted", async () => {
    await db.run(sql`INSERT INTO shipments (id, status, company_id, created_at, updated_at)
      VALUES (${SHIPMENT_ID}, 'BOOKED', ${COMPANY_ID}, ${NOW}, ${NOW})`);
    await db.run(sql`INSERT INTO file_links
      (id, file_id, company_id, link_role, shipment_id, created_at, updated_at)
      VALUES (${LINK_ID}, ${FILE_ID}, ${COMPANY_ID}, 'PRIMARY_SHIPMENT', ${SHIPMENT_ID}, ${NOW}, ${NOW})`);
    await db.run(
      insertLeg("test_sflg_f", { sequence: 5, mode: "ROAD", linkId: LINK_ID }),
    );
    await db.run(sql`DELETE FROM file_links WHERE id = ${LINK_ID}`);
    const [row] = await db.all<{ proposed_from_link_id: string | null }>(
      sql`SELECT proposed_from_link_id FROM file_legs WHERE id = 'test_sflg_f'`,
    );
    expect(row?.proposed_from_link_id).toBeNull();
  });

  it("deletes the legs with their file", async () => {
    await db.run(
      insertLeg("test_sflg_g", {
        fileId: CASCADE_FILE_ID,
        segmentId: CASCADE_SEGMENT_ID,
        sequence: 1,
        mode: "SEA",
      }),
    );
    await db.run(sql`DELETE FROM shipment_files WHERE id = ${CASCADE_FILE_ID}`);
    const rows = await db.all(
      sql`SELECT id FROM file_legs WHERE id = 'test_sflg_g'`,
    );
    expect(rows).toHaveLength(0);
  });

  it("no longer has the legacy route_segments table", async () => {
    const rows = await db.all(
      sql`SELECT name FROM sqlite_master WHERE name = 'route_segments'`,
    );
    expect(rows).toHaveLength(0);
  });
});
