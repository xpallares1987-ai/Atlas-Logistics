/**
 * @file enterprise-groups.ts
 * @description Corporate holding group definitions, RBAC management guards, and
 * automatic holding group inference for operational addresses.
 * @module @atlas/backend/db/schema/core/enterprise-groups
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

import { normalizeAddressTypeCode } from "./address-taxonomy.js";

// ============================================================================
// 1. RBAC AUTHORIZATION & CORPORATE HOLDING DEFINITIONS
// ============================================================================

export const CORPORATE_GROUP_AUTHORIZED_ROLES = [
  "ADMIN",
  "ACCOUNTING",
  "CONTROLLING",
] as const;

export type CorporateGroupAuthorizedRole =
  (typeof CORPORATE_GROUP_AUTHORIZED_ROLES)[number];

/**
 * Checks whether a user role is authorized to view and link Corporate Groups (`companies`)
 * to registered operational addresses (`addresses`).
 * Corporate Groups are strictly restricted to Accounting, Controlling, and Admin users.
 */
export function canManageCorporateGroups(role?: string | null): boolean {
  if (!role) return false;
  return CORPORATE_GROUP_AUTHORIZED_ROLES.includes(
    role.trim().toUpperCase() as CorporateGroupAuthorizedRole,
  );
}

export interface EnterpriseCompanyGroupDefinition {
  id: string;
  name: string;
  groupCode: string;
  sector: string;
  headquartersCountry: string;
  taxId: string;
  creditLimit: number;
}

export const ENTERPRISE_COMPANY_GROUPS: readonly EnterpriseCompanyGroupDefinition[] =
  [
    {
      id: "c-1",
      name: "Noatum Logistics Enterprise Group",
      groupCode: "NOATUM-HQ",
      sector: "Global Supply Chain & Multimodal 4PL",
      headquartersCountry: "ES",
      taxId: "ES-A28219553",
      creditLimit: 2500000,
    },
    {
      id: "grp_apm_terminals",
      name: "APM Terminals",
      groupCode: "APMT",
      sector: "Port & Terminal Operations",
      headquartersCountry: "NL",
      taxId: "NL-809281721B01",
      creditLimit: 2500000,
    },
    {
      id: "grp_maersk",
      name: "A.P. Moller - Maersk",
      groupCode: "MAEU",
      sector: "Ocean Carrier & Integrated Logistics",
      headquartersCountry: "DK",
      taxId: "DK-22756214",
      creditLimit: 5000000,
    },
    {
      id: "grp_msc",
      name: "MSC Mediterranean Shipping Company",
      groupCode: "MSCU",
      sector: "Ocean Carrier & Terminal Investment",
      headquartersCountry: "CH",
      taxId: "CHE-101.545.298",
      creditLimit: 5000000,
    },
    {
      id: "grp_hapag",
      name: "Hapag-Lloyd",
      groupCode: "HLCU",
      sector: "Ocean Carrier",
      headquartersCountry: "DE",
      taxId: "DE-813960018",
      creditLimit: 4000000,
    },
    {
      id: "grp_cosco",
      name: "COSCO SHIPPING",
      groupCode: "COSU",
      sector: "Ocean Carrier & Port Terminals",
      headquartersCountry: "CN",
      taxId: "CN-91310000MA1FL1X",
      creditLimit: 4500000,
    },
    {
      id: "grp_one",
      name: "Ocean Network Express (ONE)",
      groupCode: "ONEY",
      sector: "Ocean Carrier",
      headquartersCountry: "SG",
      taxId: "SG-201718923K",
      creditLimit: 3500000,
    },
    {
      id: "grp_evergreen",
      name: "Evergreen Marine",
      groupCode: "EGLV",
      sector: "Ocean Carrier",
      headquartersCountry: "TW",
      taxId: "TW-03795504",
      creditLimit: 3500000,
    },
    {
      id: "grp_hutchison",
      name: "Hutchison Ports",
      groupCode: "HPH",
      sector: "Port & Terminal Operations",
      headquartersCountry: "HK",
      taxId: "HK-10982341",
      creditLimit: 2500000,
    },
    {
      id: "grp_noatum",
      name: "Noatum Logistics Global Forwarding",
      groupCode: "NOAT",
      sector: "Freight Forwarding & NVOCC",
      headquartersCountry: "ES",
      taxId: "ES-B84129901",
      creditLimit: 2000000,
    },
    {
      id: "grp_dsv",
      name: "DSV A/S",
      groupCode: "DSV",
      sector: "Global Freight Forwarding & Contract Logistics",
      headquartersCountry: "DK",
      taxId: "DK-58233528",
      creditLimit: 4000000,
    },
    {
      id: "grp_kuehne_nagel",
      name: "Kuehne+Nagel International AG",
      groupCode: "KNIG",
      sector: "Sea & Air Freight Forwarding",
      headquartersCountry: "CH",
      taxId: "CHE-105.986.210",
      creditLimit: 4500000,
    },
    {
      id: "grp_dhl",
      name: "DHL Global Forwarding",
      groupCode: "DHLGF",
      sector: "Global Freight Forwarding & Customs",
      headquartersCountry: "DE",
      taxId: "DE-169838187",
      creditLimit: 4500000,
    },
    {
      id: "grp_ceva",
      name: "CEVA Logistics",
      groupCode: "CEVA",
      sector: "Contract Logistics & Freight Management",
      headquartersCountry: "FR",
      taxId: "FR-64844121992",
      creditLimit: 3000000,
    },
    {
      id: "grp_lufthansa_cargo",
      name: "Lufthansa Cargo AG",
      groupCode: "LHCG",
      sector: "Air Cargo Carrier",
      headquartersCountry: "DE",
      taxId: "DE-114109549",
      creditLimit: 3500000,
    },
    {
      id: "grp_rail_cargo",
      name: "European Intermodal Rail Freight Operators",
      groupCode: "EIRF",
      sector: "Rail Freight & Intermodal Traction",
      headquartersCountry: "DE",
      taxId: "DE-812609283",
      creditLimit: 2500000,
    },
    {
      id: "grp_iberian_chem",
      name: "Iberian Chemicals & Polymers",
      groupCode: "IBCP",
      sector: "Chemical Manufacturing (BCO Customer)",
      headquartersCountry: "ES",
      taxId: "ES-A98765432",
      creditLimit: 1200000,
    },
    {
      id: "grp_sese",
      name: "Grupo Logístico Sesé",
      groupCode: "SESE",
      sector: "Road Haulage & Contract Logistics",
      headquartersCountry: "ES",
      taxId: "ES-A50612340",
      creditLimit: 900000,
    },
    {
      id: "grp_allianz",
      name: "Allianz Marine & Cargo Insurance",
      groupCode: "ALNZ",
      sector: "Marine Cargo Insurance & Underwriting",
      headquartersCountry: "DE",
      taxId: "DE-129274114",
      creditLimit: 3000000,
    },
    {
      id: "grp_customs_iberia",
      name: "Agencia Aduanera Ibérica & Brokers",
      groupCode: "AAIB",
      sector: "Customs Brokerage & Fiscal Representation",
      headquartersCountry: "ES",
      taxId: "ES-B08112233",
      creditLimit: 600000,
    },
    {
      id: "grp_euro_bco",
      name: "European Industrial & Retail Shippers",
      groupCode: "EIRS",
      sector: "Industrial & Retail Importers/Exporters",
      headquartersCountry: "DE",
      taxId: "DE-298441092",
      creditLimit: 1800000,
    },
  ] as const;

