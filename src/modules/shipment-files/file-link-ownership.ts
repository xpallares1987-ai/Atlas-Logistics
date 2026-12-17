/**
 * @file file-link-ownership.ts
 * @description Tenant ownership check for every record a shipment file can
 * link to (spec 6.7: all file routes are tenant-scoped). A target owned by
 * another company, or one whose owner cannot be established, is NOT_FOUND.
 * @module @atlas/modules/shipment-files/file-link-ownership
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */
import { eq } from "drizzle-orm";
import {
  bookings,
  commercialContracts,
  customsClearances,
  purchaseOrders,
  roadConsignments,
  shipments,
} from "../../db/schema/index.js";
import type { DbTx } from "./file-backfill.service.js";
import type { FileRow } from "./file-milestones.service.js";
import {
  FileDomainError,
  type AddLinkBody,
  type FileCaller,
} from "./shipment-files.schemas.js";

function deny(): never {
  throw new FileDomainError("NOT_FOUND", 404);
}

/**
 * Asserts that each target set on the link body belongs to the file's company.
 * - shipment: `company_id`; booking: `customer_id`; PO: buyer or supplier;
 * - customs clearance: importer company; contract: seller or buyer company;
 * - road consignment: through its shipment (an unlinked consignment is denied);
 * - airway bill: the table has no owner column, so only a super admin may link it.
 * @throws FileDomainError NOT_FOUND (404) on any mismatch.
 */
export async function assertLinkTargetsOwned(
  tx: DbTx,
  file: FileRow,
  body: AddLinkBody,
  caller: FileCaller,
): Promise<void> {
  const company = file.companyId;

  if (body.shipmentId) {
    const [row] = await tx
      .select({ owner: shipments.companyId })
      .from(shipments)
      .where(eq(shipments.id, body.shipmentId));
    if (!row || row.owner !== company) deny();
  }
  if (body.bookingId) {
    const [row] = await tx
      .select({ owner: bookings.customerId })
      .from(bookings)
      .where(eq(bookings.id, body.bookingId));
    if (!row || row.owner !== company) deny();
  }
  if (body.purchaseOrderId) {
    const [row] = await tx
      .select({
        buyer: purchaseOrders.buyerId,
        supplier: purchaseOrders.supplierId,
      })
      .from(purchaseOrders)
      .where(eq(purchaseOrders.id, body.purchaseOrderId));
    if (!row || (row.buyer !== company && row.supplier !== company)) deny();
  }
  if (body.customsClearanceId) {
    const [row] = await tx
      .select({ owner: customsClearances.importerCompanyId })
      .from(customsClearances)
      .where(eq(customsClearances.id, body.customsClearanceId));
    if (!row || row.owner !== company) deny();
  }
  if (body.commercialContractId) {
    const [row] = await tx
      .select({
        seller: commercialContracts.sellerCompanyId,
        buyer: commercialContracts.buyerCompanyId,
      })
      .from(commercialContracts)
      .where(eq(commercialContracts.id, body.commercialContractId));
    if (!row || (row.seller !== company && row.buyer !== company)) deny();
  }
  if (body.roadConsignmentId) {
    const [row] = await tx
      .select({ owner: shipments.companyId })
      .from(roadConsignments)
      .innerJoin(shipments, eq(shipments.id, roadConsignments.shipmentId))
      .where(eq(roadConsignments.id, body.roadConsignmentId));
    if (!row || row.owner !== company) deny();
  }
  if (body.airwayBillId && !caller.isSuperAdmin) deny();
}
