/**
 * @file cbam-definitive-settlement.engine.ts
 * @description Pure domain engine for ADR 0090 EU CBAM Definitive Quarterly
 * Reconciliation (EU Reg. 2023/956 Annex I & II), 50 t/year De Minimis Guard,
 * Deterministic FIFO Certificate Lot Allocation, and Shortfall NCA Quote.
 *
 * Strictly framework-independent: zero Drizzle, libSQL, or Fastify imports.
 * @module @atlas/scm/engines/cbam-definitive-settlement
 * @see {@link docs/adr/0090-cbam-definitive-quarterly-reconciliation-fifo-surrender.md}
 */

import {
  calculateCbamCertificatesAndLiability,
  resolveCbamAnnexISector,
  type CbamSector,
} from "./customs-cbam-release.engine.js";

// ==== 1. DOMAIN TYPES ====

export interface CbamSettlementLineInput {
  id: string;
  duaBox33HsCode: string;
  netWeightTonnes: number;
  directEmissionsTco2e: number;
  indirectEmissionsTco2e: number;
  precursorEmissionsTco2e: number;
  useDefaultFactors: boolean;
  foreignCarbonPricePerTco2e: number;
  euEtsBenchmark?: number;
}

export interface CbamInventoryLotInput {
  id: string;
  lotReference: string;
  purchaseDate: string;
  quantityAvailable: number;
  unitPriceEur: number;
  status: string;
}

export interface EvaluateCbamSettlementInput {
  declarationId: string;
  declarationNumber: string;
  reportingPeriod: string;
  declarationStatus: string;
  reportingYear?: number;
  eexBenchmarkPriceEur: number;
  lines: readonly CbamSettlementLineInput[];
  inventoryLots: readonly CbamInventoryLotInput[];
}

export interface ReconciledCbamLine {
  lineId: string;
  hsCode: string;
  sector: CbamSector | "OUT_OF_SCOPE";
  unit: "TONNES" | "MWH";
  quantity: number;
  deMinimisEligible: boolean;
  certificatesExact: number;
  netLiabilityCents: number;
}

export interface FifoLotAllocationPlan {
  lotId: string;
  lotReference: string;
  purchaseDate: string;
  quantityAllocated: number;
  remainingAfterAllocation: number;
  unitPriceEur: number;
  allocatedCostCents: number;
}

export type CbamSettlementVerdict =
  | "ALREADY_SURRENDERED"
  | "DE_MINIMIS_EXEMPT"
  | "SHORTFALL_BLOCKED"
  | "READY_TO_SURRENDER";

export interface CbamSettlementAssessment {
  declarationId: string;
  declarationNumber: string;
  reportingPeriod: string;
  verdict: CbamSettlementVerdict;
  canExecuteSurrender: boolean;
  deMinimis: {
    eligible: boolean;
    exemptApplied: boolean;
    totalTonnesMass: number;
    thresholdTonnes: 50;
    disqualifyingSectors: CbamSector[];
  };
  reconciledLines: ReconciledCbamLine[];
  certificatesRequired: number; // Whole certificates (1 cert = 1 tCO2e)
  certificatesAvailableFifo: number;
  shortfallCertificates: number;
  ncaPurchaseQuoteCents: number;
  totalFifoCostCents: number;
  eexBenchmarkPriceEur: number;
  currency: "EUR";
  fifoAllocations: FifoLotAllocationPlan[];
  reason: string;
}

// ==== 2. HELPERS ====

const DE_MINIMIS_THRESHOLD_TONNES = 50;

function parseReportingYear(period: string, explicitYear?: number): number {
  if (
    typeof explicitYear === "number" &&
    Number.isFinite(explicitYear) &&
    explicitYear >= 2026
  ) {
    return Math.trunc(explicitYear);
  }
  const yearMatch = /^(\d{4})/.exec(String(period || "").trim());
  if (yearMatch) {
    return Number(yearMatch[1]);
  }
  return 2026;
}

function eurToCents(eur: number): number {
  if (!Number.isFinite(eur) || eur <= 0) return 0;
  return Math.round(eur * 100);
}

// ==== 3. DEFINITIVE RECONCILIATION & FIFO EVALUATOR ====

/**
 * Re-audits every declaration line using ADR 0086 EU Reg. 2023/956 Annex I & II
 * sector rules, enforces the 50 t/year de minimis guard, and plans strict FIFO
 * certificate lot allocation across `cbam_certificate_inventory`.
 */
