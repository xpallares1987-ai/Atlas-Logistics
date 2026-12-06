/**
 * @file rbac.ts
 * @description Enterprise RBAC role definitions, granular domain permissions,
 * and global freight forwarding alliance networks for organization seeding.
 * @module @atlas/db/seeds/organization/rbac
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

// ============================================================================
// 1. ENTERPRISE RBAC ROLES & PERMISSIONS
// ============================================================================

export const ENTERPRISE_ROLES = [
  {
    id: "role_branch_director",
    name: "Branch Director",
    description:
      "Overall station executive managing P&L, signing legal B/Ls, and approving credit limits.",
    isSystemRole: true,
  },
  {
    id: "role_ocean_operator",
    name: "Ocean Freight Specialist",
    description:
      "Maritime forwarding clerk executing FCL/LCL bookings, B/Ls, VGM filings, and container tracking.",
    isSystemRole: true,
  },
  {
    id: "role_air_dispatcher",
    name: "Air Logistics Controller",
    description:
      "Air freight clerk generating e-AWBs, flight bookings, and Cargo iQ milestone updates.",
    isSystemRole: true,
  },
  {
    id: "role_customs_declarant",
    name: "Licensed Customs Declarant",
    description:
      "AEO customs broker certified to lodge import/export DUAs, tariff classifications, and transit T1 bonds.",
    isSystemRole: true,
  },
  {
    id: "role_drayage_controller",
    name: "Intermodal Drayage Dispatcher",
    description:
      "Port cartage dispatcher assigning hauliers, tracking detention demurrage, and issuing e-CMRs.",
    isSystemRole: true,
  },
  {
    id: "role_financial_controller",
    name: "Freight Financial Controller",
    description:
      "Financial auditor managing carrier invoice reconciliation, demurrage disputes, and agent settlements.",
    isSystemRole: true,
  },
  {
    id: "role_sales_key_accounts",
    name: "Key Account Commercial Manager",
    description:
      "Client commercial executive managing freight RFQs, rate negotiations, and CRM relationships.",
    isSystemRole: true,
  },
  {
    id: "role_compliance_officer",
    name: "Trade & Environmental Compliance Officer",
    description:
      "Regulatory auditor managing EU CBAM declarations, FuelEU Maritime surplus pools, and IMDG dangerous goods.",
    isSystemRole: true,
  },
];

export const ENTERPRISE_PERMISSIONS = [
  // Operations
  {
    id: "perm_shp_create",
    code: "shipments:create_booking",
    category: "OPERATIONS",
    description: "Create multimodal booking",
  },
  {
    id: "perm_shp_confirm",
    code: "shipments:confirm_onboard",
    category: "OPERATIONS",
    description: "Confirm vessel departure & loaded on board",
  },
  {
    id: "perm_shp_cancel",
    code: "shipments:cancel",
    category: "OPERATIONS",
    description: "Cancel operational booking",
  },
  {
    id: "perm_trk_milestones",
    code: "tracking:update_milestones",
    category: "OPERATIONS",
    description: "Inject milestone updates and AIS coordinates",
  },
  {
    id: "perm_stw_approve",
    code: "stowage:approve_plan",
    category: "OPERATIONS",
    description: "Validate and approve 3D vessel stowage plan",
  },
  // Documents
  {
    id: "perm_doc_hbl",
    code: "documents:issue_hbl",
    category: "DOCUMENTS",
    description: "Draft and generate House Bill of Lading (HBL)",
  },
  {
    id: "perm_doc_obl",
    code: "documents:release_obl",
    category: "DOCUMENTS",
    description: "Release Original Bill of Lading with electronic endorsement",
  },
  {
    id: "perm_doc_ecmr",
    code: "documents:sign_ecmr",
    category: "DOCUMENTS",
    description: "Cryptographically sign e-CMR electronic consignment note",
  },
  {
    id: "perm_doc_eawb",
    code: "documents:issue_eawb",
    category: "DOCUMENTS",
    description: "Issue and transmit IATA ONE Record e-AWB",
  },
  // Customs
  {
    id: "perm_cst_submit",
    code: "customs:submit_declaration",
    category: "CUSTOMS",
    description: "Transmit official DUA/SAD customs declaration",
  },
  {
    id: "perm_cst_t1",
    code: "customs:sign_transit_t1",
    category: "CUSTOMS",
    description: "Sign bonded transit T1 document under global guarantee",
  },
  {
    id: "perm_cst_inspect",
    code: "customs:inspect_bonded_lots",
    category: "CUSTOMS",
    description: "Audit customs warehouse stock entries and fiscal lots",
  },
  // Drayage
  {
    id: "perm_dry_dispatch",
    code: "drayage:dispatch_truck",
    category: "DRAYAGE",
    description: "Dispatch drayage transport order to haulier fleet",
  },
  {
    id: "perm_dry_gate",
    code: "drayage:override_gate_pass",
    category: "DRAYAGE",
    description: "Authorize terminal pin release and gate pass override",
  },
  // Finance
  {
    id: "perm_fin_credit",
    code: "finance:approve_credit_override",
    category: "FINANCE",
    description: "Approve commercial credit limit override > €50,000",
  },
  {
    id: "perm_fin_settle",
    code: "finance:settle_agent_invoice",
    category: "FINANCE",
    description: "Approve reciprocal agent profit-share net payment",
  },
  {
    id: "perm_fin_waive",
    code: "finance:waive_demurrage_fees",
    category: "FINANCE",
    description: "Authorize waiver or dispute settlement of demurrage penalty",
  },
  {
    id: "perm_prc_rates",
    code: "pricing:edit_carrier_buy_rates",
    category: "FINANCE",
    description: "Edit carrier contract baseline buy-rates and BAF surcharges",
  },
  // Green & Compliance
  {
    id: "perm_grn_fueleu",
    code: "green:allocate_fueleu_surplus",
    category: "COMPLIANCE",
    description: "Allocate cryptographic FuelEU Maritime insetting tokens",
  },
  {
    id: "perm_grn_carbon",
    code: "green:certify_carbon_offset",
    category: "COMPLIANCE",
    description: "Issue ISO 14083 / GLEC verified carbon certificate",
  },
  {
    id: "perm_cmp_aeo",
    code: "compliance:audit_aeo",
    category: "COMPLIANCE",
    description: "Audit 7-point container inspection and AEO seal registry",
  },
  {
    id: "perm_cmp_imdg",
    code: "compliance:approve_imdg",
    category: "COMPLIANCE",
    description: "Validate IMDG hazmat segregation certificate",
  },
  // Administration
  {
    id: "perm_adm_station",
    code: "organization:manage_stations",
    category: "ADMIN",
    description: "Create and configure global branch offices & cost centers",
  },
  {
    id: "perm_adm_users",
    code: "organization:manage_users",
    category: "ADMIN",
    description: "Assign staff to stations, departments, and security roles",
  },
];

// ============================================================================
// 2. GLOBAL AGENT ALLIANCES
// ============================================================================

export const FORWARDING_NETWORKS = [
  {
    id: "net_fiata",
    networkCode: "FIATA",
    name: "International Federation of Freight Forwarders Associations",
    secretarialBody: "FIATA Secretariat, Geneva, Switzerland",
    financialProtectionCoverageUsd: 250000,
    arbitrationJurisdiction: "Geneva / ICC International Court",
  },
  {
    id: "net_wca",
    networkCode: "WCA",
    name: "WCA Inter Global Freight Forwarding Network",
    secretarialBody: "WCAworld Headquarters, Fort Lauderdale / Bangkok",
    financialProtectionCoverageUsd: 150000,
    arbitrationJurisdiction:
      "Singapore International Arbitration Centre (SIAC)",
  },
  {
    id: "net_c5c",
    networkCode: "C5C",
    name: "Connecting 5 Continents Global Forwarding Alliance",
    secretarialBody: "C5C Alliance Management, Frankfurt, Germany",
    financialProtectionCoverageUsd: 100000,
    arbitrationJurisdiction: "Frankfurt am Main / DIS Rules",
  },
];
