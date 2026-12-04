import {
  sqliteTable,
  text,
  integer,
  real,
  index,
} from "drizzle-orm/sqlite-core";
import { commonAuditFields } from "./_common.js";
import { users, locations, companies } from "./core.js";
import { shipments } from "./operations.js";

export const tasks = sqliteTable("tasks", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  description: text("description"),
  assignedTo: text("assigned_to").references(() => users.id),
  status: text("status").notNull(), // TODO, IN_PROGRESS, DONE
  dueDate: integer("due_date", { mode: "timestamp" }),
  shipmentId: text("shipment_id").references(() => shipments.id),
  ...commonAuditFields,
});

export const notifications = sqliteTable("notifications", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id),
  title: text("title").notNull(),
  message: text("message").notNull(),
  read: integer("read", { mode: "boolean" }).notNull().default(false),
  ...commonAuditFields,
});

export const warehouseInventory = sqliteTable(
  "warehouse_inventory",
  {
    id: text("id").primaryKey(),
    // Company that owns the stock (tenant key, ADR 0076). Stock the operator
    // holds for itself belongs to the operator company.
    companyId: text("company_id")
      .notNull()
      .references(() => companies.id),
    locationId: text("location_id")
      .notNull()
      .references(() => locations.id),
    ownership: text("ownership").notNull().default("INTERNAL"), // INTERNAL, EXTERNAL
    customer: text("customer"),
    buyer: text("buyer"),
    productCode: text("product_code"),
    itemDescription: text("item_description").notNull(),
    quantity: integer("quantity").notNull(),
    weight: real("weight"),
    volume: real("volume"),
    zone: text("zone").notNull().default("DRY"), // DRY, COLD, HAZMAT, CROSS_DOCK
    status: text("status").notNull().default("IN_STOCK"), // IN_STOCK, RESERVED, DISPATCHED
    ...commonAuditFields,
  },
  (table) => ({
    companyIdx: index("idx_warehouse_inventory_company").on(table.companyId),
  }),
);

export const equipments = sqliteTable("equipments", {
  id: text("id").primaryKey(),
  equipmentNumber: text("equipment_number").notNull(), // e.g., Container number
  type: text("type").notNull(),
  status: text("status").notNull(), // AVAILABLE, IN_USE, MAINTENANCE
  currentLocationId: text("current_location_id").references(() => locations.id),
  ...commonAuditFields,
});

export const bpmnDiagrams = sqliteTable("bpmn_diagrams", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  ...commonAuditFields,
});

export const bpmnVersions = sqliteTable("bpmn_versions", {
  id: text("id").primaryKey(),
  diagramId: text("diagram_id")
    .notNull()
    .references(() => bpmnDiagrams.id),
  versionNumber: integer("version_number").notNull(),
  xmlContent: text("xml_content").notNull(),
  authorId: text("author_id").references(() => users.id),
  ...commonAuditFields,
});

export const pendingAiReviews = sqliteTable("pending_ai_reviews", {
  id: text("id").primaryKey(),
  shipmentId: text("shipment_id").references(() => shipments.id),
  documentUrl: text("document_url"),
  status: text("status").notNull(),
  result: text("result"),
  ...commonAuditFields,
});

export const documents = sqliteTable(
  "documents",
  {
    id: text("id").primaryKey(),
    shipmentId: text("shipment_id").references(() => shipments.id),
    name: text("name").notNull(),
    type: text("type").notNull(), // e.g., 'HBL', 'DUA', 'ECMR', 'AWB', 'CIM', 'GDP_CERT'
    documentReference: text("document_reference"), // e.g., 'HBL-2026-001'
    sha256Hash: text("sha256_hash"), // cryptographic integrity proof
    status: text("status").notNull().default("EMITTED"), // 'DRAFT' | 'EMITTED' | 'SIGNED' | 'REVOKED'
    signedBy: text("signed_by"),
    signerTitle: text("signer_title"),
    signerCertificate: text("signer_certificate"),
    signedAt: integer("signed_at", { mode: "timestamp" }),
    payloadData: text("payload_data", { mode: "json" }),
    fileSize: integer("file_size"),
    url: text("url").notNull(), // storage path or virtual endpoint
    uploadedBy: text("uploaded_by").references(() => users.id),
    ...commonAuditFields,
  },
  (table) => ({
    sha256Idx: index("documents_sha256_idx").on(table.sha256Hash),
    refIdx: index("documents_ref_idx").on(table.documentReference),
  }),
);
