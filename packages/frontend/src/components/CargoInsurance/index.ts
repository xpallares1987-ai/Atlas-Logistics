/**
 * @file index.ts
 * @description Canonical barrel exports for Cargo Insurance module components and types.
 * @module @atlas/frontend/components/CargoInsurance
 * @see {@link docs/adr/0020-frontend-modular-decomposition.md}
 */

export * from "./types";
export { QuoteCalculator } from "./Tab/QuoteCalculator";
export { OpenPolicies } from "./Tab/OpenPolicies";
export { CertificatesClaims } from "./Tab/CertificatesClaims";
