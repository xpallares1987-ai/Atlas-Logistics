/**
 * @file entities.ts
 * @description Core Drizzle SQLite WAL tables for holding companies, contacts,
 * locations, contracts, users, passkeys/TOTP authentication, audit logs, and workflows.
 * @module @atlas/backend/db/schema/core/entities
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

import { sql } from "drizzle-orm";
import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { commonAuditFields } from "../_common.js";

// ============================================================================
// 1. CORE HOLDING ENTITIES, LOCATIONS & CONTRACTS
// ============================================================================

export const companies = sqliteTable("companies", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  groupCode: text("group_code"),
  sector: text("sector"),
  headquartersCountry: text("headquarters_country"),
  taxId: text("tax_id"),
  creditLimit: real("credit_limit"),
  ...commonAuditFields,
});

export const addressTypes = sqliteTable("address_types", {
  code: text("code").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  ...commonAuditFields,
});

export const contacts = sqliteTable("contacts", {
  id: text("id").primaryKey(),
  companyId: text("company_id")
    .notNull()
    .references(() => companies.id),
  firstName: text("first_name").notNull(),
  lastName: text("last_name").notNull(),
  email: text("email").notNull(),
  phone: text("phone"),
  ...commonAuditFields,
});

export const locations = sqliteTable("locations", {
  id: text("id").primaryKey(),
  companyId: text("company_id").references(() => companies.id),
  name: text("name").notNull(),
  type: text("type").notNull(), // PORT, WAREHOUSE, AIRPORT, CUSTOMER_FACILITY
  address: text("address"),
  lat: real("lat"),
  lng: real("lng"),
  ...commonAuditFields,
});

export const contracts = sqliteTable("contracts", {
  id: text("id").primaryKey(),
  companyId: text("company_id")
    .notNull()
    .references(() => companies.id),
  title: text("title").notNull(),
  validFrom: integer("valid_from", { mode: "timestamp" }),
  validTo: integer("valid_to", { mode: "timestamp" }),
  ...commonAuditFields,
});

// ============================================================================
// 2. AUTHENTICATION, SESSIONS & SECURITY AUDIT TABLES
// ============================================================================

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  companyId: text("company_id").references(() => companies.id),
  email: text("email").notNull().unique(),
  hashedPassword: text("hashed_password"),
  role: text("role").notNull(),
  failedAttempts: integer("failed_attempts").notNull().default(0),
  lockedUntil: integer("locked_until", { mode: "timestamp" }),
  ...commonAuditFields,
});

export const sessions = sqliteTable("sessions", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  expiresAt: integer("expires_at").notNull(),
  userAgent: text("user_agent"),
  ipAddress: text("ip_address"),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(strftime('%s', 'now'))`),
  lastSeenAt: integer("last_seen_at", { mode: "timestamp" }),
});

export const userPasskeys = sqliteTable("user_passkeys", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  credentialId: text("credential_id").notNull().unique(),
  publicKey: text("public_key").notNull(),
  counter: integer("counter").notNull().default(0),
  deviceType: text("device_type").notNull().default("singleDevice"),
  backedUp: integer("backed_up", { mode: "boolean" }).notNull().default(false),
  transports: text("transports"),
  name: text("name").notNull().default("Biometric / Security Key"),
  lastUsedAt: integer("last_used_at", { mode: "timestamp" }),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .defaultNow(),
});

export const userTotpCredentials = sqliteTable("user_totp_credentials", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: "cascade" }),
  encryptedSecret: text("encrypted_secret").notNull(),
  secretIv: text("secret_iv").notNull(),
  secretAuthTag: text("secret_auth_tag").notNull(),
  backupCodes: text("backup_codes").notNull(),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .defaultNow(),
  verifiedAt: integer("verified_at", { mode: "timestamp" }),
});

export const authAuditLogs = sqliteTable("auth_audit_logs", {
  id: text("id").primaryKey(),
  userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
  email: text("email"),
  eventType: text("event_type").notNull(),
  ipHash: text("ip_hash"),
  userAgent: text("user_agent"),
  status: text("status").notNull().default("SUCCESS"),
  failureReason: text("failure_reason"),
  metadata: text("metadata"),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .defaultNow(),
});

// ============================================================================
// 3. SYSTEM SEQUENCES, AUDIT TRAIL & WORKFLOW DEFINITIONS
// ============================================================================

export const systemSequences = sqliteTable("system_sequences", {
  name: text("name").primaryKey(),
  currentValue: integer("current_value").notNull().default(0),
  prefix: text("prefix"),
});

export const auditLogs = sqliteTable("audit_logs", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  tableName: text("table_name").notNull(),
  recordId: text("record_id").notNull(),
  action: text("action").notNull(),
  userId: text("user_id"),
  oldData: text("old_data"),
  newData: text("new_data"),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .defaultNow(),
});

export const workflows = sqliteTable("workflows", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  xmlData: text("xml_data").notNull(),
  status: text("status").notNull().default("draft"),
  ...commonAuditFields,
});
