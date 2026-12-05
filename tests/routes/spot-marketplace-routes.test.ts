import { describe, it, expect, beforeAll, afterAll } from "vitest";
import Fastify, { FastifyInstance } from "fastify";
import spotMarketplaceRoutes from "../../src/routes/commercial/spot-marketplace.routes.js";
import { db } from "../../src/db/index.js";
import {
  spotRateRequests,
  spotCarrierBids,
} from "../../src/db/schema/spot_marketplace.js";
import { eq } from "drizzle-orm";

// Dates are relative to "now": the service rejects bids once biddingExpiresAt or
// validUntil is in the past, so hardcoded timestamps turn into time bombs.
const DAY_MS = 24 * 60 * 60 * 1000;
const daysFromNow = (days: number): string =>
  new Date(Date.now() + days * DAY_MS).toISOString();

describe("Commercial Spot Marketplace REST API Routes (T-85 / ADR 0057)", () => {
  let app: FastifyInstance;
  let testRfqId: string;
  let testBidId: string;

  beforeAll(async () => {
    app = Fastify();
    await app.register(spotMarketplaceRoutes, {
      prefix: "/api/spot-marketplace",
    });
    await app.ready();
  });

  afterAll(async () => {
    // Cleanup created test records
    if (testRfqId) {
      await db
        .delete(spotCarrierBids)
        .where(eq(spotCarrierBids.requestId, testRfqId));
      await db
        .delete(spotRateRequests)
        .where(eq(spotRateRequests.id, testRfqId));
    }
    await app.close();
  });

  it("POST /api/spot-marketplace/calculate-instant should calculate instant rate with layered surcharges", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/spot-marketplace/calculate-instant",
      payload: {
        baseFreightRate: 1800.0,
        equipmentUnits: 2,
        cargoWeightKg: 18000,
        cargoVolumeCbm: 40,
        currency: "USD",
        targetMarginPct: 20.0,
        surcharges: [
          {
            chargeCode: "SEC",
            chargeName: "Security Fee",
            calculationMethod: "PER_CONTAINER",
            rateAmount: 60.0,
            currency: "USD",
          },
          {
            chargeCode: "THC",
            chargeName: "Terminal Handling",
            calculationMethod: "FLAT",
            rateAmount: 220.0,
            currency: "USD",
          },
        ],
      },
    });

    if (res.statusCode !== 200) {
      console.error("AWARD BID FAILED:", res.json());
    }
    expect(res.statusCode).toBe(200);
    const body = res.json();
    // Base: 1800 * 2 = 3600
    // Surcharges: 60*2 + 220 = 340
    // Buy rate: 3940
    expect(body.totalBuyRate).toBe(3940.0);
    expect(body.recommendedSellRate).toBe(4925.0); // 3940 / (1 - 0.20)
    expect(body.actualMarginPct).toBe(20.0);
    expect(body.surchargeBreakdown).toHaveLength(2);
  });

  it("POST /api/spot-marketplace/rfq should publish a new spot RFQ", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/spot-marketplace/rfq",
      payload: {
        stationCode: "VLC-HQ",
        shipperId: "shipper-citrus-corp",
        transportMode: "OCEAN_FCL",
        originUnlocode: "ESVLC",
        destinationUnlocode: "USNYC",
        equipmentType: "40HC",
        cargoWeightKg: "22000",
        cargoVolumeCbm: "65",
        commodityDesc: "Valencia Oranges in Reefer",
        etdWindowStart: daysFromNow(10),
        etdWindowEnd: daysFromNow(15),
        biddingExpiresAt: daysFromNow(2),
        targetRateAmount: "2800.00",
        targetCurrency: "USD",
      },
    });

    if (res.statusCode !== 201) {
      console.error("SUBMIT BID FAILED:", res.json());
    }
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.id).toBeDefined();
    expect(body.requestNumber).toMatch(/^RFQ-SPOT-/);
    expect(body.status).toBe("OPEN_FOR_BIDS");
    testRfqId = body.id;
  });

  it("GET /api/spot-marketplace/rfq should list spot RFQs", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/spot-marketplace/rfq",
      query: { stationCode: "VLC-HQ" },
    });

    if (res.statusCode !== 200) {
      console.error("AWARD BID FAILED:", res.json());
    }
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(body.some((r: any) => r.id === testRfqId)).toBe(true);
  });

  it("POST /api/spot-marketplace/rfq/:id/bid should submit carrier bid", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/api/spot-marketplace/rfq/${testRfqId}/bid`,
      payload: {
        carrierId: "carrier-hapag-lloyd",
        totalBuyAmount: "2600.0000",
        currency: "USD",
        transitTimeHours: 288,
        reliabilityScore: 0.94,
        validUntil: daysFromNow(7),
      },
    });

    if (res.statusCode !== 201) {
      console.error("SUBMIT BID FAILED:", res.json());
    }
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.id).toBeDefined();
    expect(body.requestId).toBe(testRfqId);
    expect(body.status).toBe("SUBMITTED");
    testBidId = body.id;
  });

  it("GET /api/spot-marketplace/rfq/:id/evaluate should rank submitted carrier bids", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/spot-marketplace/rfq/${testRfqId}/evaluate`,
    });

    if (res.statusCode !== 200) {
      console.error("AWARD BID FAILED:", res.json());
    }
    expect(res.statusCode).toBe(200);
    const ranked = res.json();
    expect(Array.isArray(ranked)).toBe(true);
    expect(ranked.length).toBeGreaterThanOrEqual(1);
    expect(ranked[0].bidId).toBe(testBidId);
    expect(ranked[0].rank).toBe(1);
    expect(ranked[0].compositeScore).toBeGreaterThan(0);
  });

  it("POST /api/spot-marketplace/rfq/:id/award should reject when sell price violates minimum margin", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/api/spot-marketplace/rfq/${testRfqId}/award`,
      payload: {
        bidId: testBidId,
        customerSellAmount: "2700.0000", // Buy is 2600 -> Profit = 100 / 2700 = 3.7% < 10%
        minMarginPct: 10.0,
      },
    });

    expect(res.statusCode).toBe(409);
    const body = res.json();
    expect(body.message).toContain("UNACCEPTABLE_PROFIT_MARGIN");
  });

  it("POST /api/spot-marketplace/rfq/:id/award should accept valid margin and create booking & job costing", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/api/spot-marketplace/rfq/${testRfqId}/award`,
      payload: {
        bidId: testBidId,
        customerSellAmount: "3200.0000", // Buy is 2600 -> Profit = 600 / 3200 = 18.75% >= 10%
        minMarginPct: 10.0,
      },
    });

    if (res.statusCode !== 200) {
      console.error("AWARD BID FAILED:", res.json());
    }
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.status).toBe("AWARDED");
    expect(body.quoteId).toBeDefined();
    expect(body.quoteNumber).toMatch(/^QT-SPOT-/);
    expect(body.profitAmount).toBe(600.0);
    expect(body.marginPercentage).toBe(18.75);
  });
});
