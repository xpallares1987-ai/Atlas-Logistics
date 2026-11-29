/**
 * @file intermodal_barge.ts
 * @description Drizzle ORM schema for Inland Waterway Barge Corridors, River Gauge Stations,
 * ENI Barges, Barge Voyage Rotations, and Multi-Modal Intermodal Dispatch Orders.
 * @module @atlas/db/schema/intermodal_barge
 * @see {@link docs/adr/0046-intermodal-rail-and-barge-corridor-dispatch-engine.md}
 */

import { sqliteTable, text, integer, real } from "drizzle-orm/sqlite-core";
import { companies } from "./core.js";
import { railTrainConsists } from "./rail.js";

/**
 * Inland Waterway Corridors (TEN-T Inland Waterways: Rhine, Danube, Seine, Elbe)
 */
export const inlandWaterwayCorridors = sqliteTable(
  "inland_waterway_corridors",
  {
    id: text("id").primaryKey(),
    code: text("code").notNull().unique(), // e.g. RHINE_ALPINE_CORRIDOR, DANUBE_CORRIDOR
    name: text("name").notNull(),
    riverName: text("river_name").notNull(), // Rhine, Danube, Seine, Scheldt, Elbe
    originPortCode: text("origin_port_code").notNull(), // e.g. NLRTM (Rotterdam)
    destinationPortCode: text("destination_port_code").notNull(), // e.g. DEDUI (Duisburg)
    referenceGaugeStation: text("reference_gauge_station").notNull(), // Kaub, Duisburg-Ruhrort, Pfelling
    normalGaugeDraughtMeters: real("normal_gauge_draught_meters")
      .default(2.5)
      .notNull(),
    criticalLowWaterDraughtMeters: real("critical_low_water_draught_meters")
      .default(1.5)
      .notNull(),
    maxBargeLengthMeters: integer("max_barge_length_meters")
      .default(135)
      .notNull(),
    maxBargeBeamMeters: real("max_barge_beam_meters").default(11.45).notNull(),
    distanceKm: real("distance_km").notNull(),
    createdAt: text("created_at").notNull(),
  },
);

/**
 * Inland Barges & Push Convoys (8-digit ENI - European Vessel Identification Number)
 */
export const inlandBarges = sqliteTable("inland_barges", {
  id: text("id").primaryKey(),
  eniNumber: text("eni_number").notNull().unique(), // e.g. 02325411 (8 digits)
  name: text("name").notNull(),
  bargeType: text("barge_type", {
    enum: [
      "MOTOR_CARGO_VESSEL",
      "PUSH_BARGE",
      "PUSH_CONVOY_4_BARGES",
      "CONTAINER_BARGE",
    ],
  }).notNull(),
  maxTeuCapacity: integer("max_teu_capacity").notNull(), // e.g. 96, 192, 384 TEU
  deadweightTonnes: real("deadweight_tonnes").notNull(), // e.g. 2650 tonnes
  emptyDraughtMeters: real("empty_draught_meters").default(0.85).notNull(),
  maxLadenDraughtMeters: real("max_laden_draught_meters")
    .default(3.2)
    .notNull(),
  airDraughtEmptyMeters: real("air_draught_empty_meters")
    .default(6.5)
    .notNull(),
  operatingCorridorId: text("operating_corridor_id").references(
    () => inlandWaterwayCorridors.id,
  ),
  status: text("status", {
    enum: ["AVAILABLE", "COMMITTED_IN_ROTATION", "MAINTENANCE"],
  })
    .default("AVAILABLE")
    .notNull(),
  createdAt: text("created_at").notNull(),
});

/**
 * Inland Barge Voyage Rotations & Scheduled Calls
 */
