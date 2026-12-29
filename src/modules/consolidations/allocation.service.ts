/**
 * @file allocation.service.ts
 * @description Splits the master cost lines of a consolidation across its
 * member files (ADR 0092, delivery 5). A recalculation voids the active shares
 * with their `costs` rows and posts new ones; a share whose cost finance has
 * reconciled locks the whole allocation. A file without a primary shipment
 * keeps a pending share, posted when the link is added.
 * @module @atlas/modules/consolidations/allocation
 * @see docs/superpowers/specs/2026-12-21-shipment-file-legs-documents-consolidations-design.md
 */
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNotNull, ne, sql } from "drizzle-orm";
import { calculateChargeableWeight, prorateMasterCosts } from "@atlas/shared";
import {
  consolidationCostAllocations,
  consolidationMasterCosts,
  type ConsolidationCostAllocationRow,
  type ConsolidationMasterCostRow,
} from "../../db/schema/consolidation-costing.js";
import { consolidationMembers } from "../../db/schema/consolidation-members.js";
import {
  consolidations,
  type ConsolidationRow,
} from "../../db/schema/consolidations.js";
import { costs } from "../../db/schema/finance.js";
import { fileLinks, shipmentFiles } from "../../db/schema/shipment-files.js";
import { basisModeFor } from "../../scm/engines/consolidations.engine.js";
import { CONSOLIDATION_PRORATE_SOURCE } from "../../scm/engines/shipment-file.vocabulary.js";
import type { DbTx } from "../shipment-files/file-backfill.service.js";
import {
  FileDomainError,
  type FileCaller,
} from "../shipment-files/shipment-files.schemas.js";
import { publishConsolidationEvent } from "./consolidation-access.js";
import type { MemberCargoRow } from "./settlement.service.js";

// ==== 1. TYPES ====

/** An active share as the API returns it. */
export interface AllocationView extends ConsolidationCostAllocationRow {
  fileNumber: string;
}

/** A share before it is written. */
type NewShare = typeof consolidationCostAllocations.$inferInsert;
type NewCost = typeof costs.$inferInsert;

/** Rows per insert statement, to stay under the SQLite parameter limit. */
const CHUNK = 500;

// ==== 2. READ ====

/** The active shares, by line and then by member. */
export async function listAllocations(
  tx: DbTx,
  consolidationId: string,
): Promise<AllocationView[]> {
  const rows = await tx
    .select({
      share: consolidationCostAllocations,
      fileNumber: shipmentFiles.fileNumber,
    })
    .from(consolidationCostAllocations)
    .innerJoin(
      consolidationMasterCosts,
      eq(
        consolidationMasterCosts.id,
        consolidationCostAllocations.masterCostId,
      ),
    )
    .innerJoin(
      shipmentFiles,
      eq(shipmentFiles.id, consolidationCostAllocations.fileId),
    )
    .leftJoin(
      consolidationMembers,
      eq(consolidationMembers.id, consolidationCostAllocations.memberId),
    )
    .where(
      and(
        eq(consolidationMasterCosts.consolidationId, consolidationId),
        ne(consolidationCostAllocations.status, "VOID"),
      ),
    )
    .orderBy(
      asc(consolidationMasterCosts.createdAt),
      asc(consolidationMasterCosts.id),
      asc(consolidationMembers.joinedAt),
      asc(consolidationMembers.id),
    );
  return rows.map((r) => ({ ...r.share, fileNumber: r.fileNumber }));
}

// ==== 3. POSTING ====

/** The `costs` row of one share with a shipment. */
function costOfShare(
  share: { id: string; amount: number; currency: string },
  line: ConsolidationMasterCostRow,
  consolidationNumber: string,
  shipmentId: string,
): NewCost {
  return {
    id: `cost_${randomUUID()}`,
    shipmentId,
    vendorId: line.vendorAddressId,
    amount: share.amount,
    currency: share.currency,
    description: `${line.description} (${consolidationNumber} share)`,
    costCategory: line.costCategory,
    sourceType: CONSOLIDATION_PRORATE_SOURCE,
    sourceEntityId: share.id,
  };
}

