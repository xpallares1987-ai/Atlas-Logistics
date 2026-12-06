/**
 * @file addresses.ts
 * @description Canonical operational `addresses` registry, `address_contacts`,
 * and `address_identifiers` Drizzle SQLite WAL table definitions.
 * @module @atlas/backend/db/schema/core/addresses
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { commonAuditFields } from "../_common.js";
import { addressTypeEnum } from "./address-taxonomy.js";
import { addressTypes, companies } from "./entities.js";

// ============================================================================
// 1. ADDRESS VERIFICATION & CONTACT ENUMS
// ============================================================================

export const addressVerificationStatusEnum = [
  "NOT_CHECKED",
  "VERIFIED",
  "MANUAL_UNVERIFIED",
  "AMBIGUOUS",
] as const;

export type AddressVerificationStatus =
  (typeof addressVerificationStatusEnum)[number];

export const addressVerificationProviderEnum = [
  "GOOGLE_MAPS",
  "NOMINATIM",
  "PHOTON",
  "MANUAL",
] as const;

export type AddressVerificationProvider =
  (typeof addressVerificationProviderEnum)[number];

export const contactRoleCategoryEnum = [
  "OPERATIONS",
  "CUSTOMS",
  "BILLING",
  "DISPATCH",
  "MANAGEMENT",
] as const;

export type ContactRoleCategory = (typeof contactRoleCategoryEnum)[number];

export const identifierSchemeEnum = [
  "SCAC",
  "IATA",
  "BIC_OWNER",
  "BROKER_LICENSE",
  "EORI",
  "AEO",
  "CUSTOMS_AUTHORIZATION",
  "LEI",
  "DUNS",
  "TAX_ID",
] as const;

export type IdentifierScheme = (typeof identifierSchemeEnum)[number];

// ============================================================================
// 2. CANONICAL ADDRESSES, CONTACTS & IDENTIFIERS TABLES
// ============================================================================

export const addresses = sqliteTable("addresses", {
  id: text("id").primaryKey(),
  companyId: text("company_id")
    .notNull()
    .references(() => companies.id), // Parent Enterprise Group (1:N with addresses)
  addressType: text("address_type", { enum: addressTypeEnum })
    .notNull()
    .references(() => addressTypes.code),
  companyName: text("company_name").notNull(),
  tradeName: text("trade_name"),
  taxId: text("tax_id"), // VAT, CIF, NIF, EORI, EIN
  street1: text("street_1").notNull(),
  street2: text("street_2"),
  zipCode: text("zip_code").notNull(),
  city: text("city").notNull(),
  federalState: text("federal_state"),
  country: text("country").notNull(),
  unLocode: text("un_locode"),
  isDefaultShipper: integer("is_default_shipper", { mode: "boolean" }).default(
    false,
  ),
  isDefaultConsignee: integer("is_default_consignee", {
    mode: "boolean",
  }).default(false),
  isDefaultNotify: integer("is_default_notify", { mode: "boolean" }).default(
    false,
  ),
  notes: text("notes"),
  lat: real("lat"),
  lon: real("lon"),
  formattedAddress: text("formatted_address"),
  verificationStatus: text("verification_status", {
    enum: addressVerificationStatusEnum,
  }).default("NOT_CHECKED"),
  verificationProvider: text("verification_provider", {
    enum: addressVerificationProviderEnum,
  }),
  ...commonAuditFields,
});

export const addressContacts = sqliteTable("address_contacts", {
  id: text("id").primaryKey(),
  addressId: text("address_id")
    .notNull()
    .references(() => addresses.id, { onDelete: "cascade" }),
  fullName: text("full_name").notNull(),
  email: text("email").notNull(),
  phone: text("phone"),
  mobile: text("mobile"),
  roleCategory: text("role_category", {
    enum: contactRoleCategoryEnum,
  }).default("OPERATIONS"),
  jobTitle: text("job_title"),
  isPrimary: integer("is_primary", { mode: "boolean" }).default(false),
  ...commonAuditFields,
});

export const addressIdentifiers = sqliteTable("address_identifiers", {
  id: text("id").primaryKey(),
  addressId: text("address_id")
    .notNull()
    .references(() => addresses.id, { onDelete: "cascade" }),
  scheme: text("scheme", { enum: identifierSchemeEnum }).notNull(),
  value: text("value").notNull(),
  transportMode: text("transport_mode", {
    enum: ["OCEAN", "AIR", "ROAD", "RAIL", "MULTIMODAL"],
  }),
  isPrimary: integer("is_primary", { mode: "boolean" }).default(true),
  issuedBy: text("issued_by"),
  validFrom: text("valid_from"),
  validTo: text("valid_to"),
  ...commonAuditFields,
});
