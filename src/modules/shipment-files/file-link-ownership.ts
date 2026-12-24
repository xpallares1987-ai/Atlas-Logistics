/**
 * @file file-link-ownership.ts
 * @description Tenant ownership rules for every record a shipment file can
 * link to (spec 6.6, 6.7). One predicate descriptor per target type, shared by
 * the link check (`assertLinkTargetsOwned`) and the candidates search, so the
 * two cannot drift. A target owned by another company, or one whose owner
 * cannot be established, is NOT_FOUND on a link and absent from a search.
 * @module @atlas/modules/shipment-files/file-link-ownership
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 * @see docs/superpowers/specs/2026-12-19-shipment-file-phase-2-design.md section 6.6
 */
import {
  and,
  eq,
  inArray,
  or,
  sql,
  type AnyColumn,
  type SQL,
} from "drizzle-orm";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";
import {
  airwayBills,
  bookings,
  commercialContracts,
  customsClearances,
  fileLinks,
  purchaseOrders,
  roadConsignments,
  shipments,
  transportDocuments,
} from "../../db/schema/index.js";
import type { FileLinkRole } from "../../scm/engines/shipment-file.vocabulary.js";
import type { DbTx } from "./file-backfill.service.js";
import type { FileRow } from "./file-milestones.service.js";
import {
  FileDomainError,
  type AddLinkBody,
  type FileCaller,
} from "./shipment-files.schemas.js";

// ==== 1. PREDICATE DESCRIPTORS ====

/** Both shipment roles share the shipment predicate. */
export type LinkTargetType =
  Exclude<FileLinkRole, "PRIMARY_SHIPMENT" | "HOUSE_SHIPMENT"> | "SHIPMENT";

/**
 * Describes one linkable table: where to read it, which columns identify and
 * display it, and the ownership filter. `where` is undefined only for a super
 * admin reading AWBs, which have no owner column.
 */
export interface LinkTargetQuery {
  table: SQLiteTable;
  idColumn: AnyColumn;
  /** Display number (spec 6.6 table). */
  label: SQL<string>;
  /** One short line: route or status. */
  sublabel: SQL<string | null>;
  createdAtColumn: AnyColumn;
  /** The `file_links` column that references this table. */
  linkColumn: AnyColumn;
  /** Ownership filter for the file's company; undefined = no filter. */
  where: SQL | undefined;
}

const SEP = " -> ";

/** `a -> b` when both ends are known, else the fallback. */
function route(
  a: AnyColumn,
  b: AnyColumn,
  fallback: AnyColumn,
): SQL<string | null> {
  return sql<
    string | null
  >`CASE WHEN ${a} IS NOT NULL AND ${b} IS NOT NULL THEN ${a} || ${SEP} || ${b} ELSE ${fallback} END`;
}

/**
 * Builds the descriptor for a target type.
 * - shipment: `company_id`; booking: `customer_id`; PO: buyer or supplier;
 * - customs clearance: importer company; contract: seller or buyer company;
 * - road consignment: through its shipment (an unlinked consignment is denied);
 * - airway bill: through the transport document of the company that references
 *   it (ADR 0092). An unowned AWB is visible to a super admin only, who is not
 *   filtered at all.
 * @param type - Target type.
 * @param fileCompanyId - Company of the file (every caller is scoped to it).
 * @param isSuperAdmin - Read by the AWB type only.
 * @returns The descriptor.
 */
