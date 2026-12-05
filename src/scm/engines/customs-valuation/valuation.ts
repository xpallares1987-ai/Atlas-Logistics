/**
 * @file valuation.ts
 * @description WTO Customs Valuation Agreement (Articles 1-7) hierarchy and Article 8
 * statutory additions and deductions evaluation engine.
 * @module @atlas/scm/engines/customs-valuation/valuation
 * @see {@link docs/adr/0052-autonomous-customs-valuation-and-transfer-pricing-reconciler.md}
 */

import {
  roundCents,
  type AssistItem,
  type CustomsValuationInput,
  type CustomsValuationResult,
  type ValuationAdjustmentLineItem,
  type WtoValuationMethod,
} from "./types.js";

/**
 * Evaluates assists allocation under WTO Article 8.1(b).
 */
export function calculateAssistAllocation(assist: AssistItem): number {
  if (assist.allocatedAmount !== undefined && assist.allocatedAmount >= 0) {
    return roundCents(assist.allocatedAmount);
  }

  switch (assist.allocationMethod) {
    case "DIRECT_SHIPMENT":
      return roundCents(assist.totalCostOrValue);
    case "TOTAL_UNITS_PRODUCED":
      if (
        assist.totalProducedUnits &&
        assist.totalProducedUnits > 0 &&
        assist.shipmentUnits &&
        assist.shipmentUnits > 0
      ) {
        const perUnitCost = assist.totalCostOrValue / assist.totalProducedUnits;
        return roundCents(perUnitCost * assist.shipmentUnits);
      }
      return roundCents(assist.totalCostOrValue);
    case "VALUE_PRORATION":
    default:
      return roundCents(assist.totalCostOrValue);
  }
}

/**
 * Evaluates the WTO valuation hierarchy (Articles 1 through 7) and applies Article 8 adjustments.
 */
