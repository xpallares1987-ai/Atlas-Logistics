/**
 * @file shipment-file-documents-migration.test.ts
 * @description Checks the `transport_documents` and `document_number_series`
 * schema (delivery 2 of the shipment file): level/type and number CHECKs, the
 * partial unique number index of Atlas-issued documents, the per-file unique
 * number, the leg FK, the unique series per company, type and year, and the
 * shared cleanup of everything a transport document leaves behind.
 * @module @atlas/tests/shipment-file-documents-migration
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { db } from "../src/db/index.js";
import { deleteTestShipmentFiles } from "./helpers/shipment-file-cleanup.js";

// ==== 1. FIXTURES ====

const COMPANY_ID = "test_sfdoc_co";
const FILE_ID = "test_sfdoc_file";
const OTHER_FILE_ID = "test_sfdoc_other";
const SEGMENT_ID = "test_sfdoc_seg";
const OTHER_SEGMENT_ID = "test_sfdoc_oseg";
const LEG_ID = "test_sfdoc_leg";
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

/** Inserts a transport document; defaults to a draft HOUSE HBL on the main file. */
function insertDocument(
  id: string,
  opts: {
    fileId?: string | null;
    level?: string;
    type?: string;
    number?: string | null;
    status?: string;
    releaseType?: string | null;
    freightTerms?: string | null;
    issuedByAtlas?: 0 | 1;
    fromLegId?: string | null;
    airwayBillId?: string | null;
    pdfDocumentId?: string | null;
  } = {},
) {
  return sql`INSERT INTO transport_documents
    (id, company_id, file_id, level, document_type, number, status, release_type,
     freight_terms, issued_by_atlas, from_leg_id, airway_bill_id, pdf_document_id,
     created_at, updated_at)
    VALUES (${id}, ${COMPANY_ID},
      ${opts.fileId === undefined ? FILE_ID : opts.fileId},
      ${opts.level ?? "HOUSE"}, ${opts.type ?? "HBL"}, ${opts.number ?? null},
      ${opts.status ?? "DRAFT"}, ${opts.releaseType ?? null},
      ${opts.freightTerms ?? null}, ${opts.issuedByAtlas ?? 0},
      ${opts.fromLegId ?? null}, ${opts.airwayBillId ?? null},
      ${opts.pdfDocumentId ?? null}, ${NOW}, ${NOW})`;
}

function insertSeries(id: string) {
  return sql`INSERT INTO document_number_series
    (id, company_id, document_type, year, prefix, created_at, updated_at)
    VALUES (${id}, ${COMPANY_ID}, 'HBL', 2026, 'HBL-2026-', ${NOW}, ${NOW})`;
}

async function seedFile(fileId: string, segmentId: string, number: string) {
  await db.run(sql`INSERT INTO shipment_files
    (id, company_id, file_number, user_role, primary_mode, created_at, updated_at)
    VALUES (${fileId}, ${COMPANY_ID}, ${number}, 'FORWARDER', 'SEA_FCL', ${NOW}, ${NOW})`);
  await db.run(sql`INSERT INTO file_phase_segments
    (id, file_id, segment_code, sequence, created_at, updated_at)
    VALUES (${segmentId}, ${fileId}, 'MAIN_CARRIAGE', 5, ${NOW}, ${NOW})`);
}

// ==== 2. TESTS ====

