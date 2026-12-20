/**
 * @file shipment-file-phase-2-migration.test.ts
 * @description Checks the phase 2 schema of the shipment file: the purchase
 * Incoterm columns are guarded by a TRADER-only CHECK, and corrections
 * cascade with their milestone and file.
 * @module @atlas/tests/shipment-file-phase-2-migration
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import { afterAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "../src/db/index.js";
import {
  fileMilestoneCorrections,
  fileMilestones,
  shipmentFiles,
} from "../src/db/schema/index.js";
import { deleteTestShipmentFiles } from "./helpers/shipment-file-cleanup.js";

const COMPANY_ID = "c-1";
const SELLER_FILE = "test_sfp2_seller";
const TRADER_FILE = "test_sfp2_trader";
const CASCADE_FILE = "test_sfp2_cascade";
const MILESTONE_ID = "test_sfp2_milestone";
const CORRECTION_ID = "test_sfp2_correction";

describe("shipment file phase 2 schema", () => {
  afterAll(async () => {
    await db
      .delete(fileMilestoneCorrections)
      .where(eq(fileMilestoneCorrections.id, CORRECTION_ID));
    await deleteTestShipmentFiles([SELLER_FILE, TRADER_FILE, CASCADE_FILE]);
  });

  it("rejects purchase Incoterm on a non-trader file", async () => {
    // Drizzle wraps the driver error: the constraint name is on `cause`.
    const failure = await db
      .insert(shipmentFiles)
      .values({
        id: SELLER_FILE,
        companyId: COMPANY_ID,
        fileNumber: "FILE-TEST-SFP2-1",
        userRole: "SELLER",
        primaryMode: "SEA_FCL",
        purchaseIncotermRule: "FOB",
      })
      .then(
        () => null,
        (err: unknown) => err,
      );
    expect(failure).toBeInstanceOf(Error);
    const cause = (failure as Error).cause;
    expect(
      `${(failure as Error).message} ${cause instanceof Error ? cause.message : ""}`,
    ).toContain("shipment_files_purchase_incoterm_trader_only");
  });

  it("accepts purchase Incoterm on a trader file", async () => {
    await db.insert(shipmentFiles).values({
      id: TRADER_FILE,
      companyId: COMPANY_ID,
      fileNumber: "FILE-TEST-SFP2-2",
      userRole: "TRADER",
      primaryMode: "SEA_FCL",
      purchaseIncotermRule: "FOB",
      purchaseIncotermVersion: "2020",
      purchaseIncotermNamedPlace: "Shanghai",
      purchaseNamedPlaceIsSellerPremises: false,
    });
    const [row] = await db
      .select()
      .from(shipmentFiles)
      .where(eq(shipmentFiles.id, TRADER_FILE));
    expect(row?.purchaseIncotermRule).toBe("FOB");
    expect(row?.purchaseNamedPlaceIsSellerPremises).toBe(false);
  });

  it("cascades corrections with the milestone", async () => {
    await db.insert(shipmentFiles).values({
      id: CASCADE_FILE,
      companyId: COMPANY_ID,
      fileNumber: "FILE-TEST-SFP2-3",
      userRole: "FORWARDER",
      primaryMode: "SEA_FCL",
    });
    await db.insert(fileMilestones).values({
      id: MILESTONE_ID,
      fileId: CASCADE_FILE,
      scopeType: "FILE",
      code: "ORDER_PLACED",
      ownerSide: "SELLER",
    });
    await db.insert(fileMilestoneCorrections).values({
      id: CORRECTION_ID,
      milestoneId: MILESTONE_ID,
      fileId: CASCADE_FILE,
      field: "ACTUAL",
      newSource: "MANUAL",
      newTrustRank: 50,
      createdAt: new Date(),
    });
    await db.delete(shipmentFiles).where(eq(shipmentFiles.id, CASCADE_FILE));
    const rows = await db
      .select()
      .from(fileMilestoneCorrections)
      .where(eq(fileMilestoneCorrections.id, CORRECTION_ID));
    expect(rows).toHaveLength(0);
  });
});
