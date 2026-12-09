/**
 * @file types.ts
 * @description Type contracts and sample carrier invoice presets for FreightMatching.
 * @module @atlas/frontend/features/invoicing/components/Tab/FreightMatching/types
 */

export interface FreightInvoiceLineItem {
  id: string;
  extractionId: string;
  lineNumber: number;
  rawDescription: string;
  normalizedCode: string;
  chargeCategory: string;
  quantity: number;
  unitCode: string;
  unitPriceEur: number;
  lineTotalEur: number;
  containerReference?: string | null;
  matchStatus: string;
}

export interface ThreeWayMatchAuditItem {
  id: string;
  extractionId: string;
  shipmentId: string;
  totalInvoiceAmountEur: number;
  totalOperationalAmountEur: number;
  varianceAmountEur: number;
  variancePercentage: number;
  toleranceThresholdEur: number;
  verdict: "APPROVED_AUTO" | "APPROVED_MANUAL" | "DISPUTE_REJECTED";
  discrepancyCategory?: string | null;
  discrepancyReason?: string | null;
  reviewedBy?: string | null;
  createdAt: string;
}

export interface FreightExtraction {
  id: string;
  invoiceNumber: string;
  carrierAddressId?: string | null;
  shipmentId?: string | null;
  shipmentReference?: string | null;
  invoiceDate?: string | null;
  dueDate?: string | null;
  currency: string;
  subtotalAmount: number;
  taxAmount: number;
  totalAmount: number;
  totalAmountEur: number;
  extractionConfidence: number;
  matchingStatus:
    | "PENDING_RECONCILIATION"
    | "RECONCILED_MATCH"
    | "DISCREPANCY_DETECTED"
    | "MANUAL_REVIEW";
  rawDocumentUrl?: string | null;
  notes?: string | null;
  createdAt: string;
  lines?: FreightInvoiceLineItem[];
  audits?: ThreeWayMatchAuditItem[];
}

export const SAMPLE_MAERSK_INVOICE = `MAERSK A/S - OCEAN FREIGHT INVOICE
Invoice No: MSK-INV-2026-9812
Date: 2026-11-20
Vessel / Voyage: MAERSK MC-KINNEY MOLLER / 2604E
Shipment Booking Ref: BK-2026-67116
B/L Number: MSKU928471200
Currency: EUR

ITEMIZED CHARGES:
1. Ocean Base Freight (40HC) : 2400.00 EUR
2. Bunker Adjustment Factor (BAF) : 380.00 EUR
3. Terminal Handling Charge Origin (THC-O) : 195.00 EUR
4. Terminal Handling Charge Destination (THC-D) : 210.00 EUR
5. International Security Surcharge (ISPS) : 45.00 EUR
6. Container Demurrage Accrual (3 Excess Days) : 340.00 EUR

SUBTOTAL: 3570.00 EUR
VAT (0% Export Transport): 0.00 EUR
TOTAL DUE: 3570.00 EUR`;

export const SAMPLE_DISCREPANCY_INVOICE = `CMA CGM SA - CARRIER INVOICE
Invoice No: CMA-INV-88741
Date: 2026-11-22
Vessel / Voyage: CMA CGM JACQUES SAADE / 2611W
Shipment Ref: BK-2026-67116
Container: MSKU9284712
Currency: EUR

CHARGES:
Ocean Freight: 2850.00 EUR
Bunker Surcharge BAF: 650.00 EUR
Terminal Handling Origin: 280.00 EUR
Unscheduled Port Congestion Surcharge: 420.00 EUR
Late Gate In Fee: 180.00 EUR

TOTAL: 4380.00 EUR`;
