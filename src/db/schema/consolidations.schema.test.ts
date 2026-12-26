/**
 * @file consolidations.schema.test.ts
 * @description Database-level guards of the consolidation tables (delivery 4):
 * the type/mode and vessel-field CHECKs, the member cargo CHECK and the
 * one-consolidation-per-leg UNIQUE, the single-owner and consolidation-level
 * CHECKs of transport documents, the consolidation milestone code CHECK, and
 * the CONSOLIDATION number series type. Uses `test_csch_*` fixtures and deletes
 * only its own rows.
 * @module @atlas/db/schema/consolidations.schema.test
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { db } from "../index.js";
import {
  addresses,
  companies,
  consolidationMembers,
  consolidationMilestones,
  consolidations,
  documentNumberSeries,
  transportDocuments,
} from "./index.js";
import { createFile } from "../../modules/shipment-files/shipment-files.service.js";
import { addLeg } from "../../modules/shipment-files/file-legs.service.js";
import type { FileCaller } from "../../modules/shipment-files/shipment-files.schemas.js";
import {
  deleteTestConsolidations,
  deleteTestShipmentFiles,
} from "../../../tests/helpers/shipment-file-cleanup.js";

// ==== 1. FIXTURES ====

const suffix = randomUUID().slice(0, 8);
const companyId = `test_csch_co_${suffix}`;
const carrierId = `test_csch_oca_${suffix}`;
const consId = `test_csch_cons_${suffix}`;
const caller: FileCaller = {
  userId: `test_csch_user_${suffix}`,
  companyId,
  role: "OPERATOR",
  isSuperAdmin: false,
};
const fileIds: string[] = [];
let fileId = "";
let legId = "";

const consolidation = (
  extra: Partial<typeof consolidations.$inferInsert> = {},
): typeof consolidations.$inferInsert => ({
  id: `test_csch_c_${randomUUID().slice(0, 8)}`,
  companyId,
  consolidationNumber: `CONS-T-${randomUUID().slice(0, 8)}`,
  type: "LCL_CONSOLE",
  mode: "SEA",
  ...extra,
});

const masterDoc = (
  extra: Partial<typeof transportDocuments.$inferInsert> = {},
): typeof transportDocuments.$inferInsert => ({
  id: `test_csch_td_${randomUUID().slice(0, 8)}`,
  companyId,
  level: "MASTER",
  documentType: "MBL",
  status: "DRAFT",
  issuedByAtlas: false,
  ...extra,
});

async function rejects(p: PromiseLike<unknown>, pattern: RegExp) {
  const err = await Promise.resolve(p).then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).not.toBeNull();
  const message = `${(err as Error).message} ${String((err as { cause?: unknown }).cause ?? "")}`;
  expect(message).toMatch(pattern);
}

const CHECK = /CHECK constraint failed/;
const UNIQUE = /UNIQUE constraint failed/;

// ==== 2. TESTS ====

describe("consolidation schema guards", () => {
  beforeAll(async () => {
    await db
      .insert(companies)
      .values({ id: companyId, name: `Test CSCH Co ${suffix}` });
    await db.insert(addresses).values({
      id: carrierId,
      companyId,
      addressType: "OCA",
      companyName: "Test Ocean Carrier",
      street1: "Test Street 1",
      zipCode: "00000",
      city: "Test City",
      country: "ES",
    });
    const agg = await createFile(caller, {
      role: "FORWARDER",
      actingFor: "BUYER",
      incotermRule: "EXW",
      incotermNamedPlace: "Valencia",
      primaryMode: "MULTIMODAL",
    });
    fileId = agg.file.id;
    fileIds.push(fileId);
    const leg = await addLeg(caller, fileId, {
      segmentCode: "MAIN_CARRIAGE",
      mode: "SEA",
      contractingCarrierAddressId: carrierId,
    });
    legId = leg.id;
    await db.insert(consolidations).values(consolidation({ id: consId }));
  }, 60_000);

  afterAll(async () => {
    await deleteTestConsolidations([consId]);
    await deleteTestShipmentFiles(fileIds);
    await db
      .delete(documentNumberSeries)
      .where(eq(documentNumberSeries.companyId, companyId));
    await db.delete(addresses).where(inArray(addresses.id, [carrierId]));
    await db.delete(companies).where(eq(companies.id, companyId));
  });

  it("rejects an AIR_CONSOLE on a SEA mode", async () => {
    await rejects(
      db
        .insert(consolidations)
        .values(consolidation({ type: "AIR_CONSOLE", mode: "SEA" })),
      CHECK,
    );
  });

  it("rejects an IMO number on an AIR consolidation", async () => {
    await rejects(
      db.insert(consolidations).values(
        consolidation({
          type: "AIR_CONSOLE",
          mode: "AIR",
          imoNumber: "9074729",
        }),
      ),
      CHECK,
    );
  });

  it("rejects a member with neither a house document nor cargo", async () => {
    await rejects(
      db.insert(consolidationMembers).values({
        id: `test_csch_m_${randomUUID().slice(0, 8)}`,
        consolidationId: consId,
        fileId,
        legId,
        joinedAt: new Date(),
      }),
      CHECK,
    );
  });

  it("rejects a second member row for the same leg", async () => {
    const member = {
      consolidationId: consId,
      fileId,
      legId,
      grossWeightKg: 100,
      volumeCbm: 1,
      joinedAt: new Date(),
    };
    await db
      .insert(consolidationMembers)
      .values({ ...member, id: `test_csch_m1_${suffix}` });
    const other = consolidation();
    await db.insert(consolidations).values(other);
    try {
      await rejects(
        db.insert(consolidationMembers).values({
          ...member,
          id: `test_csch_m2_${suffix}`,
          consolidationId: other.id,
        }),
        UNIQUE,
      );
    } finally {
      await deleteTestConsolidations([other.id]);
    }
  });

  it("rejects a transport document owned by both a file and a consolidation", async () => {
    await rejects(
      db
        .insert(transportDocuments)
        .values(masterDoc({ fileId, consolidationId: consId })),
      CHECK,
    );
  });

  it("rejects a transport document with no owner", async () => {
    await rejects(db.insert(transportDocuments).values(masterDoc()), CHECK);
  });

  it("rejects a HOUSE document owned by a consolidation", async () => {
    await rejects(
      db.insert(transportDocuments).values(
        masterDoc({
          consolidationId: consId,
          level: "HOUSE",
          documentType: "HBL",
        }),
      ),
      CHECK,
    );
  });

  it("rejects a consolidation milestone outside the shared-leg codes", async () => {
    await rejects(
      db.insert(consolidationMilestones).values({
        id: `test_csch_ms_${randomUUID().slice(0, 8)}`,
        consolidationId: consId,
        // PICKED_UP is not a consolidation milestone code; bypass the type.
        code: "PICKED_UP" as unknown as "DEPARTED",
      }),
      CHECK,
    );
  });

  it("accepts a CONSOLIDATION number series row", async () => {
    await db.insert(documentNumberSeries).values({
      id: `test_csch_ser_${suffix}`,
      companyId,
      documentType: "CONSOLIDATION",
      year: 2026,
      prefix: "CONS-2026-",
    });
    const rows = await db
      .select()
      .from(documentNumberSeries)
      .where(eq(documentNumberSeries.id, `test_csch_ser_${suffix}`));
    expect(rows).toHaveLength(1);
  });
});
