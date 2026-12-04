/**
 * @file spot-marketplace.service.ts
 * @description Fastify service for managing the Autonomous Multimodal Freight Marketplace,
 * reverse-auction carrier bidding, instant rate calculation, and atomic booking conversion.
 * @module @atlas/services/commercial/spot-marketplace
 * @see {@link docs/adr/0057-autonomous-multimodal-freight-marketplace-and-dynamic-spot-surcharges.md}
 */

import { v4 as uuidv4 } from "uuid";
import { eq, and, sql, desc } from "drizzle-orm";
import { db } from "../../db/index.js";
import {
  spotRateRequests,
  spotCarrierBids,
  dynamicFuelIndexes,
  spotRateSurcharges,
} from "../../db/schema/spot_marketplace.js";
import { quotes } from "../../db/schema/pricing.js";
import { companies } from "../../db/schema/core.js";
import {
  calculateLayeredSurcharges,
  scoreSpotCarrierBids,
  validateProfitMargin,
  calculateInstantSpotTariff,
  type LayeredSurchargeRule,
  type CarrierBidEvaluationInput,
  type ScoredCarrierBid,
  type InstantSpotCalculationResult,
} from "../../scm/engines/spot-rate-marketplace.engine.js";
import { toCents } from "../../lib/money.js";

export interface CreateSpotRfqInput {
  tenantId?: string;
  stationCode: string;
  shipperId: string;
  transportMode:
    | "OCEAN_FCL"
    | "OCEAN_LCL"
    | "AIR"
    | "ROAD_FTL"
    | "ROAD_LTL"
    | "RAIL_INTERMODAL";
  originUnlocode: string;
  destinationUnlocode: string;
  equipmentType: string;
  cargoWeightKg: string;
  cargoVolumeCbm: string;
  commodityDesc?: string;
  hsCode?: string;
  etdWindowStart: string;
  etdWindowEnd: string;
  biddingExpiresAt: string;
  targetRateAmount?: string;
  targetCurrency?: string;
  maxBudgetAmount?: string;
}

export interface SubmitCarrierBidInput {
  requestId: string;
  carrierId: string;
  carrierName?: string;
  carrierScac?: string;
  totalBuyAmount: string;
  currency: string;
  exchangeRate?: string;
  transitTimeHours: number;
  reliabilityScore?: number;
  validUntil: string;
  dynamicSurchargesJson?: string;
}

export interface AwardSpotBidInput {
  requestId: string;
  bidId: string;
  customerSellAmount: string;
  minMarginPct?: number;
  awardedByUserId: string;
}

export interface AwardSpotBidResult {
  requestId: string;
  bidId: string;
  quoteId: string;
  quoteNumber: string;
  profitAmount: number;
  marginPercentage: number;
  status: string;
}

export class SpotMarketplaceService {
  /**
   * Create a new Spot Rate RFQ request open for carrier bidding.
   */
  async createRfq(input: CreateSpotRfqInput) {
    const id = uuidv4();
    const requestNumber = `RFQ-SPOT-${Date.now().toString(36).toUpperCase()}-${Math.floor(
      1000 + Math.random() * 9000,
    )}`;

    const [created] = await db
      .insert(spotRateRequests)
      .values({
        id,
        tenantId: input.tenantId ?? "tenant-default",
        stationCode: input.stationCode,
        requestNumber,
        shipperId: input.shipperId,
        transportMode: input.transportMode,
        originUnlocode: input.originUnlocode,
        destinationUnlocode: input.destinationUnlocode,
        equipmentType: input.equipmentType,
        cargoWeightKg: input.cargoWeightKg,
        cargoVolumeCbm: input.cargoVolumeCbm,
        commodityDesc: input.commodityDesc ?? null,
        hsCode: input.hsCode ?? null,
        etdWindowStart: input.etdWindowStart,
        etdWindowEnd: input.etdWindowEnd,
        biddingExpiresAt: input.biddingExpiresAt,
        targetRateAmount: input.targetRateAmount ?? null,
        targetCurrency: input.targetCurrency ?? "USD",
        maxBudgetAmount: input.maxBudgetAmount ?? null,
        status: "OPEN_FOR_BIDS",
      })
      .returning();

    return created;
  }

  /**
   * List all RFQs with optional status filter.
   */
  async listRfqs(options?: {
    status?:
      | "DRAFT"
      | "OPEN_FOR_BIDS"
      | "EVALUATING"
      | "AWARDED"
      | "EXPIRED"
      | "CANCELLED";
    stationCode?: string;
    tenantId?: string;
  }) {
    const query = db.select().from(spotRateRequests);
    const conditions = [];

    if (options?.tenantId) {
      conditions.push(eq(spotRateRequests.tenantId, options.tenantId));
    }
    if (options?.status) {
      conditions.push(eq(spotRateRequests.status, options.status));
    }
    if (options?.stationCode) {
      conditions.push(eq(spotRateRequests.stationCode, options.stationCode));
    }

    if (conditions.length > 0) {
      return await query
        .where(and(...conditions))
        .orderBy(desc(spotRateRequests.createdAt));
    }

    return await query.orderBy(desc(spotRateRequests.createdAt));
  }

