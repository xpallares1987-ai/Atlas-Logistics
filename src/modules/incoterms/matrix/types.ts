/**
 * @file types.ts
 * @description ICC Incoterms 2020 domain types, stage allocations, validation results, and insurance contracts.
 * @module @atlas/backend/modules/incoterms/matrix/types
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

export type IncotermCode =
  | "EXW"
  | "FCA"
  | "CPT"
  | "CIP"
  | "DAP"
  | "DPU"
  | "DDP"
  | "FAS"
  | "FOB"
  | "CFR"
  | "CIF";

export type TransportCategory = "ANY_MODE" | "MARITIME_ONLY";

export type LifecycleStage =
  | "PACKAGING"
  | "LOADING_ORIGIN"
  | "PRE_CARRIAGE"
  | "EXPORT_CUSTOMS"
  | "ORIGIN_TERMINAL"
  | "MAIN_CARRIAGE"
  | "INSURANCE"
  | "DEST_TERMINAL"
  | "IMPORT_CUSTOMS"
  | "ON_CARRIAGE"
  | "UNLOADING_DEST";

export type Party = "SELLER" | "BUYER" | "OPTIONAL";

export interface StageAllocation {
  stage: LifecycleStage;
  name: string;
  costBearer: Party;
  riskBearer: Party;
  description: string;
}

export interface IncotermRuleDefinition {
  code: IncotermCode;
  name: string;
  transportCategory: TransportCategory;
  riskTransferPoint: string;
  costTransferPoint: string;
  insuranceRequirement: "NONE" | "MANDATORY_CLAUSE_A" | "MANDATORY_CLAUSE_C";
  customsExportBy: Party;
  customsImportBy: Party;
  description: string;
  stages: StageAllocation[];
}

export interface ModeValidationResult {
  isValid: boolean;
  isOptimal: boolean;
  warnings: string[];
  recommendation?: IncotermCode;
  explanation: string;
}

export interface InsuranceCalculationResult {
  incotermCode: IncotermCode;
  isMandatory: boolean;
  clauseType:
    "NONE" | "INSTITUTE_CARGO_CLAUSES_A" | "INSTITUTE_CARGO_CLAUSES_C";
  minimumInsuredValue: number; // 110% of CIF/CIP contract value
  currency: string;
  estimatedPremium: number;
  coverageDetails: string;
}
