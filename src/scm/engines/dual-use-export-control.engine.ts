/**
 * @file dual-use-export-control.engine.ts
 * @description Autonomous Dual-Use Goods & Military Export Control Licensing Engine.
 * Evaluates EU Dual-Use Regulation (EU) 2021/821 Annex I, US Export Administration Regulations (EAR) CCL/ECCN,
 * Catch-All military end-use screening, and automated export license determination (EU001-EU008, National, Individual).
 * @module @atlas/scm/engines/dual-use-export-control
 * @see {@link docs/adr/0070-autonomous-dual-use-goods-export-control-engine.md}
 */

// ============================================================================
// 1. DOMAIN INTERFACES & CONTROLLED CATALOGS
// ============================================================================

export type DualUseCategory =
  | "CAT_0_NUCLEAR"
  | "CAT_1_SPECIAL_MATERIALS_CHEMICALS"
  | "CAT_2_MATERIALS_PROCESSING"
  | "CAT_3_ELECTRONICS"
  | "CAT_4_COMPUTERS"
  | "CAT_5_TELECOM_INFORMATION_SECURITY"
  | "CAT_6_SENSORS_LASERS"
  | "CAT_7_NAVIGATION_AVIONICS"
  | "CAT_8_MARINE"
  | "CAT_9_AEROSPACE_PROPULSION";

export type LicenseRequirementType =
  | "NO_LICENSE_REQUIRED" // NLR / Non-controlled dual use item
  | "UGEA_GENERAL_AUTHORISATION" // EU001 to EU008 (low-risk destinations)
  | "NATIONAL_GENERAL_AUTHORISATION" // NGEA
  | "GLOBAL_EXPORT_LICENSE" // Multi-shipment corporate authorization
  | "INDIVIDUAL_LICENSE_MANDATORY" // Specific national permit required before customs release
  | "PROHIBITED_SANCTIONED"; // Total arms embargo / WMD destination ban

export interface DualUseControlItem {
  controlCode: string; // e.g. "5A002", "7A003", "3A001"
  category: DualUseCategory;
  description: string;
  reasonsForControl: string[]; // e.g. ["NS", "AT", "NP"]
  cryptoExemptionEligible?: boolean; // Note 3 Cryptography Note (mass market software/hardware)
}

export const CANONICAL_CONTROL_ITEMS: Record<string, DualUseControlItem> = {
  "5A002": {
    controlCode: "5A002",
    category: "CAT_5_TELECOM_INFORMATION_SECURITY",
    description:
      "Information security systems, equipment, and components using cryptography (symmetric > 56 bits or asymmetric > 512 bits)",
    reasonsForControl: ["NS", "AT"],
    cryptoExemptionEligible: true,
  },
  "7A003": {
    controlCode: "7A003",
    category: "CAT_7_NAVIGATION_AVIONICS",
    description:
      "Inertial navigation systems, gyros, and accelerometers with precision drift < 0.1 deg/hr",
    reasonsForControl: ["NS", "MT"],
    cryptoExemptionEligible: false,
  },
  "3A001": {
    controlCode: "3A001",
    category: "CAT_3_ELECTRONICS",
    description:
      "Electronic components, integrated circuits, and high-performance microprocessors",
    reasonsForControl: ["NS", "NP", "AT"],
    cryptoExemptionEligible: false,
  },
  "9A012": {
    controlCode: "9A012",
    category: "CAT_9_AEROSPACE_PROPULSION",
    description:
      "Unmanned aerial vehicles (UAVs / drones) and associated avionics and telemetry",
    reasonsForControl: ["NS", "MT"],
    cryptoExemptionEligible: false,
  },
  "1C010": {
    controlCode: "1C010",
    category: "CAT_1_SPECIAL_MATERIALS_CHEMICALS",
    description:
      "Fibrous or filamentary materials (carbon fiber, aramid) for structural aerospace",
    reasonsForControl: ["NS", "NP"],
    cryptoExemptionEligible: false,
  },
  "2B001": {
    controlCode: "2B001",
    category: "CAT_2_MATERIALS_PROCESSING",
    description:
      "Machine tools for removing or cutting metals with positioning accuracy < 4 micrometers",
    reasonsForControl: ["NS", "NP"],
    cryptoExemptionEligible: false,
  },
};

/**
 * Union General Export Authorisation EU001 eligible destination countries.
 * (Australia, Canada, Japan, New Zealand, Norway, Switzerland, Liechtenstein, United Kingdom, USA)
 */
export const UGEA_EU001_COUNTRIES = new Set<string>([
  "AU",
  "CA",
  "JP",
  "NZ",
  "NO",
  "CH",
  "LI",
  "GB",
  "US",
]);

