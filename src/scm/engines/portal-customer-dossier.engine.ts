/**
 * @file portal-customer-dossier.engine.ts
 * @description Pure Zero-Trust projection engine for ADR 0089 Customer Portal
 * Delivery Proof (e-POD SHA-256), Customs & EU CBAM Clearance Badges, and
 * Customer-Safe AR Invoice Visibility.
 *
 * Strictly framework-independent: zero Drizzle, libSQL, or Fastify imports.
 * Enforces Zero-Trust Financial Masking: NEVER emits AP invoices, DRAFT AR
 * invoices, internal costs, buy rates, gross margins, or internal hold notes.
 * @module @atlas/scm/engines/portal-customer-dossier
 * @see {@link docs/adr/0089-zero-trust-customer-portal-delivery-proof-and-ar-visibility.md}
 */

import { detectBox24DamageReservation } from "./epod-delivery-closure.engine.js";

// ==== 1. INPUT & SANITIZED OUTPUT CONTRACTS ====

export interface PortalConsignmentInput {
  consignmentNumber: string;
  status: string;
  deliveryDateIso: string | null;
  signatureChainSha256: string | null;
  consigneeRemarks: string | null;
  signatoryName: string | null;
}

export interface PortalClearanceInput {
  mrn: string;
  status: string;
  isCbamApplicable: boolean;
}

export interface PortalCbamLineInput {
  totalLineEmissionsTco2e: number;
}

export interface PortalRawInvoiceInput {
  id: string;
  invoiceNumber: string;
  type: string; // AR, AP, CN, DN
  status: string; // DRAFT, ISSUED, PARTIAL, PAID, OVERDUE
  amountCents: number;
  currency: string;
  dueDateIso: string | null;
}

export interface BuildCustomerDossierInput {
  shipmentId: string;
  trackingNumber: string | null;
  shipmentStatus: string;
  origin: string | null;
  destination: string | null;
  consignment: PortalConsignmentInput | null;
  clearances: readonly PortalClearanceInput[];
  cbamLines: readonly PortalCbamLineInput[];
  rawInvoices: readonly PortalRawInvoiceInput[];
  companyCreditHoldStatus: "CLEAR" | "ON_HOLD" | "OVERRIDE";
}

export interface SanitizedCustomerInvoice {
  id: string;
  invoiceNumber: string;
  status: "ISSUED" | "PARTIAL" | "PAID" | "OVERDUE";
  amountCents: number;
  currency: string;
  dueDateIso: string | null;
}

export interface CustomerShipmentDossier {
  shipmentId: string;
  trackingNumber: string | null;
  shipmentStatus: string;
  origin: string | null;
  destination: string | null;
  deliveryProof: {
    status: "VERIFIED_DELIVERED" | "DELIVERED_WITH_RESERVATIONS" | "PENDING";
    consignmentNumber: string | null;
    deliveredAt: string | null;
    signatoryName: string | null;
    deliveryProofSha256: string | null;
    hasOsdReservation: boolean;
    consigneeRemarks: string | null;
  };
  customsCompliance: {
    overallStatus: "CLEARED" | "IN_PROGRESS" | "NOT_REQUIRED";
    mrns: string[];
    clearedCount: number;
    totalActiveCount: number;
    cbamApplicable: boolean;
    cbamVerified: boolean;
  };
  billing: {
    billingStanding: "CLEAR" | "ACTION_REQUIRED";
    totalBilledCents: number;
    totalOutstandingCents: number;
    currency: string;
    invoices: SanitizedCustomerInvoice[];
  };
}

// ==== 2. HELPERS ====

const RELEASED_CLEARANCE_STATUSES = new Set(["LEVANTE_RELEASED", "DISCHARGED"]);

const CUSTOMER_VISIBLE_AR_STATUSES = new Set<
  SanitizedCustomerInvoice["status"]
>(["ISSUED", "PARTIAL", "PAID", "OVERDUE"]);

// ==== 3. ZERO-TRUST PROJECTION BUILDER ====

/**
 * Projects raw internal shipment/consignment/customs/invoice records into a
 * strictly sanitized customer-facing dossier. All AP invoices, DRAFT AR
 * invoices, internal costs, margins, and internal hold reasons are excluded.
 */
