import {
  sqliteTable,
  text,
  integer,
  real,
  index,
} from "drizzle-orm/sqlite-core";
import { commonAuditFields } from "./_common.js";
import { lanes, quotes } from "./pricing.js";
import { locations, companies, users, addresses } from "./core.js";

export const routeSegments = sqliteTable("route_segments", {
  id: text("id").primaryKey(),
  shipmentId: text("shipment_id")
    .notNull()
    .references(() => shipments.id),
  sequenceOrder: integer("sequence_order").notNull(),
  transportMode: text("transport_mode").notNull(),
  originLocationId: text("origin_location_id").references(() => locations.id),
  destinationLocationId: text("destination_location_id").references(
    () => locations.id,
  ),
  departureTime: integer("departure_time", { mode: "timestamp" }),
  arrivalTime: integer("arrival_time", { mode: "timestamp" }),
  status: text("status").notNull(),
  ...commonAuditFields,
});

export const warehouseTraffic = sqliteTable("warehouse_traffic", {
  id: text("id").primaryKey(),
  shipmentId: text("shipment_id").references(() => shipments.id),
  driverName: text("driver_name"),
  deviceNumber: text("device_number").notNull(), // Matricula / Vagon
  deviceType: text("device_type").notNull(), // TRUCK, WAGON, CONTAINER_20, CONTAINER_40
  status: text("status").notNull(), // WAITING, DOCK_ASSIGNED, LOADING, UNLOADING, DISPATCHED
  eta: text("eta"), // string or timestamp
  assignedDock: text("assigned_dock"),
  cargoDescription: text("cargo_description"),
  totalWeightExpected: real("total_weight_expected"),
  expectedQuantity: integer("expected_quantity"),
  type: text("type").notNull(), // INBOUND, OUTBOUND
  ...commonAuditFields,
});

export const schedules = sqliteTable("schedules", {
  id: text("id").primaryKey(),
  laneId: text("lane_id")
    .notNull()
    .references(() => lanes.id),
  carrierId: text("carrier_id")
    .notNull()
    .references(() => addresses.id),
  vesselName: text("vessel_name"),
  voyageNumber: text("voyage_number"),
  departureDate: integer("departure_date", { mode: "timestamp" }).notNull(),
  arrivalDate: integer("arrival_date", { mode: "timestamp" }).notNull(),
  ...commonAuditFields,
});

export const shipments = sqliteTable(
  "shipments",
  {
    id: text("id").primaryKey(),
    status: text("status").notNull(),
    incoterm: text("incoterm"), // FOB, CIF, EXW
    serviceType: text("service_type"), // FCL, LCL, AIR, ROAD
    laneId: text("lane_id").references(() => lanes.id),
    scheduleId: text("schedule_id").references(() => schedules.id),
    vesselName: text("vessel_name"),
    voyageNumber: text("voyage_number"),
    carbonFootprint: real("carbon_footprint"),
    trackingNumber: text("tracking_number"),
    origin: text("origin"),
    destination: text("destination"),
    distanceKm: real("distance_km"),
    weight: real("weight"),
    co2eTonnes: real("co2e_tonnes"),
    portOfEntryId: text("port_of_entry_id").references(() => locations.id),
    clearanceStatus: text("clearance_status"),
    currentLat: real("currentLat"),
    currentLng: real("currentLng"),
    companyId: text("company_id")
      .notNull()
      .references(() => companies.id),
    createdBy: text("created_by").references(() => users.id),
    updatedBy: text("updated_by").references(() => users.id),
    ...commonAuditFields,
  },
  (table) => ({
    statusCreatedAtIdx: index("idx_shipments_status_created_at").on(
      table.status,
      table.createdAt,
    ),
  }),
);

export const shipmentContainers = sqliteTable("shipment_containers", {
  id: text("id").primaryKey(),
  shipmentId: text("shipment_id")
    .notNull()
    .references(() => shipments.id),
  containerNumber: text("container_number").notNull(),
  containerType: text("container_type").notNull(),
  sealNumber: text("seal_number"),
  weight: real("weight"),
  ...commonAuditFields,
});

export const cargoItems = sqliteTable("cargo_items", {
  id: text("id").primaryKey(),
  shipmentId: text("shipment_id")
    .notNull()
    .references(() => shipments.id),
  containerId: text("container_id").references(() => shipmentContainers.id),
  label: text("label").notNull(),
  color: text("color").notNull(),
  width: real("width").notNull(),
  height: real("height").notNull(),
  depth: real("depth").notNull(),
  weight: real("weight").notNull(),
  x: real("x"),
  y: real("y"),
  z: real("z"),
  ...commonAuditFields,
});