/**
 * High-risk / Arms Embargoed jurisdictions triggering Catch-All mandatory licensing or prohibition.
 */
export const ARMS_EMBARGOED_DESTINATIONS = new Set<string>([
  "RU", // Russia
  "BY", // Belarus
  "KP", // North Korea
  "IR", // Iran
  "SY", // Syria
  "MM", // Myanmar
  "SD", // Sudan
]);

export interface ExportConsignmentItem {
  itemSku: string;
  description: string;
  hsCode: string;
  eccnCode?: string; // Annex I or US ECCN (e.g. "5A002.a")
  hasCryptoMassMarketExemption?: boolean;
  valueEur: number;
  quantity: number;
}

export interface EndUserContext {
  consigneeName: string;
  destinationCountryIso: string;
  isMilitaryOrDefenseEndUser: boolean;
  statedEndUse: string; // e.g., "Civilian commercial telecom network", "Armed forces radar installation"
  existingLicenseReference?: string;
  existingLicenseType?: "GLOBAL" | "INDIVIDUAL" | "UGEA";
}

export interface ItemEvaluationResult {
  itemSku: string;
  controlCode?: string;
  isControlledDualUse: boolean;
  catchAllTriggered: boolean;
  licenseRequirement: LicenseRequirementType;
  applicableUgea?: string;
  clearanceStatus: "CLEARED" | "HELD_FOR_LICENSE" | "BLOCKED_SANCTION";
  auditNotes: string[];
}

export interface ConsignmentAuditSummary {
  consignmentId: string;
  destinationCountry: string;
  totalItemsCount: number;
  controlledItemsCount: number;
  overallGateStatus:
    "APPROVED_FOR_EXPORT" | "HOLD_LICENSE_REQUIRED" | "BLOCKED_SANCTION";
  itemEvaluations: ItemEvaluationResult[];
  complianceDirectives: string[];
}

// ============================================================================
// 2. CORE ENGINE IMPLEMENTATION
// ============================================================================

export class DualUseExportControlEngine {
  /**
   * Evaluates single export line item against EU 2021/821 Annex I,
   * destination embargoes, and Catch-All clauses.
   */
  public evaluateItem(
    item: ExportConsignmentItem,
    endUser: EndUserContext,
  ): ItemEvaluationResult {
    const auditNotes: string[] = [];
    const dest = endUser.destinationCountryIso.toUpperCase();
    const isEmbargoed = ARMS_EMBARGOED_DESTINATIONS.has(dest);

    // 1. Check for Arms Embargo / Sanctions
    if (isEmbargoed) {
      if (item.eccnCode || endUser.isMilitaryOrDefenseEndUser) {
        return {
          itemSku: item.itemSku,
          controlCode: item.eccnCode,
          isControlledDualUse: Boolean(item.eccnCode),
          catchAllTriggered: endUser.isMilitaryOrDefenseEndUser,
          licenseRequirement: "PROHIBITED_SANCTIONED",
          clearanceStatus: "BLOCKED_SANCTION",
          auditNotes: [
            `CRITICAL: Destination ${dest} is subject to an active international arms embargo. Export of controlled dual-use goods or military end-use items is strictly prohibited.`,
          ],
        };
      }
    }

    // 2. Classify Dual-Use Annex I Code
    let cleanCode = item.eccnCode
      ? item.eccnCode.trim().slice(0, 5).toUpperCase()
      : undefined;
    let controlSpec: DualUseControlItem | undefined;

    if (cleanCode && CANONICAL_CONTROL_ITEMS[cleanCode]) {
      controlSpec = CANONICAL_CONTROL_ITEMS[cleanCode];
    }

    // 3. Evaluate Note 3 Cryptography Exemption
    if (cleanCode === "5A002" && item.hasCryptoMassMarketExemption) {
      auditNotes.push(
        "Note 3 Cryptography Exemption Applied: Standard mass-market consumer item with public crypto released from Annex I control.",
      );
      cleanCode = undefined;
      controlSpec = undefined;
    }

    const isControlled = Boolean(controlSpec);

    // 4. Catch-All Clause Evaluation (UCC & EU 2021/821 Art. 4)
    let catchAllTriggered = false;
    if (endUser.isMilitaryOrDefenseEndUser) {
      catchAllTriggered = true;
      auditNotes.push(
        `Catch-All Clause Activated (Art. 4(1)(b)): End-user is classified as military/defense entity. Mandatory authorization required regardless of item control list enumeration.`,
      );
    } else if (
      endUser.statedEndUse.toLowerCase().includes("military") ||
      endUser.statedEndUse.toLowerCase().includes("defense") ||
      endUser.statedEndUse.toLowerCase().includes("missile")
    ) {
      catchAllTriggered = true;
      auditNotes.push(
        `Catch-All Clause Activated (Art. 4(1)(c)): Stated end-use involves defense/aerospace weapons systems.`,
      );
    }

    // 5. Determine License Requirement
    let licenseRequirement: LicenseRequirementType = "NO_LICENSE_REQUIRED";
    let clearanceStatus: ItemEvaluationResult["clearanceStatus"] = "CLEARED";
    let applicableUgea: string | undefined;

    if (isControlled || catchAllTriggered) {
      if (endUser.existingLicenseReference) {
        licenseRequirement =
          endUser.existingLicenseType === "GLOBAL"
            ? "GLOBAL_EXPORT_LICENSE"
            : endUser.existingLicenseType === "UGEA"
              ? "UGEA_GENERAL_AUTHORISATION"
              : "INDIVIDUAL_LICENSE_MANDATORY";
        clearanceStatus = "CLEARED";
        auditNotes.push(
          `Export authorized under existing valid license ${endUser.existingLicenseReference} (${licenseRequirement}).`,
        );
      } else if (
        isControlled &&
        !catchAllTriggered &&
        UGEA_EU001_COUNTRIES.has(dest)
      ) {
        // Qualified for Union General Export Authorisation EU001
        licenseRequirement = "UGEA_GENERAL_AUTHORISATION";
        applicableUgea = "EU001";
        clearanceStatus = "CLEARED";
        auditNotes.push(
          `Eligible for Union General Export Authorisation EU001 (allied low-risk destination ${dest}). Customs declaration must cite license code 'X002/EU001'.`,
        );
      } else {
        licenseRequirement = "INDIVIDUAL_LICENSE_MANDATORY";
        clearanceStatus = "HELD_FOR_LICENSE";
        auditNotes.push(
          `Customs clearance hold: Individual export license must be issued by the national competent authority (e.g. JIMDDU/BAFA/BIS) before export filing.`,
        );
      }
    }

    return {
      itemSku: item.itemSku,
      controlCode: cleanCode,
      isControlledDualUse: isControlled,
      catchAllTriggered,
      licenseRequirement,
      applicableUgea,
      clearanceStatus,
      auditNotes,
    };
  }