export function linkTargetPredicate(
  type: LinkTargetType,
  fileCompanyId: string,
  isSuperAdmin: boolean,
): LinkTargetQuery {
  const company = fileCompanyId;
  switch (type) {
    case "SHIPMENT":
      return {
        table: shipments,
        idColumn: shipments.id,
        label: sql<string>`coalesce(${shipments.trackingNumber}, ${shipments.id})`,
        sublabel: route(
          shipments.origin,
          shipments.destination,
          shipments.status,
        ),
        createdAtColumn: shipments.createdAt,
        linkColumn: fileLinks.shipmentId,
        where: eq(shipments.companyId, company),
      };
    case "BOOKING":
      return {
        table: bookings,
        idColumn: bookings.id,
        label: sql<string>`coalesce(${bookings.referenceNumber}, ${bookings.id})`,
        sublabel: route(bookings.origin, bookings.destination, bookings.status),
        createdAtColumn: bookings.createdAt,
        linkColumn: fileLinks.bookingId,
        where: eq(bookings.customerId, company),
      };
    case "PURCHASE_ORDER":
      return {
        table: purchaseOrders,
        idColumn: purchaseOrders.id,
        label: sql<string>`${purchaseOrders.poNumber}`,
        sublabel: sql<string | null>`${purchaseOrders.status}`,
        createdAtColumn: purchaseOrders.createdAt,
        linkColumn: fileLinks.purchaseOrderId,
        where: or(
          eq(purchaseOrders.buyerId, company),
          eq(purchaseOrders.supplierId, company),
        ),
      };
    case "CUSTOMS_CLEARANCE":
      return {
        table: customsClearances,
        idColumn: customsClearances.id,
        label: sql<string>`${customsClearances.clearanceNumber}`,
        sublabel: sql<string | null>`${customsClearances.procedureType}`,
        createdAtColumn: customsClearances.createdAt,
        linkColumn: fileLinks.customsClearanceId,
        where: eq(customsClearances.importerCompanyId, company),
      };
    case "COMMERCIAL_CONTRACT":
      return {
        table: commercialContracts,
        idColumn: commercialContracts.id,
        label: sql<string>`${commercialContracts.contractNumber}`,
        sublabel: sql<string | null>`${commercialContracts.title}`,
        createdAtColumn: commercialContracts.createdAt,
        linkColumn: fileLinks.commercialContractId,
        where: or(
          eq(commercialContracts.sellerCompanyId, company),
          eq(commercialContracts.buyerCompanyId, company),
        ),
      };
    case "ROAD_CONSIGNMENT":
      return {
        table: roadConsignments,
        idColumn: roadConsignments.id,
        label: sql<string>`${roadConsignments.consignmentNumber}`,
        sublabel: route(
          roadConsignments.originCity,
          roadConsignments.destinationCity,
          roadConsignments.status,
        ),
        createdAtColumn: roadConsignments.createdAt,
        linkColumn: fileLinks.roadConsignmentId,
        // Through the shipment: a consignment without one is never owned.
        where: sql`EXISTS (SELECT 1 FROM ${shipments} WHERE ${shipments.id} = ${roadConsignments.shipmentId} AND ${shipments.companyId} = ${company})`,
      };
    case "AIRWAY_BILL":
      return {
        table: airwayBills,
        idColumn: airwayBills.id,
        label: sql<string>`${airwayBills.awbNumber}`,
        sublabel: route(
          airwayBills.originAirport,
          airwayBills.destinationAirport,
          airwayBills.status,
        ),
        createdAtColumn: airwayBills.createdAt,
        linkColumn: fileLinks.airwayBillId,
        where: isSuperAdmin
          ? undefined
          : sql`EXISTS (SELECT 1 FROM ${transportDocuments} WHERE ${transportDocuments.airwayBillId} = ${airwayBills.id} AND ${transportDocuments.companyId} = ${company})`,
      };
  }
}

// ==== 2. LINK LABELS ====

type LinkRow = typeof fileLinks.$inferSelect;

/** A file link with the display number of the record it points to. */
export type LabeledLink = LinkRow & { label: string | null };