  /**
   * Get single RFQ details along with all submitted carrier bids.
   */
  async getRfqById(id: string) {
    const [rfq] = await db
      .select()
      .from(spotRateRequests)
      .where(eq(spotRateRequests.id, id))
      .limit(1);

    if (!rfq) return null;

    const bids = await db
      .select()
      .from(spotCarrierBids)
      .where(eq(spotCarrierBids.requestId, id))
      .orderBy(spotCarrierBids.totalBuyAmount);

    return {
      ...rfq,
      bids,
    };
  }

  /**
   * Submit a carrier spot bid against an open RFQ.
   */
  async submitBid(input: SubmitCarrierBidInput) {
    // 1. Verify RFQ exists and is open
    const [rfq] = await db
      .select()
      .from(spotRateRequests)
      .where(eq(spotRateRequests.id, input.requestId))
      .limit(1);

    if (!rfq) {
      throw new Error(`Spot RFQ not found: ${input.requestId}`);
    }

    if (rfq.status !== "OPEN_FOR_BIDS") {
      throw new Error(
        `Spot RFQ is not accepting bids. Current status: ${rfq.status}`,
      );
    }

    const now = new Date().toISOString();
    if (rfq.biddingExpiresAt < now) {
      throw new Error(
        `Spot RFQ bidding window has expired at ${rfq.biddingExpiresAt}`,
      );
    }

    const id = uuidv4();
    const carrierName = input.carrierName ?? input.carrierId;
    const [createdBid] = await db
      .insert(spotCarrierBids)
      .values({
        id,
        tenantId: rfq.tenantId ?? "tenant-default",
        requestId: input.requestId,
        carrierId: input.carrierId,
        carrierName,
        carrierScac: input.carrierScac ?? null,
        totalBuyAmount: input.totalBuyAmount,
        currency: input.currency,
        exchangeRate: input.exchangeRate ?? "1.000000",
        transitTimeHours: input.transitTimeHours,
        reliabilityScore: (input.reliabilityScore ?? 0.85).toString(),
        dynamicSurchargesJson: input.dynamicSurchargesJson ?? null,
        status: "SUBMITTED",
        validUntil: input.validUntil,
      })
      .returning();

    return createdBid;
  }

  /**
   * Evaluate and rank all submitted bids for a specific RFQ using the reverse auction engine.
   */
  async evaluateBidsForRfq(requestId: string): Promise<ScoredCarrierBid[]> {
    const bids = await db
      .select()
      .from(spotCarrierBids)
      .where(eq(spotCarrierBids.requestId, requestId));

    if (!bids || bids.length === 0) return [];

    const evaluationInputs: CarrierBidEvaluationInput[] = bids.map((b) => ({
      bidId: b.id,
      carrierId: b.carrierId,
      carrierName: b.carrierId, // Or carrier directory lookup
      totalBuyAmount: parseFloat(b.totalBuyAmount),
      currency: b.currency,
      transitTimeHours: b.transitTimeHours,
      reliabilityScore: parseFloat(b.reliabilityScore ?? "0.85"),
    }));

    return scoreSpotCarrierBids(evaluationInputs);
  }