export function evaluateCustomsValuation(
  input: CustomsValuationInput,
): CustomsValuationResult {
  const complianceWarnings: string[] = [];
  const adjustments: ValuationAdjustmentLineItem[] = [];
  const rate = input.exchangeRateToLocal > 0 ? input.exchangeRateToLocal : 1.0;

  // --------------------------------------------------------------------------
  // Step 1: Evaluate Article 1 (Transaction Value)
  // --------------------------------------------------------------------------
  let selectedMethod: WtoValuationMethod = "ARTICLE_1_TRANSACTION_VALUE";
  let hierarchyStep = 1;
  let methodJustification =
    "Customs value determined on primary basis under WTO Article 1 (Transaction Value of imported goods).";
  let basePrice = input.invoicePrice;

  const rel = input.relationshipTest;
  let rejectArticle1 = false;

  if (rel.arePartiesRelated) {
    if (rel.priceInfluencedByRelationship) {
      if (rel.testValueComparison && rel.testValueComparison.passesTestValue) {
        complianceWarnings.push(
          "Related parties transaction accepted under WTO Article 1.2(b): price closely approximates statutory test values (" +
            (rel.testValueComparison.testValueReference ??
              "identical/similar goods benchmark") +
            ").",
        );
      } else {
        rejectArticle1 = true;
        complianceWarnings.push(
          "WTO Article 1 rejected: Buyer and seller are related (" +
            (rel.relationshipType ?? "affiliates") +
            ") and the relationship influenced the price without meeting test values.",
        );
      }
    } else if (rel.circumstancesOfSaleExamined) {
      complianceWarnings.push(
        "Related parties transaction accepted under WTO Article 1.2(a): examination of circumstances of sale shows arm's length behavior.",
      );
    }
  }

  // Check if invoice price is valid
  if (basePrice <= 0) {
    rejectArticle1 = true;
    complianceWarnings.push(
      "WTO Article 1 rejected: Missing or invalid commercial invoice price.",
    );
  }

  // --------------------------------------------------------------------------
  // Step 2: Handle Secondary Methods if Article 1 Rejected
  // --------------------------------------------------------------------------
  if (rejectArticle1) {
    const sec = input.secondaryValuationData ?? {};

    // Article 2: Identical Goods
    if (
      sec.identicalGoodsUnitValue !== undefined &&
      sec.identicalGoodsUnitValue > 0
    ) {
      selectedMethod = "ARTICLE_2_IDENTICAL_GOODS";
      hierarchyStep = 2;
      const units = sec.identicalGoodsUnits ?? 1;
      basePrice = roundCents(sec.identicalGoodsUnitValue * units);
      methodJustification =
        "WTO Article 2: Valued using transaction value of identical goods exported to " +
        input.importingCountry +
        " at or about the same time.";
    }
    // Article 3: Similar Goods
    else if (
      sec.similarGoodsUnitValue !== undefined &&
      sec.similarGoodsUnitValue > 0
    ) {
      selectedMethod = "ARTICLE_3_SIMILAR_GOODS";
      hierarchyStep = 3;
      const units = sec.similarGoodsUnits ?? 1;
      basePrice = roundCents(sec.similarGoodsUnitValue * units);
      methodJustification =
        "WTO Article 3: Valued using transaction value of similar goods exported to " +
        input.importingCountry +
        " at or about the same time.";
    }
    // Check Article 4 reversal (order of 5 and 6)
    else if (sec.reverseArticles5And6Requested) {
      // Try Article 6 Computed Value first
      if (
        sec.computedMaterialsAndFabricationCosts !== undefined &&
        sec.computedMaterialsAndFabricationCosts > 0
      ) {
        selectedMethod = "ARTICLE_6_COMPUTED_VALUE";
        hierarchyStep = 6;
        basePrice = roundCents(
          (sec.computedMaterialsAndFabricationCosts ?? 0) +
            (sec.computedProfitAndGeneralExpenses ?? 0) +
            (sec.computedFreightInsuranceAssists ?? 0),
        );
        methodJustification =
          "WTO Article 6 (Reversed via Article 4): Computed value based on production costs of materials, fabrication, and customary profit.";
      } else if (
        sec.deductiveUnitResalePrice !== undefined &&
        sec.deductiveUnitResalePrice > 0
      ) {
        selectedMethod = "ARTICLE_5_DEDUCTIVE_VALUE";
        hierarchyStep = 5;
        const totalDeductions =
          (sec.deductiveCommissionsOrProfitGeneralExpenses ?? 0) +
          (sec.deductiveDomesticFreightAndInsurance ?? 0) +
          (sec.deductiveCustomsDutiesAndTaxes ?? 0);
        basePrice = roundCents(
          Math.max(
            0,
            (sec.deductiveUnitResalePrice ?? 0) *
              (sec.deductiveQuantitySold ?? 1) -
              totalDeductions,
          ),
        );
        methodJustification =
          "WTO Article 5: Deductive value based on unit price of goods sold to unrelated buyers in importing country minus post-import deductions.";
      } else {
        selectedMethod = "ARTICLE_7_FALLBACK_RESIDUAL";
        hierarchyStep = 7;
        basePrice = roundCents(sec.fallbackEstimatedCustomsValue ?? 0);
        methodJustification =
          "WTO Article 7: Fallback residual method determined by reasonable means consistent with GATT Article VII principles.";
      }
    }
    // Normal order: Article 5 Deductive Value
    else if (
      sec.deductiveUnitResalePrice !== undefined &&
      sec.deductiveUnitResalePrice > 0
    ) {
      selectedMethod = "ARTICLE_5_DEDUCTIVE_VALUE";
      hierarchyStep = 5;
      const totalDeductions =
        (sec.deductiveCommissionsOrProfitGeneralExpenses ?? 0) +
        (sec.deductiveDomesticFreightAndInsurance ?? 0) +
        (sec.deductiveCustomsDutiesAndTaxes ?? 0);
      basePrice = roundCents(
        Math.max(
          0,
          (sec.deductiveUnitResalePrice ?? 0) *
            (sec.deductiveQuantitySold ?? 1) -
            totalDeductions,
        ),
      );
      methodJustification =
        "WTO Article 5: Deductive value based on unit price of goods sold to unrelated buyers in importing country minus post-import deductions.";
    }
    // Article 6 Computed Value
    else if (
      sec.computedMaterialsAndFabricationCosts !== undefined &&
      sec.computedMaterialsAndFabricationCosts > 0
    ) {
      selectedMethod = "ARTICLE_6_COMPUTED_VALUE";
      hierarchyStep = 6;
      basePrice = roundCents(
        (sec.computedMaterialsAndFabricationCosts ?? 0) +
          (sec.computedProfitAndGeneralExpenses ?? 0) +
          (sec.computedFreightInsuranceAssists ?? 0),
      );
      methodJustification =
        "WTO Article 6: Computed value based on production costs of materials, fabrication, and customary profit.";
    }
    // Article 7 Fallback / Residual
    else {
      selectedMethod = "ARTICLE_7_FALLBACK_RESIDUAL";
      hierarchyStep = 7;
      basePrice = roundCents(sec.fallbackEstimatedCustomsValue ?? 0);
      methodJustification =
        "WTO Article 7: Fallback residual method determined by reasonable means consistent with GATT Article VII principles.";
      if (basePrice <= 0) {
        complianceWarnings.push(
          "WTO Article 7 warning: Secondary data unavailable across Articles 2-6 and fallback estimated value is zero or missing.",
        );
      }
    }
  }

  // --------------------------------------------------------------------------
  // Step 3: Evaluate Article 8 Additions
  // --------------------------------------------------------------------------
  let totalAdditions = 0;
  const additions = input.article8Additions ?? {};

  // Commissions (selling commissions dutiable; buying non-dutiable)
  if (
    additions.sellingCommissionsAndBrokerage !== undefined &&
    additions.sellingCommissionsAndBrokerage > 0
  ) {
    const amt = roundCents(additions.sellingCommissionsAndBrokerage);
    totalAdditions += amt;
    adjustments.push({
      name: "Selling Commissions & Brokerage",
      category: "ADDITION",
      amount: amt,
      amountLocalCurrency: roundCents(amt * rate),
      legalBasis: "WTO Article 8.1(a)(i)",
      notes:
        "Selling commissions incurred by buyer; buying commissions excluded per Note to Art 8.",
    });
  }

  // Containers and Packing
  if (
    additions.containersAndPackingCosts !== undefined &&
    additions.containersAndPackingCosts > 0
  ) {
    const amt = roundCents(additions.containersAndPackingCosts);
    totalAdditions += amt;
    adjustments.push({
      name: "Containers & Packing Costs",
      category: "ADDITION",
      amount: amt,
      amountLocalCurrency: roundCents(amt * rate),
      legalBasis: "WTO Article 8.1(a)(ii)-(iii)",
      notes:
        "Costs of containers treated as one with the goods and labor/materials for packing.",
    });
  }

  // Assists
  if (additions.assists && additions.assists.length > 0) {
    for (const assist of additions.assists) {
      const allocated = calculateAssistAllocation(assist);
      if (allocated > 0) {
        totalAdditions += allocated;
        adjustments.push({
          name:
            "Assist: " + assist.assistType + " (" + assist.description + ")",
          category: "ADDITION",
          amount: allocated,
          amountLocalCurrency: roundCents(allocated * rate),
          legalBasis: "WTO Article 8.1(b)",
          notes:
            "Apportioned assist value supplied directly/indirectly by buyer free of charge or at reduced cost (" +
            assist.allocationMethod +
            ").",
        });
      }
    }
  }

  // Royalties and License Fees
  if (
    additions.royaltiesAndLicenseFees !== undefined &&
    additions.royaltiesAndLicenseFees > 0
  ) {
    const amt = roundCents(additions.royaltiesAndLicenseFees);
    totalAdditions += amt;
    adjustments.push({
      name: "Royalties & License Fees",
      category: "ADDITION",
      amount: amt,
      amountLocalCurrency: roundCents(amt * rate),
      legalBasis: "WTO Article 8.1(c)",
      notes: "Paid by buyer as condition of sale of the goods being valued.",
    });
  }

  // Subsequent Resale Proceeds
  if (
    additions.subsequentResaleProceeds !== undefined &&
    additions.subsequentResaleProceeds > 0
  ) {
    const amt = roundCents(additions.subsequentResaleProceeds);
    totalAdditions += amt;
    adjustments.push({
      name: "Subsequent Resale Proceeds",
      category: "ADDITION",
      amount: amt,
      amountLocalCurrency: roundCents(amt * rate),
      legalBasis: "WTO Article 8.1(d)",
      notes:
        "Part of proceeds of subsequent resale, disposal, or use accruing directly/indirectly to seller.",
    });
  }

  // Freight & Insurance (Jurisdictional rules: CIF vs FOB)
  const isCifJurisdiction = input.valuationBasis === "CIF";

  if (isCifJurisdiction) {
    if (
      additions.internationalFreightToPortOfImport !== undefined &&
      additions.internationalFreightToPortOfImport > 0
    ) {
      const amt = roundCents(additions.internationalFreightToPortOfImport);
      totalAdditions += amt;
      adjustments.push({
        name: "International Transport / Ocean Freight",
        category: "ADDITION",
        amount: amt,
        amountLocalCurrency: roundCents(amt * rate),
        legalBasis: "WTO Article 8.2(a) [CIF Basis]",
        notes:
          "Cost of transport of imported goods to the port or place of importation.",
      });
    }

    if (
      additions.portLoadingHandlingCharges !== undefined &&
      additions.portLoadingHandlingCharges > 0
    ) {
      const amt = roundCents(additions.portLoadingHandlingCharges);
      totalAdditions += amt;
      adjustments.push({
        name: "Loading, Unloading & Handling Charges",
        category: "ADDITION",
        amount: amt,
        amountLocalCurrency: roundCents(amt * rate),
        legalBasis: "WTO Article 8.2(b) [CIF Basis]",
        notes:
          "Handling charges associated with transport of imported goods to port of importation.",
      });
    }

    if (
      additions.internationalInsurance !== undefined &&
      additions.internationalInsurance > 0
    ) {
      const amt = roundCents(additions.internationalInsurance);
      totalAdditions += amt;
      adjustments.push({
        name: "International Marine / Air Cargo Insurance",
        category: "ADDITION",
        amount: amt,
        amountLocalCurrency: roundCents(amt * rate),
        legalBasis: "WTO Article 8.2(c) [CIF Basis]",
        notes: "Cost of marine/cargo insurance up to the point of importation.",
      });
    }
  } else {
    if (
      additions.internationalFreightToPortOfImport &&
      additions.internationalFreightToPortOfImport > 0
    ) {
      complianceWarnings.push(
        "FOB Jurisdiction Rule (" +
          input.importingCountry +
          "): International freight of " +
          additions.internationalFreightToPortOfImport +
          " " +
          input.currency +
          " excluded from dutiable customs value.",
      );
    }
  }

  // --------------------------------------------------------------------------
  // Step 4: Evaluate Article 8 Deductions
  // --------------------------------------------------------------------------
  let totalDeductions = 0;
  const deductions = input.article8Deductions ?? {};

  if (
    deductions.domesticTransportAfterImportation !== undefined &&
    deductions.domesticTransportAfterImportation > 0
  ) {
    const amt = roundCents(deductions.domesticTransportAfterImportation);
    totalDeductions += amt;
    adjustments.push({
      name: "Domestic Transport After Importation",
      category: "DEDUCTION",
      amount: amt,
      amountLocalCurrency: roundCents(amt * rate),
      legalBasis: "WTO Article 8 Note",
      notes: "Cost of transportation after importation into customs territory.",
    });
  }

  if (
    deductions.constructionAssemblyErectionAfterImport !== undefined &&
    deductions.constructionAssemblyErectionAfterImport > 0
  ) {
    const amt = roundCents(deductions.constructionAssemblyErectionAfterImport);
    totalDeductions += amt;
    adjustments.push({
      name: "Post-Import Assembly / Construction",
      category: "DEDUCTION",
      amount: amt,
      amountLocalCurrency: roundCents(amt * rate),
      legalBasis: "WTO Article 8 Note",
      notes:
        "Charges for construction, erection, assembly, maintenance, or technical assistance after importation.",
    });
  }

  if (
    deductions.dutiesAndTaxesPaidInImportCountry !== undefined &&
    deductions.dutiesAndTaxesPaidInImportCountry > 0
  ) {
    const amt = roundCents(deductions.dutiesAndTaxesPaidInImportCountry);
    totalDeductions += amt;
    adjustments.push({
      name: "Duties & Taxes Paid in Country of Importation",
      category: "DEDUCTION",
      amount: amt,
      amountLocalCurrency: roundCents(amt * rate),
      legalBasis: "WTO Article 8 Note",
      notes:
        "Customs duties and other national taxes payable in the country of importation by reason of importation or sale.",
    });
  }

  if (
    deductions.buyingCommissions !== undefined &&
    deductions.buyingCommissions > 0
  ) {
    const amt = roundCents(deductions.buyingCommissions);
    totalDeductions += amt;
    adjustments.push({
      name: "Buying Commissions",
      category: "DEDUCTION",
      amount: amt,
      amountLocalCurrency: roundCents(amt * rate),
      legalBasis: "WTO Article 8 Note to Paragraph 1(a)(i)",
      notes:
        "Fees paid by an importer to his agent for the service of representing him abroad in purchasing goods.",
    });
  }

  // --------------------------------------------------------------------------
  // Step 5: Final Dutiable Value and Customs Duty Calculation
  // --------------------------------------------------------------------------
  totalAdditions = roundCents(totalAdditions);
  totalDeductions = roundCents(totalDeductions);
  const dutiableCustomsValue = roundCents(
    Math.max(0, basePrice + totalAdditions - totalDeductions),
  );
  const dutiableCustomsValueLocal = roundCents(dutiableCustomsValue * rate);

  const dutyRate = Math.max(0, input.statutoryDutyRatePercentage);
  const dutyPayable = roundCents((dutiableCustomsValue * dutyRate) / 100);
  const dutyPayableLocal = roundCents(
    (dutiableCustomsValueLocal * dutyRate) / 100,
  );

  return {
    declarationReference: input.declarationReference,
    importingCountry: input.importingCountry,
    valuationBasis: input.valuationBasis,
    selectedMethod,
    hierarchyStep,
    methodJustification,
    basePriceDeclared: roundCents(basePrice),
    totalAdditions,
    totalDeductions,
    dutiableCustomsValue,
    dutiableCustomsValueLocal,
    dutyRatePercentage: dutyRate,
    dutyPayable,
    dutyPayableLocal,
    currency: input.currency,
    exchangeRateToLocal: rate,
    itemizedAdjustments: adjustments,
    complianceWarnings,
  };
}