export function evaluateCbamDefinitiveSettlement(
  input: EvaluateCbamSettlementInput,
): CbamSettlementAssessment {
  const reportingYear = parseReportingYear(
    input.reportingPeriod,
    input.reportingYear,
  );
  const eexPrice =
    Number.isFinite(input.eexBenchmarkPriceEur) &&
    input.eexBenchmarkPriceEur > 0
      ? input.eexBenchmarkPriceEur
      : 85.5;

  const reconciledLines: ReconciledCbamLine[] = [];
  const disqualifyingSectorsSet = new Set<CbamSector>();
  let totalTonnesMass = 0;
  let totalExactCertificates = 0;

  for (const line of input.lines) {
    const qty = Math.max(0, Number(line.netWeightTonnes) || 0);
    const rule = resolveCbamAnnexISector(line.duaBox33HsCode);

    if (!rule) {
      reconciledLines.push({
        lineId: line.id,
        hsCode: line.duaBox33HsCode,
        sector: "OUT_OF_SCOPE",
        unit: "TONNES",
        quantity: qty,
        deMinimisEligible: true,
        certificatesExact: 0,
        netLiabilityCents: 0,
      });
      continue;
    }

    if (!rule.deMinimis50tExemptEligible) {
      disqualifyingSectorsSet.add(rule.sector);
    }
    if (rule.unit === "TONNES") {
      totalTonnesMass += qty;
    }

    const directPerUnit = qty > 0 ? line.directEmissionsTco2e / qty : 0;
    const indirectPerUnit = qty > 0 ? line.indirectEmissionsTco2e / qty : 0;
    const precursorPerUnit = qty > 0 ? line.precursorEmissionsTco2e / qty : 0;
    const foreignPaidPerUnit =
      (Number(line.foreignCarbonPricePerTco2e) || 0) *
      (directPerUnit + (rule.includesIndirectEmissions ? indirectPerUnit : 0));

    const calc = calculateCbamCertificatesAndLiability({
      taricCode: line.duaBox33HsCode,
      quantity: qty,
      directEmissionFactor: directPerUnit,
      indirectEmissionFactor: indirectPerUnit,
      precursorEmissionsPerUnit: precursorPerUnit,
      useDefaultFactors: line.useDefaultFactors,
      euEtsBenchmark: line.euEtsBenchmark ?? 0,
      reportingYear,
      foreignCarbonPricePaidEurPerUnit: foreignPaidPerUnit,
      cbamCertPriceEur: eexPrice,
    });

    const certsExact = calc?.certificatesRequired ?? 0;
    const liabilityCents = calc?.netLiabilityCents ?? 0;
    totalExactCertificates += certsExact;

    reconciledLines.push({
      lineId: line.id,
      hsCode: line.duaBox33HsCode,
      sector: rule.sector,
      unit: rule.unit,
      quantity: qty,
      deMinimisEligible: rule.deMinimis50tExemptEligible,
      certificatesExact: Math.round(certsExact * 10000) / 10000,
      netLiabilityCents: liabilityCents,
    });
  }

  const disqualifyingSectors = [...disqualifyingSectorsSet].sort();
  const hasScopeLines = reconciledLines.some(
    (l) => l.sector !== "OUT_OF_SCOPE",
  );
  const deMinimisEligible =
    hasScopeLines &&
    disqualifyingSectors.length === 0 &&
    totalTonnesMass <= DE_MINIMIS_THRESHOLD_TONNES;

  // Deterministic FIFO inventory sort (oldest purchaseDate first)
  const activeLots = input.inventoryLots
    .filter(
      (l) =>
        String(l.status || "").toUpperCase() === "ACTIVE" &&
        l.quantityAvailable > 0,
    )
    .sort((a, b) => a.purchaseDate.localeCompare(b.purchaseDate));

  const certificatesAvailableFifo = activeLots.reduce(
    (sum, lot) => sum + Math.trunc(lot.quantityAvailable),
    0,
  );

  if (
    String(input.declarationStatus || "").toUpperCase() ===
    "CERTIFICATES_SURRENDERED"
  ) {
    return {
      declarationId: input.declarationId,
      declarationNumber: input.declarationNumber,
      reportingPeriod: input.reportingPeriod,
      verdict: "ALREADY_SURRENDERED",
      canExecuteSurrender: false,
      deMinimis: {
        eligible: deMinimisEligible,
        exemptApplied: false,
        totalTonnesMass: Math.round(totalTonnesMass * 1000) / 1000,
        thresholdTonnes: 50,
        disqualifyingSectors,
      },
      reconciledLines,
      certificatesRequired: 0,
      certificatesAvailableFifo,
      shortfallCertificates: 0,
      ncaPurchaseQuoteCents: 0,
      totalFifoCostCents: 0,
      eexBenchmarkPriceEur: eexPrice,
      currency: "EUR",
      fifoAllocations: [],
      reason: `Declaration "${input.declarationNumber}" already has certificates surrendered.`,
    };
  }

  if (deMinimisEligible) {
    return {
      declarationId: input.declarationId,
      declarationNumber: input.declarationNumber,
      reportingPeriod: input.reportingPeriod,
      verdict: "DE_MINIMIS_EXEMPT",
      canExecuteSurrender: true,
      deMinimis: {
        eligible: true,
        exemptApplied: true,
        totalTonnesMass: Math.round(totalTonnesMass * 1000) / 1000,
        thresholdTonnes: 50,
        disqualifyingSectors: [],
      },
      reconciledLines,
      certificatesRequired: 0,
      certificatesAvailableFifo,
      shortfallCertificates: 0,
      ncaPurchaseQuoteCents: 0,
      totalFifoCostCents: 0,
      eexBenchmarkPriceEur: eexPrice,
      currency: "EUR",
      fifoAllocations: [],
      reason: `Eligible for EU CBAM 50 t/year de minimis exemption (${totalTonnesMass.toFixed(2)} t <= 50 t, no Hydrogen/Electricity). 0 certificates required.`,
    };
  }

  const certificatesRequired = Math.max(0, Math.ceil(totalExactCertificates));
  let remainingToAllocate = certificatesRequired;
  let totalFifoCostCents = 0;
  const fifoAllocations: FifoLotAllocationPlan[] = [];

  for (const lot of activeLots) {
    if (remainingToAllocate <= 0) break;
    const avail = Math.trunc(lot.quantityAvailable);
    const take = Math.min(avail, remainingToAllocate);
    if (take <= 0) continue;

    const costCents = eurToCents(take * lot.unitPriceEur);
    totalFifoCostCents += costCents;
    remainingToAllocate -= take;

    fifoAllocations.push({
      lotId: lot.id,
      lotReference: lot.lotReference,
      purchaseDate: lot.purchaseDate,
      quantityAllocated: take,
      remainingAfterAllocation: avail - take,
      unitPriceEur: lot.unitPriceEur,
      allocatedCostCents: costCents,
    });
  }

  const shortfallCertificates = Math.max(0, remainingToAllocate);
  const ncaPurchaseQuoteCents = eurToCents(shortfallCertificates * eexPrice);

  if (shortfallCertificates > 0) {
    return {
      declarationId: input.declarationId,
      declarationNumber: input.declarationNumber,
      reportingPeriod: input.reportingPeriod,
      verdict: "SHORTFALL_BLOCKED",
      canExecuteSurrender: false,
      deMinimis: {
        eligible: false,
        exemptApplied: false,
        totalTonnesMass: Math.round(totalTonnesMass * 1000) / 1000,
        thresholdTonnes: 50,
        disqualifyingSectors,
      },
      reconciledLines,
      certificatesRequired,
      certificatesAvailableFifo,
      shortfallCertificates,
      ncaPurchaseQuoteCents,
      totalFifoCostCents,
      eexBenchmarkPriceEur: eexPrice,
      currency: "EUR",
      fifoAllocations,
      reason: `Insufficient CBAM certificate inventory: need ${certificatesRequired}, available ${certificatesAvailableFifo} (shortfall ${shortfallCertificates} certs; est. NCA purchase €${(ncaPurchaseQuoteCents / 100).toFixed(2)}).`,
    };
  }

  return {
    declarationId: input.declarationId,
    declarationNumber: input.declarationNumber,
    reportingPeriod: input.reportingPeriod,
    verdict: "READY_TO_SURRENDER",
    canExecuteSurrender: true,
    deMinimis: {
      eligible: false,
      exemptApplied: false,
      totalTonnesMass: Math.round(totalTonnesMass * 1000) / 1000,
      thresholdTonnes: 50,
      disqualifyingSectors,
    },
    reconciledLines,
    certificatesRequired,
    certificatesAvailableFifo,
    shortfallCertificates: 0,
    ncaPurchaseQuoteCents: 0,
    totalFifoCostCents,
    eexBenchmarkPriceEur: eexPrice,
    currency: "EUR",
    fifoAllocations,
    reason: `FIFO inventory covers ${certificatesRequired} CBAM certificate(s) across ${fifoAllocations.length} lot(s) (total FIFO cost €${(totalFifoCostCents / 100).toFixed(2)}).`,
  };
}
