/**
 * @file portal-customer-dossier.service.ts
 * @description ADR 0089 Zero-Trust Customer Portal Shipment Dossier Service.
 * Aggregates e-POD delivery proof, Customs/CBAM clearance badges, and
 * non-DRAFT AR invoices without querying internal costs, AP invoices, or margins.
 * @module @atlas/services/portal/portal-customer-dossier
 * @see {@link docs/adr/0089-zero-trust-customer-portal-delivery-proof-and-ar-visibility.md}
 */

import { desc, eq, inArray } from "drizzle-orm";
import { db } from "../../db/index.js";
import { cbamDeclarationLines } from "../../db/schema/cbam.js";
import { companies } from "../../db/schema/core.js";
import {
  customsClearances,
  customsClearanceShipments,
} from "../../db/schema/customs_brokerage.js";
import { invoices } from "../../db/schema/finance.js";
import { shipments } from "../../db/schema/operations.js";
import { roadConsignments } from "../../db/schema/road_freight.js";
import {
  buildCustomerShipmentDossier,
  type CustomerShipmentDossier,
  type PortalConsignmentInput,
} from "../../scm/engines/portal-customer-dossier.engine.js";

// ==== 1. ERRORS & RESULT ====

export class PortalDossierError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(message: string, statusCode: number, code: string) {
    super(message);
    this.name = "PortalDossierError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface CustomerDossierLookupResult {
  companyId: string;
  dossier: CustomerShipmentDossier;
}

// ==== 2. HELPERS ====

function extractConsigneeSignatory(raw: unknown): string | null {
  if (!Array.isArray(raw)) return null;
  for (let i = raw.length - 1; i >= 0; i -= 1) {
    const entry = raw[i] as Record<string, unknown> | null;
    if (
      entry &&
      String(entry.role || "").toUpperCase() === "CONSIGNEE" &&
      typeof entry.signatoryName === "string" &&
      entry.signatoryName.trim()
    ) {
      return entry.signatoryName.trim();
    }
  }
  return null;
}

// ==== 3. DOSSIER PROJECTION SERVICE ====

/**
 * Loads only customer-safe relational slices for a shipment and delegates to
 * the pure Zero-Trust projection engine.
 */
export async function getCustomerShipmentDossier(
  shipmentId: string,
): Promise<CustomerDossierLookupResult> {
  const [shipment] = await db
    .select()
    .from(shipments)
    .where(eq(shipments.id, shipmentId))
    .limit(1);

  if (!shipment) {
    throw new PortalDossierError(
      `Shipment "${shipmentId}" not found.`,
      404,
      "SHIPMENT_NOT_FOUND",
    );
  }

  const [company] = await db
    .select({ creditHoldStatus: companies.creditHoldStatus })
    .from(companies)
    .where(eq(companies.id, shipment.companyId))
    .limit(1);

  const [consignmentRow] = await db
    .select()
    .from(roadConsignments)
    .where(eq(roadConsignments.shipmentId, shipmentId))
    .orderBy(desc(roadConsignments.updatedAt))
    .limit(1);

  const consignment: PortalConsignmentInput | null = consignmentRow
    ? {
        consignmentNumber: consignmentRow.consignmentNumber,
        status: consignmentRow.status,
        deliveryDateIso:
          consignmentRow.deliveryDate instanceof Date
            ? consignmentRow.deliveryDate.toISOString()
            : null,
        signatureChainSha256: consignmentRow.signatureChainSha256 ?? null,
        consigneeRemarks: consignmentRow.consigneeRemarks ?? null,
        signatoryName: extractConsigneeSignatory(
          consignmentRow.ecmrSignaturesData,
        ),
      }
    : null;

  const clearanceLinks = await db
    .select({ clearanceId: customsClearanceShipments.clearanceId })
    .from(customsClearanceShipments)
    .where(eq(customsClearanceShipments.shipmentId, shipmentId));

  const clearanceIds = [...new Set(clearanceLinks.map((l) => l.clearanceId))];
  const clearanceRows =
    clearanceIds.length > 0
      ? await db
          .select({
            mrn: customsClearances.mrn,
            status: customsClearances.status,
            isCbamApplicable: customsClearances.isCbamApplicable,
          })
          .from(customsClearances)
          .where(inArray(customsClearances.id, clearanceIds))
      : [];

  const cbamRows = await db
    .select({
      totalLineEmissionsTco2e: cbamDeclarationLines.totalLineEmissionsTco2e,
    })
    .from(cbamDeclarationLines)
    .where(eq(cbamDeclarationLines.shipmentId, shipmentId));

  const invoiceRows = await db
    .select({
      id: invoices.id,
      invoiceNumber: invoices.invoiceNumber,
      type: invoices.type,
      status: invoices.status,
      amountCents: invoices.amountCents,
      currency: invoices.currency,
      dueDate: invoices.dueDate,
    })
    .from(invoices)
    .where(eq(invoices.shipmentId, shipmentId));

  const dossier = buildCustomerShipmentDossier({
    shipmentId: shipment.id,
    trackingNumber: shipment.trackingNumber ?? null,
    shipmentStatus: shipment.status,
    origin: shipment.origin ?? null,
    destination: shipment.destination ?? null,
    consignment,
    clearances: clearanceRows.map((c) => ({
      mrn: c.mrn,
      status: c.status,
      isCbamApplicable: Boolean(c.isCbamApplicable),
    })),
    cbamLines: cbamRows.map((b) => ({
      totalLineEmissionsTco2e: Number(b.totalLineEmissionsTco2e) || 0,
    })),
    rawInvoices: invoiceRows.map((i) => ({
      id: i.id,
      invoiceNumber: i.invoiceNumber,
      type: i.type,
      status: i.status,
      amountCents: i.amountCents,
      currency: i.currency,
      dueDateIso: i.dueDate instanceof Date ? i.dueDate.toISOString() : null,
    })),
    companyCreditHoldStatus: company?.creditHoldStatus ?? "CLEAR",
  });

  return {
    companyId: shipment.companyId,
    dossier,
  };
}
