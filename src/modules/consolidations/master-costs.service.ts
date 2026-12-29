/**
 * @file master-costs.service.ts
 * @description Master cost lines of a consolidation (ADR 0092, delivery 5):
 * what the carrier or co-loader charges for the whole console. Every write
 * recalculates the member shares.
 * @module @atlas/modules/consolidations/master-costs-service
 * @see docs/superpowers/specs/2026-12-21-shipment-file-legs-documents-consolidations-design.md
 */
import { randomUUID } from "node:crypto";
import { and, count, eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import { consolidationMasterCosts } from "../../db/schema/consolidation-costing.js";
import { addresses } from "../../db/schema/core/addresses.js";
import { CONSOLIDATION_MAX_COST_LINES } from "../../scm/engines/consolidations.engine.js";
import type { DbTx } from "../shipment-files/file-backfill.service.js";
import {
  FileDomainError,
  type FileCaller,
} from "../shipment-files/shipment-files.schemas.js";
import { listAllocations, type AllocationView } from "./allocation.service.js";
import {
  loadConsolidationForCaller,
  loadWritableConsolidation,
} from "./consolidation-access.js";
import type {
  CreateMasterCostBody,
  PatchMasterCostBody,
} from "./consolidations.schemas.js";
import {
  readConsolidationAggregate,
  type ConsolidationAggregate,
} from "./consolidations.service.js";
import { settleConsolidation } from "./settlement.service.js";

// ==== 1. READ ====

/** The active shares per line and member. */
export async function getAllocations(
  caller: FileCaller,
  id: string,
): Promise<AllocationView[]> {
  return db.transaction(async (tx) => {
    const cons = await loadConsolidationForCaller(tx, caller, id);
    return listAllocations(tx, cons.id);
  });
}

// ==== 2. WRITES ====

/** The vendor must exist in the shared partner registry (422). */
async function assertVendor(tx: DbTx, vendorAddressId?: string | null) {
  if (!vendorAddressId) return;
  const [found] = await tx
    .select({ id: addresses.id })
    .from(addresses)
    .where(eq(addresses.id, vendorAddressId));
  if (!found) throw new FileDomainError("ADDRESS_NOT_FOUND", 422);
}

async function assertLine(tx: DbTx, consolidationId: string, costId: string) {
  const [line] = await tx
    .select({ id: consolidationMasterCosts.id })
    .from(consolidationMasterCosts)
    .where(
      and(
        eq(consolidationMasterCosts.id, costId),
        eq(consolidationMasterCosts.consolidationId, consolidationId),
      ),
    );
  if (!line) throw new FileDomainError("NOT_FOUND", 404);
}

/** Recalculates, without checking the capacity: costs move no cargo. */
const recalculate = (
  tx: DbTx,
  caller: FileCaller,
  consolidationId: string,
  dropLineId?: string,
) =>
  settleConsolidation(tx, caller, consolidationId, {
    before: null,
    checkCapacity: false,
    reallocate: true,
    dropLineId,
  });

export async function addMasterCost(
  caller: FileCaller,
  id: string,
  body: CreateMasterCostBody,
): Promise<ConsolidationAggregate> {
  return db.transaction(async (tx) => {
    const cons = await loadWritableConsolidation(tx, caller, id);
    const [{ n }] = await tx
      .select({ n: count() })
      .from(consolidationMasterCosts)
      .where(eq(consolidationMasterCosts.consolidationId, cons.id));
    if (n >= CONSOLIDATION_MAX_COST_LINES) {
      throw new FileDomainError("CONSOLIDATION_TOO_LARGE", 413);
    }
    await assertVendor(tx, body.vendorAddressId);
    await tx.insert(consolidationMasterCosts).values({
      ...body,
      id: `cmc_${randomUUID()}`,
      consolidationId: cons.id,
    });
    await recalculate(tx, caller, cons.id);
    return readConsolidationAggregate(tx, caller, cons.id);
  });
}

export async function patchMasterCost(
  caller: FileCaller,
  id: string,
  costId: string,
  body: PatchMasterCostBody,
): Promise<ConsolidationAggregate> {
  return db.transaction(async (tx) => {
    const cons = await loadWritableConsolidation(tx, caller, id);
    await assertLine(tx, cons.id, costId);
    await assertVendor(tx, body.vendorAddressId);
    await tx
      .update(consolidationMasterCosts)
      .set({ ...body, updatedAt: new Date() })
      .where(eq(consolidationMasterCosts.id, costId));
    await recalculate(tx, caller, cons.id);
    return readConsolidationAggregate(tx, caller, cons.id);
  });
}

export async function removeMasterCost(
  caller: FileCaller,
  id: string,
  costId: string,
): Promise<ConsolidationAggregate> {
  return db.transaction(async (tx) => {
    const cons = await loadWritableConsolidation(tx, caller, id);
    await assertLine(tx, cons.id, costId);
    await recalculate(tx, caller, cons.id, costId);
    return readConsolidationAggregate(tx, caller, cons.id);
  });
}
