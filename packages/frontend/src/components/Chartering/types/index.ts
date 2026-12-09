/**
 * @file index.ts
 * @description Types and tab identifiers for maritime chartering and laytime calculation.
 * @module @atlas/frontend/components/Chartering/types
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

export interface FixtureRecord {
  id: string;
  fixtureReference: string;
  charterType: "VOYAGE_CHARTER" | "TIME_CHARTER";
  contractForm: string;
  ownerName: string;
  chartererName: string;
  vesselName: string;
  imoNumber: string;
  flagState: string;
  cargoDescription: string;
  cargoQuantityMt: number;
  loadingPort: string;
  dischargingPort: string;
  laycanStart: string;
  laycanEnd: string;
  freightRateUsdPerMt: number;
  dailyHireRateUsd: number;
  demurrageRateUsdPerDay: number;
  despatchRateUsdPerDay: number;
  laytimeTerms: string;
  loadRateMtPerDay: number;
  dischargeRateMtPerDay: number;
  turnTimeHours: number;
  status: string;
}

export type CharteringTabId = "fixtures" | "sof_laytime" | "settlements";