  /**
   * Award a carrier bid, enforce validity & profit margin, and atomically clone into booking + job costing.
   */
  async awardBid(input: AwardSpotBidInput): Promise<AwardSpotBidResult> {
    const buySellSell = parseFloat(input.customerSellAmount);
    const minMargin = input.minMarginPct ?? 10.0;

    // Use transaction to prevent race conditions on double-booking
    return await db.transaction(async (tx) => {
      // 1. Fetch RFQ
      const [rfq] = await tx
        .select()
        .from(spotRateRequests)
        .where(eq(spotRateRequests.id, input.requestId))
        .limit(1);

      if (!rfq) {
        throw new Error(`RFQ ${input.requestId} not found.`);
      }

      if (rfq.status === "AWARDED") {
        throw new Error(`RFQ ${input.requestId} has already been awarded.`);
      }

      // 2. Fetch Bid
      const [bid] = await tx
        .select()
        .from(spotCarrierBids)
        .where(
          and(
            eq(spotCarrierBids.id, input.bidId),
            eq(spotCarrierBids.requestId, input.requestId),
          ),
        )
        .limit(1);

      if (!bid) {
        throw new Error(
          `Bid ${input.bidId} not found for RFQ ${input.requestId}.`,
        );
      }

      // 3. Check Bid TTL
      const now = new Date().toISOString();
      if (bid.validUntil < now) {
        throw new Error(`QUOTE_EXPIRED: Bid expired on ${bid.validUntil}`);
      }

      // 4. Validate Margin
      const buyAmount = parseFloat(bid.totalBuyAmount);
      const marginValidation = validateProfitMargin({
        buyAmount,
        sellAmount: buySellSell,
        minMarginPct: minMargin,
      });

      if (!marginValidation.isValid) {
        throw new Error(
          `UNACCEPTABLE_PROFIT_MARGIN: ${marginValidation.rejectionReason} (Actual: ${marginValidation.marginPercentage}%, Required: ${minMargin}%)`,
        );
      }

      // 5. Update Bid status -> ACCEPTED, others -> REJECTED
      await tx
        .update(spotCarrierBids)
        .set({ status: "ACCEPTED" })
        .where(eq(spotCarrierBids.id, bid.id));

      await tx
        .update(spotCarrierBids)
        .set({ status: "REJECTED" })
        .where(
          and(eq(spotCarrierBids.requestId, rfq.id), sql`id != ${bid.id}`),
        );

      // 6. Update RFQ status -> AWARDED
      await tx
        .update(spotRateRequests)
        .set({
          status: "AWARDED",
          awardedBidId: bid.id,
          updatedAt: now,
        })
        .where(eq(spotRateRequests.id, rfq.id));

      // 7. Ensure shipper customer company exists or create placeholder
      const [existingCustomer] = await tx
        .select()
        .from(companies)
        .where(eq(companies.id, rfq.shipperId))
        .limit(1);

      if (!existingCustomer) {
        await tx.insert(companies).values({
          id: rfq.shipperId,
          name: `Shipper ${rfq.shipperId}`,
          createdAt: new Date(),
        });
      }

      // 8. Clone into commercial quotes table
      const quoteId = uuidv4();
      const quoteNumber = `QT-SPOT-${Date.now().toString(36).toUpperCase()}`;
      const validToDate = new Date(bid.validUntil);

      await tx.insert(quotes).values({
        id: quoteId,
        quoteNumber,
        customerId: rfq.shipperId,
        equipment: rfq.equipmentType,
        buyRateTotalCents: toCents(buyAmount),
        // sellMargin is an amount (sell - buy), like every other quote; the
        // margin percentage stays on the spot award itself.
        sellMarginCents: toCents(buySellSell) - toCents(buyAmount),
        sellRateTotalCents: toCents(buySellSell),
        status: "ACCEPTED",
        validTo: isNaN(validToDate.getTime())
          ? new Date(Date.now() + 7 * 86400000)
          : validToDate,
        createdAt: new Date(),
      });

      return {
        requestId: rfq.id,
        bidId: bid.id,
        quoteId,
        quoteNumber,
        profitAmount: marginValidation.profitAmount,
        marginPercentage: marginValidation.marginPercentage,
        status: "AWARDED",
      };
    });
  }

  /**
   * Ingest or update benchmark fuel indexes (e.g. VLSFO, MGO).
   */
  async upsertFuelIndex(input: {
    indexCode: string;
    indexName: string;
    fuelType: "VLSFO" | "MGO" | "IFO380" | "DIESEL" | "LNG" | "BIOFUEL";
    effectiveDate: string;
    indexValue: string;
    currency?: string;
    benchmarkSource?: string;
  }) {
    const existing = await db
      .select()
      .from(dynamicFuelIndexes)
      .where(
        and(
          eq(dynamicFuelIndexes.indexCode, input.indexCode),
          eq(dynamicFuelIndexes.effectiveDate, input.effectiveDate),
        ),
      )
      .limit(1);

    if (existing.length > 0) {
      const [updated] = await db
        .update(dynamicFuelIndexes)
        .set({
          indexValue: input.indexValue,
          currency: input.currency ?? "USD",
          benchmarkSource: input.benchmarkSource ?? "Platts S&P Global",
        })
        .where(eq(dynamicFuelIndexes.id, existing[0].id))
        .returning();
      return updated;
    }

    const id = uuidv4();
    const [created] = await db
      .insert(dynamicFuelIndexes)
      .values({
        id,
        tenantId: "tenant-default",
        indexCode: input.indexCode,
        indexName: input.indexName,
        fuelType: input.fuelType,
        benchmarkSource: input.benchmarkSource ?? "Platts S&P Global",
        effectiveDate: input.effectiveDate,
        indexValue: input.indexValue,
        unit: "USD_PER_MT",
        currency: input.currency ?? "USD",
      })
      .returning();

    return created;
  }

  /**
   * Retrieve active fuel benchmark indexes.
   */
  async listFuelIndexes() {
    return await db
      .select()
      .from(dynamicFuelIndexes)
      .orderBy(desc(dynamicFuelIndexes.effectiveDate));
  }

  /**
   * Calculate instant spot quotation with dynamic layered surcharges and target margin.
   */
  calculateInstant(input: {
    baseFreightRate: number;
    equipmentUnits: number;
    cargoWeightKg: number;
    cargoVolumeCbm: number;
    currency: string;
    targetMarginPct: number;
    surcharges?: LayeredSurchargeRule[];
  }): InstantSpotCalculationResult {
    return calculateInstantSpotTariff({
      baseFreightRate: input.baseFreightRate,
      equipmentUnits: input.equipmentUnits,
      cargoWeightKg: input.cargoWeightKg,
      cargoVolumeCbm: input.cargoVolumeCbm,
      currency: input.currency,
      targetMarginPct: input.targetMarginPct,
      surcharges: input.surcharges ?? [],
    });
  }
}

export const spotMarketplaceService = new SpotMarketplaceService();
