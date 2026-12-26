/**
 * @file consolidation-read.service.ts
 * @description Shipment-side read model of file consolidations (ADR 0092,
 * delivery 4): the consolidations a shipment's primary file belongs to, with
 * their member counts. Feeds the SCM Shipment360 view, which replaced the
 * retired SCM v1 consolidation tables with these.
 * @module @atlas/modules/consolidations/read-service
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import { and, asc, count, eq, inArray } from "drizzle-orm";
import { db } from "../../db/index.js";
import {
  consolidationMembers,
  consolidations,
  fileLinks,
} from "../../db/schema/index.js";
import type { ConsolidationRow } from "../../db/schema/consolidations.js";

// ==== 1. TYPES ====

/** One consolidation as the shipment view shows it. */
export interface ShipmentConsolidationSummary {
  id: string;
  consolidationNumber: string;
  type: ConsolidationRow["type"];
  status: ConsolidationRow["status"];
  mode: ConsolidationRow["mode"];
  /** Members of the whole consolidation, not only this shipment's file. */
  memberCount: number;
}

// ==== 2. QUERY ====

/**
 * Lists the consolidations the shipment's primary file is a member of,
 * once each, ordered by consolidation number. The path is file_links
 * (PRIMARY_SHIPMENT) → file → consolidation_members → consolidations.
 */
export async function listConsolidationsForShipment(
  shipmentId: string,
): Promise<ShipmentConsolidationSummary[]> {
  const memberOf = db
    .select({ id: consolidationMembers.consolidationId })
    .from(consolidationMembers)
    .innerJoin(fileLinks, eq(fileLinks.fileId, consolidationMembers.fileId))
    .where(
      and(
        eq(fileLinks.shipmentId, shipmentId),
        eq(fileLinks.linkRole, "PRIMARY_SHIPMENT"),
      ),
    );
  const rows = await db
    .select({
      id: consolidations.id,
      consolidationNumber: consolidations.consolidationNumber,
      type: consolidations.type,
      status: consolidations.status,
      mode: consolidations.mode,
      memberCount: count(consolidationMembers.id),
    })
    .from(consolidations)
    .leftJoin(
      consolidationMembers,
      eq(consolidationMembers.consolidationId, consolidations.id),
    )
    .where(inArray(consolidations.id, memberOf))
    .groupBy(consolidations.id)
    .orderBy(asc(consolidations.consolidationNumber));
  return rows;
}