/**
 * The primary shipment of each of these files that has one. A file may link
 * several; the oldest link takes the share, so a recalculation never moves it.
 */
async function primaryShipments(
  tx: DbTx,
  fileIds: string[],
): Promise<Map<string, string>> {
  const links = await tx
    .select({ fileId: fileLinks.fileId, shipmentId: fileLinks.shipmentId })
    .from(fileLinks)
    .where(
      and(
        inArray(fileLinks.fileId, fileIds),
        eq(fileLinks.linkRole, "PRIMARY_SHIPMENT"),
      ),
    )
    // Newest first: the last entry of a file, its oldest link, wins the map.
    // `created_at` counts seconds, so the rowid breaks a tie.
    .orderBy(desc(fileLinks.createdAt), desc(sql`${fileLinks}.rowid`));
  return new Map(
    links.flatMap((l) => (l.shipmentId ? [[l.fileId, l.shipmentId]] : [])),
  );
}

/**
 * Voids the active shares of a consolidation and deletes their `costs` rows.
 * Throws 409 ALLOCATION_RECONCILED when finance reconciled any of them.
 * @returns How many shares were voided.
 */
async function voidActiveShares(
  tx: DbTx,
  consolidationId: string,
): Promise<number> {
  const active = await tx
    .select({
      id: consolidationCostAllocations.id,
      costId: consolidationCostAllocations.costId,
    })
    .from(consolidationCostAllocations)
    .innerJoin(
      consolidationMasterCosts,
      eq(
        consolidationMasterCosts.id,
        consolidationCostAllocations.masterCostId,
      ),
    )
    .where(
      and(
        eq(consolidationMasterCosts.consolidationId, consolidationId),
        ne(consolidationCostAllocations.status, "VOID"),
      ),
    );
  if (active.length === 0) return 0;
  const costIds = active.flatMap((s) => (s.costId ? [s.costId] : []));
  for (let i = 0; i < costIds.length; i += CHUNK) {
    const [reconciled] = await tx
      .select({ id: costs.id })
      .from(costs)
      .where(
        and(
          inArray(costs.id, costIds.slice(i, i + CHUNK)),
          isNotNull(costs.reconciledApInvoiceId),
        ),
      )
      .limit(1);
    if (reconciled) {
      throw new FileDomainError("ALLOCATION_RECONCILED", 409);
    }
  }
  const voidedAt = new Date();
  for (let i = 0; i < active.length; i += CHUNK) {
    await tx
      .update(consolidationCostAllocations)
      .set({ status: "VOID", voidedAt, costId: null })
      .where(
        inArray(
          consolidationCostAllocations.id,
          active.slice(i, i + CHUNK).map((s) => s.id),
        ),
      );
  }
  for (let i = 0; i < costIds.length; i += CHUNK) {
    await tx
      .delete(costs)
      .where(inArray(costs.id, costIds.slice(i, i + CHUNK)));
  }
  return active.length;
}

// ==== 4. RECALCULATION ====

/**
 * Recalculates every master cost line over the members. `dropLineId` names a
 * line being deleted: its shares are voided with the rest and then it goes.
 */
