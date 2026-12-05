/**
 * @file transfer-pricing-dossier.ts
 * @description OECD Transfer Pricing year-end true-up reconciliation across historical
 * customs entry declarations and WCO XML evidentiary dossier generator.
 * @module @atlas/scm/engines/customs-valuation/transfer-pricing-dossier
 * @see {@link docs/adr/0052-autonomous-customs-valuation-and-transfer-pricing-reconciler.md}
 */

import {
  roundCents,
  type ReconciledDeclarationEntry,
  type TransferPricingReconciliationResult,
  type TransferPricingTrueUpInput,
  type ValuationDossier,
  type ValuationDossierParams,
} from "./types.js";

/**
 * Calculates FNV-1a hash representation for dossier audit integrity.
 */
function computeAuditHash(payload: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < payload.length; i++) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return "VAL-" + (hash >>> 0).toString(16).toUpperCase().padStart(8, "0");
}

/**
 * Reconciles year-end OECD transfer pricing compensating adjustments (true-ups)
 * across historical customs declarations, determining duty refunds or supplementary liabilities.
 */
export function reconcileTransferPricingTrueUp(
  input: TransferPricingTrueUpInput,
): TransferPricingReconciliationResult {
  const recommendations: string[] = [];
  const declarations = input.historicalDeclarations;

  if (!declarations || declarations.length === 0) {
    throw new Error(
      "Transfer pricing reconciliation requires at least one historical customs declaration.",
    );
  }

  const lumpSum = roundCents(Math.abs(input.intercompanyAdjustmentAmount));
  const isDownward = input.adjustmentType === "DOWNWARD_COMPENSATING_CREDIT";

  const totalOriginalDeclaredValue = roundCents(
    declarations.reduce((sum, d) => sum + d.originalDeclaredCustomsValue, 0),
  );
  const totalQuantityUnits = declarations.reduce(
    (sum, d) => sum + (d.quantityUnits ?? 1),
    0,
  );
  const count = declarations.length;

  if (totalOriginalDeclaredValue <= 0) {
    throw new Error(
      "Total historical declared customs value must be greater than zero for transfer pricing reconciliation.",
    );
  }

  const reconciledEntries: ReconciledDeclarationEntry[] = [];
  let allocatedRunningSum = 0;

  for (let i = 0; i < declarations.length; i++) {
    const decl = declarations[i];
    let allocatedAmount = 0;

    if (i === declarations.length - 1) {
      allocatedAmount = roundCents(lumpSum - allocatedRunningSum);
    } else {
      switch (input.allocationStrategy) {
        case "PRO_RATA_VALUE":
          allocatedAmount = roundCents(
            (decl.originalDeclaredCustomsValue / totalOriginalDeclaredValue) *
              lumpSum,
          );
          break;
        case "PRO_RATA_VOLUME": {
          const units = decl.quantityUnits ?? 1;
          allocatedAmount = roundCents(
            (units / Math.max(1, totalQuantityUnits)) * lumpSum,
          );
          break;
        }
        case "EQUAL_WEIGHT":
        default:
          allocatedAmount = roundCents(lumpSum / Math.max(1, count));
          break;
      }
      allocatedRunningSum += allocatedAmount;
    }

    const adjustedCustomsValue = isDownward
      ? roundCents(
          Math.max(0, decl.originalDeclaredCustomsValue - allocatedAmount),
        )
      : roundCents(decl.originalDeclaredCustomsValue + allocatedAmount);

    const effectiveRate = decl.effectiveDutyRatePercentage;
    const recalculatedDutyPayable = roundCents(
      (adjustedCustomsValue * effectiveRate) / 100,
    );
    const originalDuty = roundCents(decl.originalDutyPaid);
    const dutyVariance = roundCents(recalculatedDutyPayable - originalDuty);

    let varianceType:
      | "SUPPLEMENTARY_DUTY_PAYABLE"
      | "DUTY_REFUND_ELIGIBLE"
      | "ZERO_DELTA" = "ZERO_DELTA";

    if (dutyVariance > 0.005) {
      varianceType = "SUPPLEMENTARY_DUTY_PAYABLE";
    } else if (dutyVariance < -0.005) {
      varianceType = "DUTY_REFUND_ELIGIBLE";
    }

    reconciledEntries.push({
      entryNumber: decl.entryNumber,
      entryDate: decl.entryDate,
      originalDeclaredCustomsValue: decl.originalDeclaredCustomsValue,
      allocatedAdjustmentAmount: allocatedAmount,
      adjustedCustomsValue,
      originalDutyPaid: originalDuty,
      recalculatedDutyPayable,
      dutyVariance,
      varianceType,
    });
  }

  const totalAdjustedCustomsValue = roundCents(
    reconciledEntries.reduce((sum, e) => sum + e.adjustedCustomsValue, 0),
  );
  const totalOriginalDutyPaid = roundCents(
    reconciledEntries.reduce((sum, e) => sum + e.originalDutyPaid, 0),
  );
  const totalRecalculatedDutyPayable = roundCents(
    reconciledEntries.reduce((sum, e) => sum + e.recalculatedDutyPayable, 0),
  );
  const netDutyVariance = roundCents(
    totalRecalculatedDutyPayable - totalOriginalDutyPaid,
  );

  let totalRefundEligible = 0;
  let totalSupplementaryDutyPayable = 0;

  for (const entry of reconciledEntries) {
    if (entry.dutyVariance < 0) {
      totalRefundEligible += Math.abs(entry.dutyVariance);
    } else if (entry.dutyVariance > 0) {
      totalSupplementaryDutyPayable += entry.dutyVariance;
    }
  }

  totalRefundEligible = roundCents(totalRefundEligible);
  totalSupplementaryDutyPayable = roundCents(totalSupplementaryDutyPayable);

  let statutoryFilingType:
    | "DUTY_REFUND_APPLICATION"
    | "SUPPLEMENTARY_DUTY_DISCLOSURE"
    | "BALANCED_NO_ACTION" = "BALANCED_NO_ACTION";

  const legalBasis =
    "WCO Technical Committee on Customs Valuation Commentary 23.1 / OECD Transfer Pricing Guidelines Chapter I";

  if (isDownward) {
    statutoryFilingType = "DUTY_REFUND_APPLICATION";
    recommendations.push(
      "File formal customs duty refund claim (" +
        totalRefundEligible +
        " total eligible refund) under WCO Commentary 23.1 and national customs code (e.g. UCC Art. 116 or 19 U.S.C. § 1520).",
    );
    recommendations.push(
      "Attach intercompany APA agreement, audited year-end segmented P&L, credit notes, and entry-by-entry reconciliation matrix.",
    );
  } else {
    statutoryFilingType = "SUPPLEMENTARY_DUTY_DISCLOSURE";
    recommendations.push(
      "URGENT: Submit prior disclosure or supplementary customs declaration for " +
        totalSupplementaryDutyPayable +
        " additional duty payable to prevent customs undervaluation audit penalties.",
    );
    recommendations.push(
      "Remit supplementary customs duties and applicable statutory interest immediately upon filing.",
    );
  }

  return {
    fiscalYear: input.fiscalYear,
    entityTaxId: input.entityTaxId,
    entityName: input.entityName,
    counterpartyName: input.counterpartyName,
    transferPricingMethod: input.transferPricingMethod,
    targetOperatingMarginPercentage: input.targetOperatingMarginPercentage,
    actualOperatingMarginPercentage: input.actualOperatingMarginPercentage,
    totalAdjustmentAmount: lumpSum,
    adjustmentType: input.adjustmentType,
    allocationStrategy: input.allocationStrategy,
    reconciledEntries,
    totalOriginalDeclaredValue,
    totalAdjustedCustomsValue,
    totalOriginalDutyPaid,
    totalRecalculatedDutyPayable,
    netDutyVariance,
    totalRefundEligible,
    totalSupplementaryDutyPayable,
    statutoryFilingType,
    legalBasis,
    recommendations,
  };
}

