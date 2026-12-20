/**
 * @file eu-distance-sales.ts
 * @description EU customs reform: product identifiers (PID), temporary
 * EUR 3 duty and Union handling fee for distance sales, plus the dated
 * EU Customs Data Hub milestones. Pure logic, no I/O.
 * @module @atlas/api/modules/customs/eu-distance-sales
 *
 * Official sources (verified 2026-12-20):
 * - Temporary EUR 3 duty: Council Regulation (EU) 2026/382, Art. 2 —
 *   EUR 3 per item, consignment intrinsic value <= EUR 150, IOSS
 *   VAT-exempt importation or postal consignment, 2026-07-01 until
 *   2028-07-01. https://eur-lex.europa.eu/eli/reg/2026/382/oj/eng
 * - Union handling fee: Regulation (EU) 2026/2108, Art. 20(2) (fixed
 *   amount per item, distance sales, no value threshold) and Commission
 *   Delegated Regulation (EU) 2026/2152, Arts. 1-2 — EUR 2 per item,
 *   applies from 2026-11-01.
 *   https://eur-lex.europa.eu/eli/reg_del/2026/2152/oj
 * - Product identifiers: Commission Delegated Regulation (EU) 2026/1022
 *   (TARIC codes C127/C128/C129, exemption Y081; mandatory from
 *   2026-11-01) and DG TAXUD guidance of 2026-11-03.
 *   https://eur-lex.europa.eu/eli/reg_del/2026/1022/oj/eng
 *   https://taxation-customs.ec.europa.eu/news/product-identifiers-e-commerce-imports-mandatory-1-november-2026-2026-11-03_en
 * - EU Customs Data Hub milestones: Council press release 2026-03-26 —
 *   operational for e-commerce goods on 2028-07-01, all movements of
 *   goods in scope by 2034-03-01.
 *   https://www.consilium.europa.eu/en/press/press-releases/2026/03/26/eu-customs-council-and-parliament-agree-on-landmark-reform/
 */

/** An "item" groups goods sharing tariff classification, description and,
 * where declared, origin; quantity alone does not multiply the charges. */
export interface DistanceSaleItem {
  tariffClassification: string;
  description: string;
  originCountry?: string;
  quantity: number;
  productIdentifiers: ProductIdentifiers;
}

export interface ProductIdentifiers {
  /** M-PID (TARIC C127): seller/marketplace/platform reference. Mandatory. */
  merchantPid: string;
  /** NS-PID (TARIC C128): manufacturer model/part/style number. Mandatory. */
  manufacturerPidNonStandardised: string;
  /** S-PID (TARIC C129): EAN/UPC/ISBN/GTIN where one exists. */
  manufacturerPidStandardised?: string;
  /** Y081: declare instead of an S-PID when none exists. */
  standardisedPidExemption?: "Y081";
}

export interface DistanceSaleChargesInput {
  /** ISO date (YYYY-MM-DD) of the customs declaration. */
  declarationDate: string;
  /** Goods sold in distance sales to a customer in the EU customs territory. */
  isDistanceSale: boolean;
  /** IOSS VAT-exempt importation or postal consignment (Reg. 2026/382 Art. 2). */
  isIossOrPostal: boolean;
  consignmentIntrinsicValueEur: number;
  items: DistanceSaleItem[];
}

export interface DistanceSaleCharges {
  /** Distinct items after grouping by classification/description/origin. */
  itemCount: number;
  /** EUR 3 per item; 0 outside its window/conditions. */
  temporaryDutyEur: number;
  /** EUR 2 per item; 0 before 2026-11-01 or for non-distance sales. */
  unionHandlingFeeEur: number;
  totalEur: number;
  /** PID problems per item index; empty when every item is declarable. */
  pidErrors: string[];
}

export const EU_CUSTOMS_MILESTONES = [
  {
    date: "2026-07-01",
    status: "in-force",
    event:
      "EUR 150 duty relief abolished; temporary EUR 3 duty per item (<= EUR 150, IOSS/postal) applies. PIDs voluntary.",
  },
  {
    date: "2026-11-01",
    status: "in-force",
    event:
      "Product identifiers mandatory and enforced; Union handling fee of EUR 2 per item applies to distance sales at any value.",
  },
  {
    date: "2028-07-01",
    status: "future",
    event:
      "EU Customs Data Hub operational for e-commerce goods; temporary EUR 3 duty ends and normal tariffs apply.",
  },
  {
    date: "2034-03-01",
    status: "future",
    event: "All movements of goods brought into the EU Customs Data Hub scope.",
  },
] as const;

const TEMPORARY_DUTY_EUR_PER_ITEM = 3;
const TEMPORARY_DUTY_MAX_INTRINSIC_VALUE_EUR = 150;
const TEMPORARY_DUTY_FROM = "2026-07-01";
const TEMPORARY_DUTY_UNTIL = "2028-07-01"; // exclusive: replaced by normal tariffs
const HANDLING_FEE_EUR_PER_ITEM = 2;
const HANDLING_FEE_FROM = "2026-11-01";

export function validateProductIdentifiers(
  pids: ProductIdentifiers,
): string[] {
  const errors: string[] = [];
  if (!pids.merchantPid?.trim()) errors.push("M-PID (C127) is mandatory");
  if (!pids.manufacturerPidNonStandardised?.trim())
    errors.push("NS-PID (C128) is mandatory");
  const hasStandardised = Boolean(pids.manufacturerPidStandardised?.trim());
  if (hasStandardised && pids.standardisedPidExemption)
    errors.push("S-PID (C129) and exemption Y081 are mutually exclusive");
  if (!hasStandardised && pids.standardisedPidExemption !== "Y081")
    errors.push("S-PID (C129) required, or declare exemption Y081");
  return errors;
}

export function calculateDistanceSaleCharges(
  input: DistanceSaleChargesInput,
): DistanceSaleCharges {
  const distinct = new Set(
    input.items.map(
      (item) =>
        `${item.tariffClassification}|${item.description}|${item.originCountry ?? ""}`,
    ),
  );
  const itemCount = distinct.size;
  const pidErrors = input.items.flatMap((item, index) =>
    validateProductIdentifiers(item.productIdentifiers).map(
      (error) => `items[${index}]: ${error}`,
    ),
  );

  const temporaryDutyApplies =
    input.isDistanceSale &&
    input.isIossOrPostal &&
    input.consignmentIntrinsicValueEur <=
      TEMPORARY_DUTY_MAX_INTRINSIC_VALUE_EUR &&
    input.declarationDate >= TEMPORARY_DUTY_FROM &&
    input.declarationDate < TEMPORARY_DUTY_UNTIL;
  const handlingFeeApplies =
    input.isDistanceSale && input.declarationDate >= HANDLING_FEE_FROM;

  const temporaryDutyEur = temporaryDutyApplies
    ? TEMPORARY_DUTY_EUR_PER_ITEM * itemCount
    : 0;
  const unionHandlingFeeEur = handlingFeeApplies
    ? HANDLING_FEE_EUR_PER_ITEM * itemCount
    : 0;

  return {
    itemCount,
    temporaryDutyEur,
    unionHandlingFeeEur,
    totalEur: temporaryDutyEur + unionHandlingFeeEur,
    pidErrors,
  };
}
