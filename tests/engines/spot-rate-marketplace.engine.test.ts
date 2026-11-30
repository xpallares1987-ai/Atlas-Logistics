import { describe, it, expect } from "vitest";
import {
  calculateLayeredSurcharges,
  scoreSpotCarrierBids,
  validateProfitMargin,
  calculateInstantSpotTariff,
  type SpotBaseFreightInput,
  type LayeredSurchargeRule,
  type CarrierBidEvaluationInput,
  type InstantSpotCalculationInput,
} from "../../src/scm/engines/spot-rate-marketplace.engine.js";

describe("Autonomous Spot Rate Marketplace Engine (T-85 / ADR 0057)", () => {
  describe("calculateLayeredSurcharges", () => {
    it("should calculate fixed, percentage-of-base, and dynamic fuel index-linked surcharges accurately", () => {
      const baseInput: SpotBaseFreightInput = {
        baseFreightRate: 2000.0,
        cargoWeightKg: 15000,
        cargoVolumeCbm: 30,
        equipmentUnits: 2,
        currency: "USD",
      };

      const rules: LayeredSurchargeRule[] = [
        {
          chargeCode: "SEC",
          chargeName: "Carrier Security Charge",
          calculationMethod: "PER_CONTAINER",
          rateAmount: 50.0,
          currency: "USD",
        },
        {
          chargeCode: "THC_ORIGIN",
          chargeName: "Terminal Handling Charge Origin",
          calculationMethod: "FLAT",
          rateAmount: 180.0,
          currency: "USD",
        },
        {
          chargeCode: "PSS",
          chargeName: "Peak Season Surcharge",
          calculationMethod: "PERCENTAGE_OF_BASE",
          rateAmount: 10.0, // 10%
          currency: "USD",
        },
        {
          chargeCode: "BAF",
          chargeName: "Bunker Adjustment Factor",
          calculationMethod: "INDEX_LINKED",
          rateAmount: 0.0,
          currency: "USD",
          dynamicRulesJson: JSON.stringify({
            indexCode: "VLSFO_ROT",
            benchmarkBaseline: 600.0,
            currentValue: 660.0, // +10% fuel increase
            sensitivityFactor: 0.5, // 5% BAF increase on base freight
          }),
        },
      ];

      const result = calculateLayeredSurcharges(baseInput, rules);

      // Base: 2000 * 2 containers = 4000
      expect(result.totalBaseFreight).toBe(4000.0);
      // SEC: 50 * 2 = 100
      // THC: 180 (flat)
      // PSS: 10% of 4000 = 400
      // BAF: ((660 - 600) / 600) * 0.5 = 0.10 * 0.5 = 0.05 (5% of 4000) = 200
      // Total surcharges: 100 + 180 + 400 + 200 = 880
      expect(result.totalSurcharges).toBe(880.0);
      expect(result.totalAllInRate).toBe(4880.0);
      expect(result.breakdown).toHaveLength(4);
    });
  });

  describe("scoreSpotCarrierBids", () => {
    it("should score bids using weighted reverse-auction formula with price, transit, and reliability", () => {
      const bids: CarrierBidEvaluationInput[] = [
        {
          bidId: "bid-1",
          carrierId: "carrier-maersk",
          carrierName: "Maersk Line",
          totalBuyAmount: 3000.0,
          currency: "USD",
          transitTimeHours: 360, // 15 days
          reliabilityScore: 0.95,
        },
        {
          bidId: "bid-2",
          carrierId: "carrier-msc",
          carrierName: "MSC",
          totalBuyAmount: 2500.0, // Cheapest
          currency: "USD",
          transitTimeHours: 480, // 20 days
          reliabilityScore: 0.82,
        },
        {
          bidId: "bid-3",
          carrierId: "carrier-cma",
          carrierName: "CMA CGM",
          totalBuyAmount: 2700.0,
          currency: "USD",
          transitTimeHours: 300, // Fastest
          reliabilityScore: 0.88,
        },
      ];

      // Custom weights: 50% price, 30% transit, 20% reliability
      const ranked = scoreSpotCarrierBids(bids, {
        priceWeight: 0.5,
        transitWeight: 0.3,
        reliabilityWeight: 0.2,
      });

      expect(ranked).toHaveLength(3);
      expect(ranked[0].rank).toBe(1);
      // Verify totalScore is bounded between 0 and 1
      for (const item of ranked) {
        expect(item.compositeScore).toBeGreaterThanOrEqual(0);
        expect(item.compositeScore).toBeLessThanOrEqual(1);
      }
    });

    it("should handle edge case with single bid", () => {
      const bids: CarrierBidEvaluationInput[] = [
        {
          bidId: "bid-solo",
          carrierId: "carrier-one",
          carrierName: "Ocean Network Express",
          totalBuyAmount: 2200.0,
          currency: "USD",
          transitTimeHours: 360,
          reliabilityScore: 0.9,
        },
      ];

      const ranked = scoreSpotCarrierBids(bids);
      expect(ranked).toHaveLength(1);
      expect(ranked[0].rank).toBe(1);
      expect(ranked[0].compositeScore).toBeGreaterThan(0);
    });
  });

  describe("validateProfitMargin", () => {
    it("should approve quotes meeting or exceeding minimum profit margin", () => {
      const validation = validateProfitMargin({
        buyAmount: 2000.0,
        sellAmount: 2500.0,
        minMarginPct: 15.0, // Requires at least 15% margin ((2500-2000)/2500 = 20%)
      });

      expect(validation.isValid).toBe(true);
      expect(validation.profitAmount).toBe(500.0);
      expect(validation.marginPercentage).toBe(20.0);
      expect(validation.rejectionReason).toBeNull();
    });

    it("should reject quotes when sell price falls below minimum target margin", () => {
      const validation = validateProfitMargin({
        buyAmount: 2400.0,
        sellAmount: 2500.0,
        minMarginPct: 10.0, // (2500-2400)/2500 = 4% < 10%
      });

      expect(validation.isValid).toBe(false);
      expect(validation.profitAmount).toBe(100.0);
      expect(validation.marginPercentage).toBe(4.0);
      expect(validation.rejectionReason).toBe("SUB_TARGET_PROFIT_MARGIN");
    });

    it("should reject negative margin quotes where buy rate exceeds sell rate", () => {
      const validation = validateProfitMargin({
        buyAmount: 3000.0,
        sellAmount: 2500.0,
        minMarginPct: 5.0,
      });

      expect(validation.isValid).toBe(false);
      expect(validation.profitAmount).toBe(-500.0);
      expect(validation.marginPercentage).toBe(-20.0);
      expect(validation.rejectionReason).toBe("NEGATIVE_PROFIT_MARGIN");
    });
  });

  describe("calculateInstantSpotTariff", () => {
    it("should compute full instant quote with target sell price based on desired margin", () => {
      const input: InstantSpotCalculationInput = {
        baseFreightRate: 1500.0,
        equipmentUnits: 1,
        cargoWeightKg: 10000,
        cargoVolumeCbm: 20,
        currency: "USD",
        targetMarginPct: 18.0,
        surcharges: [
          {
            chargeCode: "THC",
            chargeName: "Terminal Handling Charge",
            calculationMethod: "FLAT",
            rateAmount: 150.0,
            currency: "USD",
          },
        ],
      };

      const result = calculateInstantSpotTariff(input);
      // Buy cost: 1500 base + 150 THC = 1650
      expect(result.totalBuyRate).toBe(1650.0);
      // Sell price to yield 18% margin: 1650 / (1 - 0.18) = 1650 / 0.82 = 2012.20
      expect(result.recommendedSellRate).toBe(2012.2);
      expect(result.expectedProfit).toBe(362.2);
      expect(result.actualMarginPct).toBe(18.0);
    });
  });
});
