/**
 * @file incoterms-matrix.service.ts
 * @description ICC Incoterms 2020 compliance matrix, mode validation, insurance obligations, and named-place validator.
 * @module @atlas/backend/modules/incoterms/incoterms-matrix
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

import type {
  IncotermCode,
  TransportCategory,
  LifecycleStage,
  Party,
  StageAllocation,
  IncotermRuleDefinition,
  ModeValidationResult,
  InsuranceCalculationResult,
} from "./matrix/types.js";
import { ANY_MODE_INCOTERM_RULES } from "./matrix/rules-any-mode.js";
import { MARITIME_INCOTERM_RULES } from "./matrix/rules-maritime.js";

export type {
  IncotermCode,
  TransportCategory,
  LifecycleStage,
  Party,
  StageAllocation,
  IncotermRuleDefinition,
  ModeValidationResult,
  InsuranceCalculationResult,
};

export class IncotermsMatrixService {
  /**
   * Deterministic repository of all 11 ICC Incoterms® 2020 Rules
   */
  private static readonly RULES: Record<IncotermCode, IncotermRuleDefinition> =
    {
      ...ANY_MODE_INCOTERM_RULES,
      ...MARITIME_INCOTERM_RULES,
    };

  /**
   * Returns definition for a specific Incoterm
   */
  public static getRule(code: IncotermCode): IncotermRuleDefinition {
    const rule = this.RULES[code];
    if (!rule) {
      throw new Error(`Incoterm code "${code}" is invalid or unsupported.`);
    }
    return rule;
  }

  /**
   * Returns all 11 Incoterm definitions
   */
  public static getAllRules(): IncotermRuleDefinition[] {
    return Object.values(this.RULES);
  }

  /**
   * Validates transport mode compatibility and containerized cargo guardrails
   */
  public static validateModeCompatibility(params: {
    incotermCode: IncotermCode;
    transportMode: "OCEAN" | "AIR" | "ROAD" | "RAIL" | "MULTIMODAL";
    isContainerized?: boolean;
  }): ModeValidationResult {
    const { incotermCode, transportMode, isContainerized = false } = params;
    const rule = this.getRule(incotermCode);
    const warnings: string[] = [];

    // 1. Maritime-only check
    if (
      rule.transportCategory === "MARITIME_ONLY" &&
      transportMode !== "OCEAN"
    ) {
      let recommendation: IncotermCode = "FCA";
      if (incotermCode === "CFR") recommendation = "CPT";
      if (incotermCode === "CIF") recommendation = "CIP";
      if (incotermCode === "FAS") recommendation = "FCA";

      return {
        isValid: false,
        isOptimal: false,
        warnings: [
          `La regla ${incotermCode} es exclusiva de transporte marítimo o vías navegables interiores. No debe utilizarse para transporte ${transportMode}.`,
        ],
        recommendation,
        explanation: `Para transporte ${transportMode}, la Cámara de Comercio Internacional (ICC) establece el uso de la regla multimodal ${recommendation}.`,
      };
    }

    // 2. Containerized cargo guardrail on maritime terms (FOB/CFR/CIF)
    if (isContainerized && rule.transportCategory === "MARITIME_ONLY") {
      let recommendation: IncotermCode = "FCA";
      if (incotermCode === "CFR") recommendation = "CPT";
      if (incotermCode === "CIF") recommendation = "CIP";
      if (incotermCode === "FAS") recommendation = "FCA";

      warnings.push(
        `Uso subóptimo de ${incotermCode} en carga contenedorizada: El vendedor pierde el control físico de la mercancía al entregar el contenedor en la terminal portuaria, no cuando se estiba a bordo del buque.`,
      );

      return {
        isValid: true,
        isOptimal: false,
        warnings,
        recommendation,
        explanation: `La ICC recomienda expresamente utilizar ${recommendation} en lugar de ${incotermCode} para contenedores, alineando la transferencia de riesgo en la entrega a la terminal.`,
      };
    }

    return {
      isValid: true,
      isOptimal: true,
      warnings: [],
      explanation: `La regla ${incotermCode} es plenamente compatible y óptima para la operativa de transporte ${transportMode}.`,
    };
  }

  /**
   * Calculates mandatory insurance coverage under ICC Incoterms® 2020 (CIP vs CIF)
   */
  public static calculateInsuranceObligation(params: {
    incotermCode: IncotermCode;
    goodsValue: number;
    freightCost?: number;
    currency?: string;
  }): InsuranceCalculationResult {
    const {
      incotermCode,
      goodsValue,
      freightCost = 0,
      currency = "EUR",
    } = params;
    const rule = this.getRule(incotermCode);

    const baseCif = goodsValue + freightCost;
    // Incoterms 2020 mandatory minimum: 110% of CIF/CIP contract value
    const minimumInsuredValue = Number((baseCif * 1.1).toFixed(2));

    if (rule.insuranceRequirement === "MANDATORY_CLAUSE_A") {
      // CIP: Institute Cargo Clauses (A) - All Risks (~0.22% typical premium)
      const estimatedPremium = Number(
        (minimumInsuredValue * 0.0022).toFixed(2),
      );
      return {
        incotermCode,
        isMandatory: true,
        clauseType: "INSTITUTE_CARGO_CLAUSES_A",
        minimumInsuredValue,
        currency,
        estimatedPremium,
        coverageDetails:
          "Obligatorio: Cobertura máxima 'Todo Riesgo' Institute Cargo Clauses (A) o LMA/IUA equivalentes por el 110% del valor CIF/CIP de la mercancía.",
      };
    }

    if (rule.insuranceRequirement === "MANDATORY_CLAUSE_C") {
      // CIF: Institute Cargo Clauses (C) - Named Perils (~0.12% typical premium)
      const estimatedPremium = Number(
        (minimumInsuredValue * 0.0012).toFixed(2),
      );
      return {
        incotermCode,
        isMandatory: true,
        clauseType: "INSTITUTE_CARGO_CLAUSES_C",
        minimumInsuredValue,
        currency,
        estimatedPremium,
        coverageDetails:
          "Obligatorio: Cobertura mínima 'Riesgos Nominados' Institute Cargo Clauses (C) por el 110% del valor CIF de la mercancía.",
      };
    }

    return {
      incotermCode,
      isMandatory: false,
      clauseType: "NONE",
      minimumInsuredValue: 0,
      currency,
      estimatedPremium: 0,
      coverageDetails:
        "Sin obligación contractual de seguro por parte del vendedor. Se recomienda a las partes asegurar según su exposición al riesgo.",
    };
  }

  /**
   * Validates mandatory named place syntax
   */
  public static validateNamedPlaceSyntax(
    namedPlace: string,
    incotermCode: IncotermCode,
  ): {
    isValid: boolean;
    formattedString: string;
    error?: string;
  } {
    if (!namedPlace || namedPlace.trim().length < 3) {
      return {
        isValid: false,
        formattedString: "",
        error:
          "El lugar de entrega convenido (Named Place) es obligatorio y debe contener al menos la ciudad/puerto y país.",
      };
    }

    const cleaned = namedPlace.trim().replace(/\s+/g, " ");
    const hasIncotermsMention = /incoterms[®\s]*2020/i.test(cleaned);
    const escapedCode = String(incotermCode || "").replace(
      /[.*+?^${}()|[\]\\]/g,
      "\\$&",
    );
    const hasIncotermCode = new RegExp(`^${escapedCode}\\b`, "i").test(cleaned);

    let formatted = cleaned;
    if (!hasIncotermCode) {
      formatted = `${incotermCode} ${formatted}`;
    }
    if (!hasIncotermsMention) {
      formatted = `${formatted} Incoterms® 2020`;
    }

    return {
      isValid: true,
      formattedString: formatted,
    };
  }
}