export const bargeRotations = sqliteTable("barge_rotations", {
  id: text("id").primaryKey(),
  rotationNumber: text("rotation_number").notNull().unique(), // e.g. ROT-RHINE-2026-081
  bargeId: text("barge_id")
    .notNull()
    .references(() => inlandBarges.id),
  corridorId: text("corridor_id")
    .notNull()
    .references(() => inlandWaterwayCorridors.id),
  originTerminal: text("origin_terminal").notNull(), // e.g. Rotterdam ECT Delta
  destinationTerminal: text("destination_terminal").notNull(), // e.g. Duisburg Gateway Terminal
  scheduledDeparture: text("scheduled_departure").notNull(),
  scheduledArrival: text("scheduled_arrival").notNull(),
  currentWaterGaugeReadingMeters: real("current_water_gauge_reading_meters")
    .default(2.1)
    .notNull(),
  isLowWaterRestricted: integer("is_low_water_restricted", { mode: "boolean" })
    .default(false)
    .notNull(),
  allocatedTeu: integer("allocated_teu").default(0).notNull(),
  maxPermissibleTeu: integer("max_permissible_teu").notNull(),
  status: text("status", {
    enum: [
      "PLANNED",
      "LOADING",
      "EN_ROUTE",
      "DISCHARGED",
      "COMPLETED",
      "CANCELLED",
    ],
  })
    .default("PLANNED")
    .notNull(),
  createdAt: text("created_at").notNull(),
});

/**
 * Multi-Modal Intermodal Dispatch Orders (Master shipment to multi-leg routing)
 */
export const intermodalDispatchOrders = sqliteTable(
  "intermodal_dispatch_orders",
  {
    id: text("id").primaryKey(),
    dispatchOrderNumber: text("dispatch_order_number").notNull().unique(), // e.g. DISP-2026-9001
    tenantId: text("tenant_id")
      .notNull()
      .references(() => companies.id),
    shipmentId: text("shipment_id").notNull(),
    shipmentReference: text("shipment_reference").notNull(), // e.g. BK-2026-67116
    selectedCorridorType: text("selected_corridor_type", {
      enum: ["PURE_ROAD", "RAIL_INTERMODAL", "BARGE_INTERMODAL"],
    }).notNull(),
    originLocation: text("origin_location").notNull(),
    destinationLocation: text("destination_location").notNull(),
    containerNumber: text("container_number").notNull(),
    totalTeu: integer("total_teu").default(1).notNull(),
    cargoGrossWeightKg: real("cargo_gross_weight_kg").notNull(),
    preCarriageDrayageDistanceKm: real("pre_carriage_drayage_distance_km")
      .default(0)
      .notNull(),
    mainHaulDistanceKm: real("main_haul_distance_km").notNull(),
    onCarriageDrayageDistanceKm: real("on_carriage_drayage_distance_km")
      .default(0)
      .notNull(),
    totalTransitTimeHours: real("total_transit_time_hours").notNull(),
    totalFreightCostEur: real("total_freight_cost_eur").notNull(),
    totalCo2eEmissionsKg: real("total_co2e_emissions_kg").notNull(),
    co2eSavingsPercentVsRoad: real("co2e_savings_percent_vs_road")
      .default(0)
      .notNull(),
    assignedTrainConsistId: text("assigned_train_consist_id").references(
      () => railTrainConsists.id,
    ),
    assignedBargeRotationId: text("assigned_barge_rotation_id").references(
      () => bargeRotations.id,
    ),
    status: text("status", {
      enum: [
        "PLANNED",
        "CONFIRMED",
        "DISPATCHED",
        "IN_TRANSIT",
        "DELIVERED",
        "CANCELLED",
      ],
    })
      .default("CONFIRMED")
      .notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at"),
  },
);

export type InlandWaterwayCorridor =
  typeof inlandWaterwayCorridors.$inferSelect;
export type NewInlandWaterwayCorridor =
  typeof inlandWaterwayCorridors.$inferInsert;
export type InlandBarge = typeof inlandBarges.$inferSelect;
export type NewInlandBarge = typeof inlandBarges.$inferInsert;
export type BargeRotation = typeof bargeRotations.$inferSelect;
export type NewBargeRotation = typeof bargeRotations.$inferInsert;
export type IntermodalDispatchOrder =
  typeof intermodalDispatchOrders.$inferSelect;
export type NewIntermodalDispatchOrder =
  typeof intermodalDispatchOrders.$inferInsert;