export function buildCustomerShipmentDossier(
  input: BuildCustomerDossierInput,
): CustomerShipmentDossier {
  // 1. e-POD Delivery Proof (ADR 0087)
  let deliveryStatus: CustomerShipmentDossier["deliveryProof"]["status"] =
    "PENDING";
  let hasOsdReservation = false;

  if (input.consignment) {
    const osd = detectBox24DamageReservation(
      input.consignment.consigneeRemarks,
      false,
    );
    hasOsdReservation = osd.detected;
    const isDelivered =
      String(input.consignment.status || "").toUpperCase() === "DELIVERED" ||
      Boolean(input.consignment.signatureChainSha256);

    if (isDelivered) {
      deliveryStatus = hasOsdReservation
        ? "DELIVERED_WITH_RESERVATIONS"
        : "VERIFIED_DELIVERED";
    }
  }

  // 2. Customs & EU CBAM Clearance Badges (ADR 0086)
  const activeClearances = input.clearances.filter(
    (c) => String(c.status || "").toUpperCase() !== "CANCELLED",
  );
  const clearedClearances = activeClearances.filter(
    (c) =>
      RELEASED_CLEARANCE_STATUSES.has(String(c.status || "").toUpperCase()) &&
      Boolean(String(c.mrn || "").trim()),
  );
  const mrns = [
    ...new Set(
      activeClearances.map((c) => String(c.mrn || "").trim()).filter(Boolean),
    ),
  ];
  const cbamApplicable = activeClearances.some((c) => c.isCbamApplicable);
  const cbamVerified =
    !cbamApplicable ||
    input.cbamLines.some(
      (l) =>
        Number.isFinite(l.totalLineEmissionsTco2e) &&
        l.totalLineEmissionsTco2e > 0,
    );

  let overallComplianceStatus: CustomerShipmentDossier["customsCompliance"]["overallStatus"] =
    "NOT_REQUIRED";
  if (activeClearances.length > 0) {
    overallComplianceStatus =
      clearedClearances.length === activeClearances.length && cbamVerified
        ? "CLEARED"
        : "IN_PROGRESS";
  }

  // 3. Zero-Trust AR Billing Projection (ADR 0085 — strictly non-DRAFT AR only)
  const visibleInvoices: SanitizedCustomerInvoice[] = [];
  let totalBilledCents = 0;
  let totalOutstandingCents = 0;

  for (const inv of input.rawInvoices) {
    if (String(inv.type || "").toUpperCase() !== "AR") continue;
    const normStatus = String(inv.status || "").toUpperCase() as
      SanitizedCustomerInvoice["status"] | string;
    if (
      !CUSTOMER_VISIBLE_AR_STATUSES.has(
        normStatus as SanitizedCustomerInvoice["status"],
      )
    ) {
      continue;
    }

    const safeStatus = normStatus as SanitizedCustomerInvoice["status"];
    const safeAmount = Math.max(0, Math.trunc(Number(inv.amountCents) || 0));
    visibleInvoices.push({
      id: inv.id,
      invoiceNumber: inv.invoiceNumber,
      status: safeStatus,
      amountCents: safeAmount,
      currency: inv.currency || "EUR",
      dueDateIso: inv.dueDateIso,
    });

    totalBilledCents += safeAmount;
    if (safeStatus !== "PAID") {
      totalOutstandingCents += safeAmount;
    }
  }

  const hasOverdue = visibleInvoices.some((i) => i.status === "OVERDUE");
  const billingStanding: "CLEAR" | "ACTION_REQUIRED" =
    input.companyCreditHoldStatus === "ON_HOLD" || hasOverdue
      ? "ACTION_REQUIRED"
      : "CLEAR";

  return {
    shipmentId: input.shipmentId,
    trackingNumber: input.trackingNumber,
    shipmentStatus: input.shipmentStatus,
    origin: input.origin,
    destination: input.destination,
    deliveryProof: {
      status: deliveryStatus,
      consignmentNumber: input.consignment?.consignmentNumber ?? null,
      deliveredAt: input.consignment?.deliveryDateIso ?? null,
      signatoryName: input.consignment?.signatoryName ?? null,
      deliveryProofSha256: input.consignment?.signatureChainSha256 ?? null,
      hasOsdReservation,
      consigneeRemarks: input.consignment?.consigneeRemarks ?? null,
    },
    customsCompliance: {
      overallStatus: overallComplianceStatus,
      mrns,
      clearedCount: clearedClearances.length,
      totalActiveCount: activeClearances.length,
      cbamApplicable,
      cbamVerified,
    },
    billing: {
      billingStanding,
      totalBilledCents,
      totalOutstandingCents,
      currency: visibleInvoices[0]?.currency || "EUR",
      invoices: visibleInvoices,
    },
  };
}
