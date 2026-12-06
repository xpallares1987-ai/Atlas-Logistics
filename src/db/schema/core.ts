/**
 * @file core.ts
 * @description Barrel re-exporting core ERP/auth tables, the 25-code address
 * taxonomy, corporate holding governance, and canonical address tables from `core/`.
 * @module @atlas/backend/db/schema/core
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

export * from "./core/entities.js";
export * from "./core/address-taxonomy.js";
export * from "./core/enterprise-groups.js";
export * from "./core/addresses.js";
