/**
 * @file spot-rate-marketplace.engine.ts
 * @description Pure calculation and scoring engine for Autonomous Multimodal Freight Marketplace,
 * dynamic layered surcharges (BAF, PSS, THC), reverse-auction carrier bid scoring,
 * and commercial profit margin guardrails.
 *
 * Invariants:
 * 1. P0 Pure Engine: Zero I/O, zero database queries, zero framework dependencies.
 * 2. Deterministic high-precision financial arithmetic using scaled micro-cent integers
 *    (factor 1,000,000) and 2-decimal rounded presentation to prevent IEEE-754 drift.
 * 3. Layered Surcharge Hierarchy: Base Freight -> Dynamic Fuel/BAF -> Terminal THC -> Surcharges.
 * 4. Composite Scoring: Multi-attribute reverse auction evaluating price, transit speed, and carrier reliability.
 *
 * @module @atlas/scm/engines/spot-rate-marketplace
 * @see {@link docs/adr/0057-autonomous-multimodal-freight-marketplace-and-dynamic-spot-surcharges.md}
 */

// ============================================================================
// 1. TYPES & CONTRACTS
// ============================================================================

export type SurchargeCalculationMethod =
  "FLAT" | "PER_CONTAINER" | "PER_W_M" | "PERCENTAGE_OF_BASE" | "INDEX_LINKED";

export interface LayeredSurchargeRule {
  chargeCode: string;
  chargeName: string;
  calculationMethod: SurchargeCalculationMethod;
  rateAmount: number;
  currency: string;
  dynamicRulesJson?: string | null;
}

export interface DynamicFuelIndexRule {
  indexCode: string;
  benchmarkBaseline: number;
  currentValue: number;
  sensitivityFactor: number; // e.g. 0.5 = 50% pass-through of delta ratio
}

export interface SpotBaseFreightInput {
  baseFreightRate: number; // Rate per unit (container or W/M)
  cargoWeightKg: number;
  cargoVolumeCbm: number;
  equipmentUnits: number; // Number of containers or packages
  currency: string;
}

export interface SurchargeBreakdownItem {
  chargeCode: string;
  chargeName: string;
  calculationMethod: SurchargeCalculationMethod;
  rateApplied: number;
  chargeTotal: number;
  currency: string;
}

export interface LayeredSurchargeResult {
  totalBaseFreight: number;
  totalSurcharges: number;
  totalAllInRate: number;
  currency: string;
  breakdown: SurchargeBreakdownItem[];
}

export interface CarrierBidEvaluationInput {
  bidId: string;
  carrierId: string;
  carrierName: string;
  totalBuyAmount: number;
  currency: string;
  transitTimeHours: number;
  reliabilityScore: number; // 0.00 to 1.00
}

export interface ScoringWeights {
  priceWeight?: number; // default: 0.50
  transitWeight?: number; // default: 0.30
  reliabilityWeight?: number; // default: 0.20
}

export interface ScoredCarrierBid extends CarrierBidEvaluationInput {
  rank: number;
  compositeScore: number;
  priceScore: number;
  transitScore: number;
  reliabilityScoreNormal: number;
}

export interface ProfitMarginValidationInput {
  buyAmount: number;
  sellAmount: number;
  minMarginPct: number; // e.g. 15.0 for 15%
}

export interface ProfitMarginValidationResult {
  isValid: boolean;
  profitAmount: number;
  marginPercentage: number;
  rejectionReason: "NEGATIVE_PROFIT_MARGIN" | "SUB_TARGET_PROFIT_MARGIN" | null;
}

export interface InstantSpotCalculationInput {
  baseFreightRate: number;
  equipmentUnits: number;
  cargoWeightKg: number;
  cargoVolumeCbm: number;
  currency: string;
  targetMarginPct: number; // e.g. 18.0
  surcharges: LayeredSurchargeRule[];
}

export interface InstantSpotCalculationResult {
  totalBuyRate: number;
  recommendedSellRate: number;
  expectedProfit: number;
  actualMarginPct: number;
  currency: string;
  surchargeBreakdown: SurchargeBreakdownItem[];
}

// ============================================================================
// 2. PRECISION SCALING UTILITIES
// ============================================================================

const SCALE_FACTOR = 1_000_000;

function toScaled(num: number): number {
  return Math.round(num * SCALE_FACTOR);
}

function fromScaled(num: number): number {
  return Math.round((num / SCALE_FACTOR) * 100) / 100;
}