// ============================================================================
// 2. ENTERPRISE HOLDING GROUP INFERENCE
// ============================================================================

/**
 * Infers the canonical holding `companyId` for an operational address based on
 * explicit parent selection, trading partner name, or normalized address type.
 */
export function inferEnterpriseGroupId(
  companyName?: string | null,
  addressType?: string | null,
  explicitCompanyId?: string | null,
): string {
  if (
    explicitCompanyId &&
    explicitCompanyId !== "c-1" &&
    explicitCompanyId.trim() !== ""
  ) {
    return explicitCompanyId.trim();
  }
  const name = (companyName || "").toLowerCase();
  if (name.includes("apm terminal")) return "grp_apm_terminals";
  if (name.includes("maersk")) return "grp_maersk";
  if (name.includes("msc") || name.includes("mediterranean shipping"))
    return "grp_msc";
  if (name.includes("hapag")) return "grp_hapag";
  if (name.includes("cosco")) return "grp_cosco";
  if (name.includes("ocean network express") || name.startsWith("one "))
    return "grp_one";
  if (name.includes("evergreen")) return "grp_evergreen";
  if (name.includes("hutchison") || name.includes("best"))
    return "grp_hutchison";
  if (name.includes("noatum")) return "grp_noatum";
  if (name.includes("dsv")) return "grp_dsv";
  if (name.includes("kuehne") || name.includes("nagel"))
    return "grp_kuehne_nagel";
  if (name.includes("dhl")) return "grp_dhl";
  if (name.includes("ceva")) return "grp_ceva";
  if (
    name.includes("lufthansa") ||
    name.includes("iag cargo") ||
    name.includes("emirates skycargo")
  )
    return "grp_lufthansa_cargo";
  if (
    name.includes("renfe") ||
    name.includes("db cargo") ||
    name.includes("medway")
  )
    return "grp_rail_cargo";
  if (name.includes("iberian chem")) return "grp_iberian_chem";
  if (
    name.includes("sesé") ||
    name.includes("sese") ||
    name.includes("transports portuaris") ||
    name.includes("transportes")
  )
    return "grp_sese";
  if (
    name.includes("allianz") ||
    name.includes("lloyd's") ||
    name.includes("generali")
  )
    return "grp_allianz";
  if (
    name.includes("aduan") ||
    name.includes("customs") ||
    name.includes("broker")
  )
    return "grp_customs_iberia";

  const code = normalizeAddressTypeCode(addressType);
  if (code === "MCC" || (code as string) === "CUS")
    return explicitCompanyId || "grp_euro_bco";
  if (code === "CBA" || (code as string) === "CB") return "grp_customs_iberia";
  if (code === "OHA" || code === "DHA" || (code as string) === "HAU")
    return "grp_sese";
  if (code === "INS") return "grp_allianz";
  if (code === "ACA") return "grp_lufthansa_cargo";
  if (code === "RCA" || code === "RST") return "grp_rail_cargo";
  if (code === "FFC" || (code as string) === "FW") return "grp_noatum";
  if (
    code === "SPT" ||
    code === "OIC" ||
    code === "DIC" ||
    (code as string) === "TRM"
  )
    return "grp_apm_terminals";
  return explicitCompanyId || "c-1";
}