export const hsCodes = sqliteTable("hs_codes", {
  id: text("id").primaryKey(),
  code: text("code").notNull().unique(),
  description: text("description").notNull(),
  chapter: text("chapter"),
  adValoremDuty: real("ad_valorem_duty").default(0),
  specificDutyPerKg: real("specific_duty_per_kg").default(0),
  vatRate: real("vat_rate").default(0.21),
  isDualUse: integer("is_dual_use").default(0),
  ...commonAuditFields,
});

export const tradeSanctions = sqliteTable("trade_sanctions", {
  id: text("id").primaryKey(),
  countryCode: text("country_code").notNull(),
  countryName: text("country_name").notNull(),
  sanctionType: text("sanction_type").notNull(), // EMBARGO, RESTRICTED, DUAL_USE_ONLY
  description: text("description"),
  ...commonAuditFields,
});

export const customsDeclarations = sqliteTable(
  "customs_declarations",
  {
    id: text("id").primaryKey(),
    shipmentId: text("shipment_id")
      .notNull()
      .references(() => shipments.id),
    brokerId: text("broker_id").references(() => addresses.id),
    hsCodeId: text("hs_code_id").references(() => hsCodes.id),
    blNumber: text("bl_number"),
    duaNumber: text("dua_number"),
    type: text("type").default("Import"),
    customsValue: real("customs_value"),
    dutiesAmount: real("duties_amount"),
    taxesAmount: real("taxes_amount"),
    totalPayable: real("total_payable"),
    status: text("status").notNull(), // Pending, Green Channel, Orange Channel, Red Channel, Cleared, Hold
    riskScore: integer("risk_score"),
    riskFlags: text("risk_flags"), // JSON array of deterministic rule messages
    eoriNumber: text("eori_number"),
    originCountry: text("origin_country"),
    destinationCountry: text("destination_country"),
    duaData: text("dua_data"), // JSON representation of 54 DUA boxes
    aiRiskScore: integer("ai_risk_score"), // legacy fallback
    aiRiskFlag: text("ai_risk_flag"), // legacy fallback
    ...commonAuditFields,
  },
  (table) => ({
    shipmentCreatedIdx: index("customs_decl_shipment_created_idx").on(
      table.shipmentId,
      table.createdAt,
    ),
  }),
);

export const bookings = sqliteTable(
  "bookings",
  {
    id: text("id").primaryKey(),
    referenceNumber: text("reference_number"),
    customerId: text("customer_id")
      .notNull()
      .references(() => companies.id),
    quoteId: text("quote_id").references(() => quotes.id, {
      onDelete: "restrict",
    }),
    shipmentId: text("shipment_id").references(() => shipments.id, {
      onDelete: "restrict",
    }),
    status: text("status").notNull().default("Pending"), // Pending, Confirmed, Rejected, Cancelled
    origin: text("origin"),
    destination: text("destination"),
    serviceType: text("service_type"), // FCL, LCL, AIR, ROAD
    equipment: text("equipment"),
    vessel: text("vessel"),
    voyage: text("voyage"),
    cargoDetails: text("cargo_details"), // JSON string
    estimatedDeparture: integer("estimated_departure", { mode: "timestamp" }),

    // B/L Party foreign keys to Addresses Hub
    shipperAddressId: text("shipper_address_id").references(() => addresses.id),
    consigneeAddressId: text("consignee_address_id").references(
      () => addresses.id,
    ),
    notifyAddressId: text("notify_address_id").references(() => addresses.id),
    dischargeAgentAddressId: text("discharge_agent_address_id").references(
      () => addresses.id,
    ),

    // Negotiable B/L Options
    isToOrder: integer("is_to_order", { mode: "boolean" }).default(false),
    orderOf: text("order_of"),

    // Immutable Canonical B/L Parties Snapshot (BIMCO / FIATA / DCSA)
    blPartiesSnapshot: text("bl_parties_snapshot", { mode: "json" }),

    ...commonAuditFields,
  },
  (table) => ({
    quoteIdx: index("idx_bookings_quote_id").on(table.quoteId),
    shipmentIdx: index("idx_bookings_shipment_id").on(table.shipmentId),
  }),
);

export const demurrageAlerts = sqliteTable("demurrage_alerts", {
  id: text("id").primaryKey(),
  shipmentId: text("shipment_id")
    .notNull()
    .references(() => shipments.id),
  containerNumber: text("container_number").notNull(),
  alertStatus: text("alert_status").notNull().default("active"), // active, mitigated, dismissed
  lastNotified: integer("last_notified", { mode: "timestamp" }),
  ...commonAuditFields,
});