export async function reallocate(
  tx: DbTx,
  caller: FileCaller,
  cons: ConsolidationRow,
  members: MemberCargoRow[],
  dropLineId?: string,
): Promise<void> {
  const voided = await voidActiveShares(tx, cons.id);
  if (dropLineId) {
    await tx
      .delete(consolidationMasterCosts)
      .where(eq(consolidationMasterCosts.id, dropLineId));
  }
  const lines = await tx
    .select()
    .from(consolidationMasterCosts)
    .where(eq(consolidationMasterCosts.consolidationId, cons.id))
    .orderBy(
      asc(consolidationMasterCosts.createdAt),
      asc(consolidationMasterCosts.id),
    );

  const shares: NewShare[] = [];
  const posted: NewCost[] = [];
  if (lines.length > 0 && members.length > 0) {
    const mode = basisModeFor(cons.type, cons.mode);
    const items = members.map(({ member, cargo }) => {
      const grossWeightKg = cargo.grossWeightKg ?? 0;
      const volumeCbm = cargo.volumeCbm ?? 0;
      return {
        shipmentId: member.id,
        houseDocumentNumber: "",
        grossWeightKg,
        volumeCbm,
        chargeableWeightKg: calculateChargeableWeight({
          grossWeightKg,
          volumeCbm,
          mode,
        }).chargeableWeightKg,
      };
    });
    const fileOf = new Map(members.map((m) => [m.member.id, m.member.fileId]));
    const shipmentOf = await primaryShipments(tx, [...fileOf.values()]);

    for (const line of lines) {
      const { allocations } = prorateMasterCosts({
        masterCostId: line.id,
        masterCostName: line.description,
        masterAmount: line.amount,
        currency: line.currency,
        allocationBasis: line.allocationBasis,
        houseItems: items,
      });
      // From the basis values: the library's percentage is rounded.
      const total = allocations.reduce((sum, a) => sum + a.basisValue, 0);
      for (const allocation of allocations) {
        const memberId = allocation.shipmentId;
        const fileId = fileOf.get(memberId)!;
        const shipmentId = shipmentOf.get(fileId) ?? null;
        const share: NewShare = {
          id: `calc_${randomUUID()}`,
          masterCostId: line.id,
          memberId,
          fileId,
          shipmentId,
          basisValue: allocation.basisValue,
          shareRatio:
            total > 0 ? allocation.basisValue / total : 1 / members.length,
          amount: allocation.allocatedAmount,
          currency: line.currency,
          status: "PENDING_NO_SHIPMENT",
        };
        if (shipmentId) {
          const cost = costOfShare(
            share as { id: string; amount: number; currency: string },
            line,
            cons.consolidationNumber,
            shipmentId,
          );
          posted.push(cost);
          share.status = "POSTED";
          share.costId = cost.id;
        }
        shares.push(share);
      }
    }
  }

  for (let i = 0; i < posted.length; i += CHUNK) {
    await tx.insert(costs).values(posted.slice(i, i + CHUNK));
  }
  for (let i = 0; i < shares.length; i += CHUNK) {
    await tx
      .insert(consolidationCostAllocations)
      .values(shares.slice(i, i + CHUNK));
  }
  if (lines.length > 0 || voided > 0 || dropLineId) {
    await publishConsolidationEvent(
      tx,
      caller,
      "consolidation.costs_allocated",
      cons,
      { lines: lines.length, shares: shares.length },
    );
  }
}

// ==== 5. PENDING SHARES ====

/**
 * Posts the pending shares of a file that just got its primary shipment,
 * whatever the status of their consolidations.
 */
export async function postPendingShares(
  tx: DbTx,
  caller: FileCaller,
  fileId: string,
  shipmentId: string,
): Promise<void> {
  const pending = await tx
    .select({
      share: consolidationCostAllocations,
      line: consolidationMasterCosts,
      consolidationNumber: consolidations.consolidationNumber,
      consolidationId: consolidations.id,
      companyId: consolidations.companyId,
    })
    .from(consolidationCostAllocations)
    .innerJoin(
      consolidationMasterCosts,
      eq(
        consolidationMasterCosts.id,
        consolidationCostAllocations.masterCostId,
      ),
    )
    .innerJoin(
      consolidations,
      eq(consolidations.id, consolidationMasterCosts.consolidationId),
    )
    .where(
      and(
        eq(consolidationCostAllocations.fileId, fileId),
        eq(consolidationCostAllocations.status, "PENDING_NO_SHIPMENT"),
      ),
    );
  for (const row of pending) {
    const { share, line, consolidationNumber } = row;
    const cost = costOfShare(share, line, consolidationNumber, shipmentId);
    await tx.insert(costs).values(cost);
    await tx
      .update(consolidationCostAllocations)
      .set({ status: "POSTED", shipmentId, costId: cost.id })
      .where(eq(consolidationCostAllocations.id, share.id));
    await publishConsolidationEvent(
      tx,
      caller,
      "consolidation.costs_allocated",
      { id: row.consolidationId, companyId: row.companyId },
      { lines: 1, shares: 1 },
    );
  }
}
