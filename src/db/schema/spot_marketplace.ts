/**
 * @file spot_marketplace.ts
 * @description Drizzle ORM SQLite schema for Autonomous Multimodal Freight Marketplace, Spot Bidding & Dynamic Surcharges Engine.
 * @module @atlas/db/schema/spot_marketplace
 * @see {@link docs/adr/0057-autonomous-multimodal-freight-marketplace-and-dynamic-spot-surcharges.md}
 */

import { sqliteTable, text, integer, index } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";

// ============================================================================
// 1. SPOT RATE REQUESTS (SPOT RFQ AGGREGATE)
// ============================================================================

export const spotRateRequests = sqliteTable(
  "spot_rate_requests",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id").notNull().default("tenant-default"),
    stationCode: text("station_code").notNull(),
    requestNumber: text("request_number").notNull().unique(),
    shipperId: text("shipper_id").notNull(),
    transportMode: text("transport_mode", {
      enum: [
        "OCEAN_FCL",
        "OCEAN_LCL",
        "AIR",
        "ROAD_FTL",
        "ROAD_LTL",
        "RAIL_INTERMODAL",
      ],
    }).notNull(),
    originUnlocode: text("origin_unlocode").notNull(),
    destinationUnlocode: text("destination_unlocode").notNull(),
    equipmentType: text("equipment_type").notNull(),
    cargoWeightKg: text("cargo_weight_kg").notNull(),
    cargoVolumeCbm: text("cargo_volume_cbm").notNull(),
    commodityDesc: text("commodity_desc"),
    hsCode: text("hs_code"),
    etdWindowStart: text("etd_window_start").notNull(),
    etdWindowEnd: text("etd_window_end").notNull(),
    biddingExpiresAt: text("bidding_expires_at").notNull(),
    targetRateAmount: text("target_rate_amount"),
    targetCurrency: text("target_currency").notNull().default("USD"),
    maxBudgetAmount: text("max_budget_amount"),
    status: text("status", {
      enum: [
        "DRAFT",
        "OPEN_FOR_BIDS",
        "EVALUATING",
        "AWARDED",
        "EXPIRED",
        "CANCELLED",
      ],
    })
      .notNull()
      .default("OPEN_FOR_BIDS"),
    awardedBidId: text("awarded_bid_id"),
    awardedAt: text("awarded_at"),
    notes: text("notes"),
    createdAt: text("created_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("idx_spot_requests_tenant_station").on(
      table.tenantId,
      table.stationCode,
    ),
    index("idx_spot_requests_status").on(table.tenantId, table.status),
    index("idx_spot_requests_lane").on(
      table.originUnlocode,
      table.destinationUnlocode,
    ),
    index("idx_spot_requests_bidding_expiry").on(table.biddingExpiresAt),
  ],
);

// ============================================================================
// 2. SPOT CARRIER BIDS (REVERSE-AUCTION SUBMISSIONS)
// ============================================================================

export const spotCarrierBids = sqliteTable(
  "spot_carrier_bids",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id").notNull().default("tenant-default"),
    requestId: text("request_id")
      .notNull()
      .references(() => spotRateRequests.id, { onDelete: "cascade" }),
    carrierId: text("carrier_id").notNull(),
    carrierName: text("carrier_name").notNull(),
    carrierScac: text("carrier_scac"),
    totalBuyAmount: text("total_buy_amount").notNull(),
    currency: text("currency").notNull().default("USD"),
    exchangeRate: text("exchange_rate").notNull().default("1.000000"),
    transitTimeHours: integer("transit_time_hours").notNull(),
    reliabilityScore: text("reliability_score").notNull().default("0.9500"),
    dynamicSurchargesJson: text("dynamic_surcharges_json", { mode: "json" }),
    validUntil: text("valid_until").notNull(),
    status: text("status", {
      enum: [
        "SUBMITTED",
        "SHORTLISTED",
        "ACCEPTED",
        "REJECTED",
        "EXPIRED",
        "WITHDRAWN",
      ],
    })
      .notNull()
      .default("SUBMITTED"),
    submittedAt: text("submitted_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    createdAt: text("created_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("idx_spot_bids_request").on(table.requestId),
    index("idx_spot_bids_carrier").on(table.tenantId, table.carrierId),
    index("idx_spot_bids_status").on(table.status),
    index("idx_spot_bids_validity").on(table.validUntil),
  ],
);

// ============================================================================
// 3. DYNAMIC FUEL INDEXES (SOVEREIGN BENCHMARK FEEDS)
// ============================================================================

export const dynamicFuelIndexes = sqliteTable(
  "dynamic_fuel_indexes",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id").notNull().default("tenant-default"),
    indexCode: text("index_code").notNull(),
    indexName: text("index_name").notNull(),
    fuelType: text("fuel_type", {
      enum: ["VLSFO", "MGO", "IFO380", "DIESEL", "LNG", "BIOFUEL"],
    }).notNull(),
    benchmarkSource: text("benchmark_source").notNull(),
    effectiveDate: text("effective_date").notNull(),
    expirationDate: text("expiration_date"),
    indexValue: text("index_value").notNull(),
    unit: text("unit").notNull().default("USD_PER_MT"),
    currency: text("currency").notNull().default("USD"),
    createdAt: text("created_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("idx_fuel_indexes_code").on(table.tenantId, table.indexCode),
    index("idx_fuel_indexes_dates").on(
      table.effectiveDate,
      table.expirationDate,
    ),
    index("idx_fuel_indexes_type").on(table.fuelType),
  ],
);

// ============================================================================
// 4. SPOT RATE SURCHARGES (ITEMIZED CHARGES & DYNAMIC RULES)
// ============================================================================

export const spotRateSurcharges = sqliteTable(
  "spot_rate_surcharges",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id").notNull().default("tenant-default"),
    parentType: text("parent_type", {
      enum: ["REQUEST", "BID", "INSTANT_QUOTE"],
    }).notNull(),
    parentId: text("parent_id").notNull(),
    chargeCode: text("charge_code").notNull(),
    calculationMethod: text("calculation_method", {
      enum: [
        "FLAT",
        "PER_CONTAINER",
        "PER_TONNE",
        "PER_CBM",
        "PERCENTAGE_FREIGHT",
        "DYNAMIC_JSON",
      ],
    }).notNull(),
    rateAmount: text("rate_amount").notNull(),
    currency: text("currency").notNull().default("USD"),
    dynamicRulesJson: text("dynamic_rules_json", { mode: "json" }),
    createdAt: text("created_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("idx_spot_surcharges_parent").on(table.parentType, table.parentId),
    index("idx_spot_surcharges_charge").on(table.chargeCode),
  ],
);
