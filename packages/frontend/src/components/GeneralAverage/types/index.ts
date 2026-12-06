/**
 * @file index.ts
 * @description Shared General Average case record and tab types.
 * @module @atlas/frontend/components/GeneralAverage/types
 * @see {@link docs/adr/0020-frontend-modular-decomposition.md}
 */

export interface GaCaseRecord {
  id: string;
  caseReference: string;
  vesselName: string;
  imoNumber: string;
  flagState: string;
  shipownerName: string;
  masterName: string;
  casualtyType: string;
  casualtyDate: string;
  casualtyLocation: string;
  voyageOrigin: string;
  voyageDestination: string;
  portOfRefuge: string;
  governingRules: string;
  salvageContractType: string;
  salvorName: string;
  averageAdjusterFirm: string;
  leadAdjusterName: string;
  estimatedLossUsd: number;
  estimatedContributionPercentage: number;
  declarationNarrative: string;
  status: string;
}

export type GeneralAverageTabId = "cases" | "adjuster_simulator" | "securities";