/** Target type and id of a link; null when its target column is empty. */
function linkTarget(
  link: LinkRow,
): { type: LinkTargetType; id: string } | null {
  const pairs: [LinkTargetType, string | null][] = [
    ["SHIPMENT", link.shipmentId],
    ["BOOKING", link.bookingId],
    ["PURCHASE_ORDER", link.purchaseOrderId],
    ["CUSTOMS_CLEARANCE", link.customsClearanceId],
    ["COMMERCIAL_CONTRACT", link.commercialContractId],
    ["ROAD_CONSIGNMENT", link.roadConsignmentId],
    ["AIRWAY_BILL", link.airwayBillId],
  ];
  const hit = pairs.find(([, id]) => id !== null);
  return hit ? { type: hit[0], id: hit[1] as string } : null;
}

/**
 * Adds `label` (the same display number the candidates search shows) to each
 * link. One query per target type present, never one per link. The same
 * ownership filter as the link check applies (file company + real caller), so
 * a record reassigned to another company, or an unowned AWB for a tenant
 * caller, gets no label.
 * @param tx - Database handle.
 * @param links - The file's link rows.
 * @param fileCompanyId - Company of the file.
 * @param isSuperAdmin - Whether the caller is a super admin (AWB labels).
 * @returns The links in the same order; `label` is null when the record is
 * gone or not visible to the caller.
 */
export async function attachLinkLabels(
  tx: DbTx,
  links: LinkRow[],
  fileCompanyId: string,
  isSuperAdmin: boolean,
): Promise<LabeledLink[]> {
  const idsByType = new Map<LinkTargetType, Set<string>>();
  for (const link of links) {
    const target = linkTarget(link);
    if (!target) continue;
    const ids = idsByType.get(target.type) ?? new Set<string>();
    ids.add(target.id);
    idsByType.set(target.type, ids);
  }
  const labels = new Map<string, string | null>();
  for (const [type, ids] of idsByType) {
    const target = linkTargetPredicate(type, fileCompanyId, isSuperAdmin);
    const rows = await tx
      .select({ id: sql<string>`${target.idColumn}`, label: target.label })
      .from(target.table)
      .where(and(inArray(target.idColumn, [...ids]), target.where));
    for (const row of rows) labels.set(`${type}:${row.id}`, row.label);
  }
  return links.map((link) => {
    const target = linkTarget(link);
    return {
      ...link,
      label: target
        ? (labels.get(`${target.type}:${target.id}`) ?? null)
        : null,
    };
  });
}

// ==== 3. LINK CHECK ====

function deny(): never {
  throw new FileDomainError("NOT_FOUND", 404);
}

/**
 * Asserts one target id is owned; NOT_FOUND when missing, foreign or (an AWB
 * without an owning document, for a tenant) unowned.
 */
async function assertOwned(
  tx: DbTx,
  type: LinkTargetType,
  id: string,
  file: FileRow,
  caller: FileCaller,
): Promise<void> {
  const target = linkTargetPredicate(type, file.companyId, caller.isSuperAdmin);
  const [row] = await tx
    .select({ id: sql<string>`${target.idColumn}` })
    .from(target.table)
    .where(and(eq(target.idColumn, id), target.where));
  if (!row) deny();
}

/**
 * Asserts that each target set on the link body belongs to the file's company
 * (same predicates as the candidates search).
 * @throws FileDomainError NOT_FOUND (404) on any mismatch.
 */
export async function assertLinkTargetsOwned(
  tx: DbTx,
  file: FileRow,
  body: AddLinkBody,
  caller: FileCaller,
): Promise<void> {
  const checks: [LinkTargetType, string | undefined][] = [
    ["SHIPMENT", body.shipmentId],
    ["BOOKING", body.bookingId],
    ["PURCHASE_ORDER", body.purchaseOrderId],
    ["CUSTOMS_CLEARANCE", body.customsClearanceId],
    ["COMMERCIAL_CONTRACT", body.commercialContractId],
    ["ROAD_CONSIGNMENT", body.roadConsignmentId],
    ["AIRWAY_BILL", body.airwayBillId],
  ];
  for (const [type, id] of checks) {
    if (id) await assertOwned(tx, type, id, file, caller);
  }
}