  /**
   * Audits an entire export consignment and compiles consolidated compliance gate report.
   */
  public auditConsignment(
    consignmentId: string,
    items: ExportConsignmentItem[],
    endUser: EndUserContext,
  ): ConsignmentAuditSummary {
    const itemEvaluations: ItemEvaluationResult[] = [];
    let controlledCount = 0;
    let hasSanctionBlock = false;
    let hasLicenseHold = false;
    const complianceDirectives: string[] = [];

    for (const item of items) {
      const result = this.evaluateItem(item, endUser);
      itemEvaluations.push(result);

      if (result.isControlledDualUse || result.catchAllTriggered) {
        controlledCount++;
      }

      if (result.clearanceStatus === "BLOCKED_SANCTION") {
        hasSanctionBlock = true;
      } else if (result.clearanceStatus === "HELD_FOR_LICENSE") {
        hasLicenseHold = true;
      }
    }

    let overallGateStatus: ConsignmentAuditSummary["overallGateStatus"] =
      "APPROVED_FOR_EXPORT";

    if (hasSanctionBlock) {
      overallGateStatus = "BLOCKED_SANCTION";
      complianceDirectives.push(
        `CRITICAL SANCTION ALERT: Consignment ${consignmentId} is BLOCKED. Prohibited export to embargoed jurisdiction ${endUser.destinationCountryIso}. Immediate compliance hold required.`,
      );
    } else if (hasLicenseHold) {
      overallGateStatus = "HOLD_LICENSE_REQUIRED";
      complianceDirectives.push(
        `CUSTOMS EXPORT HOLD: Consignment ${consignmentId} contains ${controlledCount} dual-use/catch-all items requiring individual export authorization before DUA/AES lodgement.`,
      );
    } else {
      complianceDirectives.push(
        `COMPLIANCE CLEARANCE: Consignment ${consignmentId} is cleared for export. Standard customs filing permitted.`,
      );
    }

    return {
      consignmentId,
      destinationCountry: endUser.destinationCountryIso,
      totalItemsCount: items.length,
      controlledItemsCount: controlledCount,
      overallGateStatus,
      itemEvaluations,
      complianceDirectives,
    };
  }
}