function roundTwoDecimals(num: number): number {
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

// ============================================================================
// 3. LAYERED SURCHARGES EVALUATION
// ============================================================================

/**
 * Calculates base freight and all layered surcharges (fixed, per container, percentage, index-linked BAF).
 */
export function calculateLayeredSurcharges(
  baseInput: SpotBaseFreightInput,
  rules: LayeredSurchargeRule[],
): LayeredSurchargeResult {
  const units = Math.max(1, baseInput.equipmentUnits);
  const baseRateScaled = toScaled(baseInput.baseFreightRate);
  const totalBaseFreightScaled = baseRateScaled * units;
  const totalBaseFreight = fromScaled(totalBaseFreightScaled);

  let totalSurchargesScaled = 0;
  const breakdown: SurchargeBreakdownItem[] = [];

  for (const rule of rules) {
    let chargeTotalScaled = 0;
    let rateApplied = rule.rateAmount;

    switch (rule.calculationMethod) {
      case "FLAT": {
        chargeTotalScaled = toScaled(rule.rateAmount);
        break;
      }
      case "PER_CONTAINER": {
        chargeTotalScaled = toScaled(rule.rateAmount) * units;
        break;
      }
      case "PER_W_M": {
        const weightTons = baseInput.cargoWeightKg / 1000;
        const revenueTons = Math.max(weightTons, baseInput.cargoVolumeCbm);
        chargeTotalScaled = toScaled(rule.rateAmount * revenueTons);
        break;
      }
      case "PERCENTAGE_OF_BASE": {
        // rule.rateAmount is percentage (e.g. 10 for 10%)
        const pctDecimal = rule.rateAmount / 100;
        chargeTotalScaled = Math.round(totalBaseFreightScaled * pctDecimal);
        break;
      }
      case "INDEX_LINKED": {
        if (rule.dynamicRulesJson) {
          try {
            const indexRule: DynamicFuelIndexRule = JSON.parse(
              rule.dynamicRulesJson,
            );
            if (
              indexRule.benchmarkBaseline > 0 &&
              indexRule.currentValue !== undefined
            ) {
              const deltaRatio =
                (indexRule.currentValue - indexRule.benchmarkBaseline) /
                indexRule.benchmarkBaseline;
              const sensitivity = indexRule.sensitivityFactor ?? 1.0;
              const bafPercentage = deltaRatio * sensitivity;
              chargeTotalScaled = Math.round(
                totalBaseFreightScaled * bafPercentage,
              );
              rateApplied = roundTwoDecimals(bafPercentage * 100);
            }
          } catch {
            chargeTotalScaled = 0;
          }
        }
        break;
      }
      default: {
        chargeTotalScaled = toScaled(rule.rateAmount);
      }
    }

    totalSurchargesScaled += chargeTotalScaled;
    breakdown.push({
      chargeCode: rule.chargeCode,
      chargeName: rule.chargeName,
      calculationMethod: rule.calculationMethod,
      rateApplied: roundTwoDecimals(rateApplied),
      chargeTotal: fromScaled(chargeTotalScaled),
      currency: rule.currency || baseInput.currency,
    });
  }

  const totalSurcharges = fromScaled(totalSurchargesScaled);
  const totalAllInRate = roundTwoDecimals(totalBaseFreight + totalSurcharges);

  return {
    totalBaseFreight,
    totalSurcharges,
    totalAllInRate,
    currency: baseInput.currency,
    breakdown,
  };
}

// ============================================================================
// 4. REVERSE AUCTION BID SCORING
// ============================================================================

/**
 * Ranks carrier bids using a weighted multi-criteria reverse auction scoring model.
 * Price and Transit Time are inverted (lower is better), Reliability is direct (higher is better).
 */
export function scoreSpotCarrierBids(
  bids: CarrierBidEvaluationInput[],
  weights?: ScoringWeights,
): ScoredCarrierBid[] {
  if (!bids || bids.length === 0) return [];

  const priceWeight = weights?.priceWeight ?? 0.5;
  const transitWeight = weights?.transitWeight ?? 0.3;
  const reliabilityWeight = weights?.reliabilityWeight ?? 0.2;

  // Find min and max for normalization
  const minPrice = Math.min(...bids.map((b) => b.totalBuyAmount));
  const maxPrice = Math.max(...bids.map((b) => b.totalBuyAmount));

  const minTransit = Math.min(...bids.map((b) => b.transitTimeHours));
  const maxTransit = Math.max(...bids.map((b) => b.transitTimeHours));

  const scoredList = bids.map((bid) => {
    // Price score: if all prices identical -> 1.0, else (max - price) / (max - min)
    let priceScore = 1.0;
    if (maxPrice > minPrice) {
      priceScore = (maxPrice - bid.totalBuyAmount) / (maxPrice - minPrice);
    }

    // Transit score: if all transit identical -> 1.0, else (max - transit) / (max - min)
    let transitScore = 1.0;
    if (maxTransit > minTransit) {
      transitScore =
        (maxTransit - bid.transitTimeHours) / (maxTransit - minTransit);
    }

    // Reliability score: clamped 0..1
    const reliabilityScoreNormal = Math.max(
      0,
      Math.min(1.0, bid.reliabilityScore),
    );

    const compositeScore = roundTwoDecimals(
      priceScore * priceWeight +
        transitScore * transitWeight +
        reliabilityScoreNormal * reliabilityWeight,
    );

    return {
      ...bid,
      rank: 0,
      compositeScore,
      priceScore: roundTwoDecimals(priceScore),
      transitScore: roundTwoDecimals(transitScore),
      reliabilityScoreNormal: roundTwoDecimals(reliabilityScoreNormal),
    };
  });

  // Sort descending by compositeScore, then ascending by totalBuyAmount (tie-breaker)
  scoredList.sort((a, b) => {
    if (b.compositeScore !== a.compositeScore) {
      return b.compositeScore - a.compositeScore;
    }
    return a.totalBuyAmount - b.totalBuyAmount;
  });

  // Assign ranks
  return scoredList.map((item, index) => ({
    ...item,
    rank: index + 1,
  }));
}

// ============================================================================
// 5. PROFIT MARGIN VALIDATION
// ============================================================================

/**
 * Validates that the commercial quotation meets target profit margin guardrails.
 */
export function validateProfitMargin(
  input: ProfitMarginValidationInput,
): ProfitMarginValidationResult {
  const profitAmount = roundTwoDecimals(input.sellAmount - input.buyAmount);

  if (profitAmount < 0) {
    const marginPct =
      input.sellAmount > 0
        ? roundTwoDecimals((profitAmount / input.sellAmount) * 100)
        : -100;
    return {
      isValid: false,
      profitAmount,
      marginPercentage: marginPct,
      rejectionReason: "NEGATIVE_PROFIT_MARGIN",
    };
  }

  const marginPercentage =
    input.sellAmount > 0
      ? roundTwoDecimals((profitAmount / input.sellAmount) * 100)
      : 0;

  if (marginPercentage < input.minMarginPct) {
    return {
      isValid: false,
      profitAmount,
      marginPercentage,
      rejectionReason: "SUB_TARGET_PROFIT_MARGIN",
    };
  }

  return {
    isValid: true,
    profitAmount,
    marginPercentage,
    rejectionReason: null,
  };
}

// ============================================================================
// 6. INSTANT SPOT QUOTE CALCULATION
// ============================================================================

/**
 * Generates an instant spot tariff calculation including surcharges and recommended
 * customer sell price calculated to achieve target profit margin.
 */
export function calculateInstantSpotTariff(
  input: InstantSpotCalculationInput,
): InstantSpotCalculationResult {
  const surchargeResult = calculateLayeredSurcharges(
    {
      baseFreightRate: input.baseFreightRate,
      equipmentUnits: input.equipmentUnits,
      cargoWeightKg: input.cargoWeightKg,
      cargoVolumeCbm: input.cargoVolumeCbm,
      currency: input.currency,
    },
    input.surcharges,
  );

  const totalBuyRate = surchargeResult.totalAllInRate;

  // Margin = (Sell - Buy) / Sell => Sell * (1 - Margin) = Buy => Sell = Buy / (1 - Margin)
  const targetMarginFraction = input.targetMarginPct / 100;
  const divisor = Math.max(0.01, 1 - targetMarginFraction);

  const recommendedSellRate = roundTwoDecimals(totalBuyRate / divisor);
  const expectedProfit = roundTwoDecimals(recommendedSellRate - totalBuyRate);
  const actualMarginPct =
    recommendedSellRate > 0
      ? roundTwoDecimals((expectedProfit / recommendedSellRate) * 100)
      : 0;

  return {
    totalBuyRate,
    recommendedSellRate,
    expectedProfit,
    actualMarginPct,
    currency: input.currency,
    surchargeBreakdown: surchargeResult.breakdown,
  };
}