describe("transport document schema", () => {
  beforeAll(async () => {
    await db.run(sql`INSERT INTO companies (id, name, created_at, updated_at)
      VALUES (${COMPANY_ID}, 'Test Documents Company', ${NOW}, ${NOW})`);
    await seedFile(FILE_ID, SEGMENT_ID, "FILE-TEST-SFDOC-1");
    await seedFile(OTHER_FILE_ID, OTHER_SEGMENT_ID, "FILE-TEST-SFDOC-2");
    await db.run(sql`INSERT INTO file_legs
      (id, file_id, segment_id, sequence, mode, created_at, updated_at)
      VALUES (${LEG_ID}, ${FILE_ID}, ${SEGMENT_ID}, 1, 'SEA', ${NOW}, ${NOW})`);
  });

  afterAll(async () => {
    await deleteTestShipmentFiles([FILE_ID, OTHER_FILE_ID]);
    // Only left behind when the cleanup test fails before linking them.
    await db.run(sql`DELETE FROM airway_bills WHERE id = 'test_sfdoc_awb'`);
    await db.run(sql`DELETE FROM documents WHERE id = 'doc_tdoc_test_sfdoc'`);
    await db.run(sql`DELETE FROM companies WHERE id = ${COMPANY_ID}`);
  });

  it("rejects a HOUSE document without a file", async () => {
    // Delivery 4 replaced `transport_documents_file` with the owner CHECK:
    // exactly one of file_id and consolidation_id.
    const failure = await failureOf(
      insertDocument("test_sfdoc_nofile", { fileId: null }),
    );
    expect(failure).toContain("transport_documents_owner");
  });

  it("rejects a type that does not match the level", async () => {
    const master = await failureOf(
      insertDocument("test_sfdoc_mhbl", { level: "MASTER", type: "HBL" }),
    );
    expect(master).toContain("transport_documents_master_type");
    const house = await failureOf(
      insertDocument("test_sfdoc_hmbl", { level: "HOUSE", type: "MBL" }),
    );
    expect(house).toContain("transport_documents_house_type");
  });

  it("rejects an ISSUED document without a number", async () => {
    const failure = await failureOf(
      insertDocument("test_sfdoc_nonum", { status: "ISSUED" }),
    );
    expect(failure).toContain("transport_documents_number_required");
  });

  it("rejects unknown enum values", async () => {
    const cases = [
      [{ releaseType: "FOO" }, "transport_documents_release_type"],
      [{ freightTerms: "FOO" }, "transport_documents_freight_terms"],
      // MBL passes both level/type CHECKs, so only the level CHECK rejects it.
      [{ level: "FOO", type: "MBL" }, "transport_documents_level"],
      // house_type rejects it too; SQLite names the first declared CHECK.
      [{ type: "FOO" }, "transport_documents_document_type"],
      [{ status: "FOO", number: "X" }, "transport_documents_status"],
    ] as const;
    for (const [overrides, constraint] of cases) {
      const failure = await failureOf(
        insertDocument("test_sfdoc_enum", overrides),
      );
      expect(failure).toContain(`CHECK constraint failed: ${constraint}`);
    }
  });

  it("keeps Atlas-issued numbers unique per company and type", async () => {
    const atlas = { issuedByAtlas: 1, number: "TEST-ATLAS-1" } as const;
    await db.run(insertDocument("test_sfdoc_atlas_a", atlas));
    const dup = await failureOf(
      insertDocument("test_sfdoc_atlas_b", {
        ...atlas,
        fileId: OTHER_FILE_ID,
      }),
    );
    expect(dup).toContain("UNIQUE");
  });

  it("allows the same third-party number on different files, not on one", async () => {
    const registered = { number: "TEST-THIRD-1" } as const;
    await db.run(insertDocument("test_sfdoc_third_a", registered));
    await db.run(
      insertDocument("test_sfdoc_third_b", {
        ...registered,
        fileId: OTHER_FILE_ID,
      }),
    );
    const dup = await failureOf(
      insertDocument("test_sfdoc_third_c", registered),
    );
    expect(dup).toContain("UNIQUE");
  });

  it("refuses to delete a leg that a document uses", async () => {
    await db.run(insertDocument("test_sfdoc_leguse", { fromLegId: LEG_ID }));
    const failure = await failureOf(
      sql`DELETE FROM file_legs WHERE id = ${LEG_ID}`,
    );
    expect(failure).toContain("FOREIGN KEY");
  });

  it("keeps one number series per company, type and year", async () => {
    await db.run(insertSeries("test_sfdoc_dns_a"));
    const dup = await failureOf(insertSeries("test_sfdoc_dns_b"));
    expect(dup).toContain("UNIQUE");
    const [row] = await db.all<{ next_number: number; padding: number }>(
      sql`SELECT next_number, padding FROM document_number_series WHERE id = 'test_sfdoc_dns_a'`,
    );
    expect(row).toEqual({ next_number: 1, padding: 5 });
  });

  it("is cleaned up with its air waybill, PDF row, PDF file and series", async () => {
    const awbId = "test_sfdoc_awb";
    const pdfId = "doc_tdoc_test_sfdoc";
    const pdfPath = path.join(
      process.cwd(),
      "data",
      "documents",
      `${pdfId}.pdf`,
    );
    fs.mkdirSync(path.dirname(pdfPath), { recursive: true });
    fs.writeFileSync(pdfPath, "%PDF-test");
    await db.run(sql`INSERT INTO airway_bills (id, awb_number, created_at, updated_at)
      VALUES (${awbId}, 'TEST-SFDOC-AWB', ${NOW}, ${NOW})`);
    await db.run(sql`INSERT INTO documents (id, name, type, url, created_at, updated_at)
      VALUES (${pdfId}, 'test.pdf', 'HAWB',
        ${`/api/files/${FILE_ID}/documents/test_sfdoc_air/pdf`}, ${NOW}, ${NOW})`);
    await db.run(
      insertDocument("test_sfdoc_air", {
        type: "HAWB",
        airwayBillId: awbId,
        pdfDocumentId: pdfId,
      }),
    );

    await deleteTestShipmentFiles([FILE_ID, OTHER_FILE_ID]);

    const [left] = await db.all<{ total: number }>(sql`SELECT
      (SELECT COUNT(*) FROM transport_documents WHERE company_id = ${COMPANY_ID})
      + (SELECT COUNT(*) FROM document_number_series WHERE company_id = ${COMPANY_ID})
      + (SELECT COUNT(*) FROM airway_bills WHERE id = ${awbId})
      + (SELECT COUNT(*) FROM documents WHERE id = ${pdfId})
      + (SELECT COUNT(*) FROM shipment_files WHERE company_id = ${COMPANY_ID})
      AS total`);
    expect(left?.total).toBe(0);
    expect(fs.existsSync(pdfPath)).toBe(false);
  });
});
