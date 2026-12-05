/**
 * @file types.ts
 * @description Shared TypeScript tuple types for UN/EDIFACT D.23B message directory catalogs.
 * @module @atlas/db/seeds/unece/types
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

export type EdifactTuple = readonly [
  code: string,
  nameEn: string,
  nameEs: string,
  domain: string,
  isLogisticsCore: boolean,
  senders?: readonly string[],
  receivers?: readonly string[],
  liveEngine?: boolean,
];