/**
 * Generates an evidentiary audit dossier and XML declaration envelope for customs submission.
 */
export function generateValuationDossier(
  params: ValuationDossierParams,
): ValuationDossier {
  const now = new Date().toISOString();
  const val = params.valuationResult;
  const tp = params.tpReconciliation;

  const citations: string[] = [
    "WTO Agreement on Implementation of Article VII of GATT 1994 (Customs Valuation Agreement)",
    "WCO Technical Committee on Customs Valuation (TCCV) Commentary 23.1 on Transfer Pricing",
    "OECD Transfer Pricing Guidelines for Multinational Enterprises and Tax Administrations (2022)",
  ];

  if (params.customsAuthorityCode.startsWith("US")) {
    citations.push("19 U.S.C. § 1401a (Value of Imported Merchandise)");
    citations.push(
      "19 CFR Part 152 (Classification and Appraisement of Merchandise)",
    );
  } else if (
    params.customsAuthorityCode.startsWith("ES") ||
    params.customsAuthorityCode.startsWith("EU")
  ) {
    citations.push(
      "Regulation (EU) No 952/2013 (Union Customs Code - Articles 69-76)",
    );
    citations.push(
      "Commission Implementing Regulation (EU) 2015/2447 (UCC IA)",
    );
  }

  let totalDelta = 0;
  let refund = 0;
  let supplementary = 0;
  let currency = "USD";
  let auditedCount = 0;

  if (tp) {
    currency =
      tp.reconciledEntries[0]?.originalDeclaredCustomsValue !== undefined
        ? "USD"
        : "EUR";
    totalDelta = roundCents(
      tp.totalAdjustedCustomsValue - tp.totalOriginalDeclaredValue,
    );
    refund = tp.totalRefundEligible;
    supplementary = tp.totalSupplementaryDutyPayable;
    auditedCount = tp.reconciledEntries.length;
  } else if (val) {
    currency = val.currency;
    totalDelta = roundCents(val.dutiableCustomsValue - val.basePriceDeclared);
    if (totalDelta > 0) supplementary = val.dutyPayable;
    auditedCount = 1;
  }

  const netCashImpact = roundCents(refund - supplementary);

  const filingTitle = tp
    ? "OECD Transfer Pricing Year-End True-Up Customs Reconciliation Filing (FY " +
      tp.fiscalYear +
      ")"
    : "WTO Customs Valuation Determination & Article 8 Adjustment Dossier (" +
      (val?.declarationReference ?? "DIRECT") +
      ")";

  const executiveSummary = tp
    ? "Formal true-up reconciliation for " +
      tp.entityName +
      " (Tax ID: " +
      tp.entityTaxId +
      ") reflecting an intercompany " +
      tp.adjustmentType +
      " of " +
      tp.totalAdjustmentAmount +
      " " +
      currency +
      " using " +
      tp.transferPricingMethod +
      " method. Allocates price adjustments across " +
      auditedCount +
      " customs declarations, establishing a net duty impact of " +
      netCashImpact +
      " " +
      currency +
      "."
    : "Customs valuation assessment for declaration " +
      (val?.declarationReference ?? "REF") +
      " evaluated under " +
      (val?.selectedMethod ?? "ARTICLE_1_TRANSACTION_VALUE") +
      ", establishing a final dutiable customs value of " +
      (val?.dutiableCustomsValue ?? 0) +
      " " +
      currency +
      ".";

  const xmlBuilder: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<CustomsValuationDossier xmlns="urn:wco:customs:valuation:dossier:1.0">',
    "  <DossierHeader>",
    "    <Reference>" + params.dossierReference + "</Reference>",
    "    <Timestamp>" + now + "</Timestamp>",
    "    <CustomsAuthority>" +
      params.customsAuthorityCode +
      "</CustomsAuthority>",
    "    <ApplicantCompany>" + params.applicantCompany + "</ApplicantCompany>",
    "    <AuthorizedOfficer>" +
      params.authorizedOfficer +
      "</AuthorizedOfficer>",
    "  </DossierHeader>",
  ];

  if (tp) {
    xmlBuilder.push("  <TransferPricingReconciliation>");
    xmlBuilder.push("    <FiscalYear>" + tp.fiscalYear + "</FiscalYear>");
    xmlBuilder.push("    <EntityTaxId>" + tp.entityTaxId + "</EntityTaxId>");
    xmlBuilder.push(
      "    <AdjustmentType>" + tp.adjustmentType + "</AdjustmentType>",
    );
    xmlBuilder.push(
      '    <TotalAdjustmentAmount currency="' +
        currency +
        '">' +
        tp.totalAdjustmentAmount +
        "</TotalAdjustmentAmount>",
    );
    xmlBuilder.push(
      '    <ReconciledEntries count="' + tp.reconciledEntries.length + '">',
    );
    for (const entry of tp.reconciledEntries) {
      xmlBuilder.push("      <Entry>");
      xmlBuilder.push(
        "        <EntryNumber>" + entry.entryNumber + "</EntryNumber>",
      );
      xmlBuilder.push("        <EntryDate>" + entry.entryDate + "</EntryDate>");
      xmlBuilder.push(
        "        <OriginalDeclaredValue>" +
          entry.originalDeclaredCustomsValue +
          "</OriginalDeclaredValue>",
      );
      xmlBuilder.push(
        "        <AllocatedAdjustment>" +
          entry.allocatedAdjustmentAmount +
          "</AllocatedAdjustment>",
      );
      xmlBuilder.push(
        "        <AdjustedCustomsValue>" +
          entry.adjustedCustomsValue +
          "</AdjustedCustomsValue>",
      );
      xmlBuilder.push(
        '        <DutyVariance type="' +
          entry.varianceType +
          '">' +
          entry.dutyVariance +
          "</DutyVariance>",
      );
      xmlBuilder.push("      </Entry>");
    }
    xmlBuilder.push("    </ReconciledEntries>");
    xmlBuilder.push("  </TransferPricingReconciliation>");
  }

  if (val) {
    xmlBuilder.push("  <CustomsValuationEvaluation>");
    xmlBuilder.push(
      "    <DeclarationRef>" + val.declarationReference + "</DeclarationRef>",
    );
    xmlBuilder.push(
      "    <ValuationMethod>" + val.selectedMethod + "</ValuationMethod>",
    );
    xmlBuilder.push(
      "    <DutiableValue>" + val.dutiableCustomsValue + "</DutiableValue>",
    );
    xmlBuilder.push("    <DutyPayable>" + val.dutyPayable + "</DutyPayable>");
    xmlBuilder.push("  </CustomsValuationEvaluation>");
  }

  xmlBuilder.push("</CustomsValuationDossier>");
  const xmlDeclarationEnvelope = xmlBuilder.join("\n");
  const auditTrailHash = computeAuditHash(
    params.dossierReference + now + netCashImpact + auditedCount,
  );

  return {
    dossierReference: params.dossierReference,
    generatedAt: now,
    applicantCompany: params.applicantCompany,
    authorizedOfficer: params.authorizedOfficer,
    customsAuthorityCode: params.customsAuthorityCode,
    filingTitle,
    executiveSummary,
    statutoryCitations: citations,
    declarationsAuditedCount: auditedCount,
    netFinancialExposure: {
      currency,
      totalCustomsValueDelta: totalDelta,
      dutyRefundClaimable: refund,
      supplementaryDutyPayable: supplementary,
      netCashImpact,
    },
    xmlDeclarationEnvelope,
    auditTrailHash,
  };
}
