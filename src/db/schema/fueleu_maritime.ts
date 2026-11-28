import { sqliteTable, text, real, integer } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
import { shipments } from "./operations.js";
import { companies } from "./core.js";
import { invoices, invoiceItems } from "./finance.js";

// 1. Catálogo de Combustibles Marítimos & Factores Well-to-Wake (Reg. UE 2023/1805 Anexo II)
export const marineFuels = sqliteTable("marine_fuels", {
  id: text("id").primaryKey(),
  fuelCode: text("fuel_code").notNull().unique(), // ej. FOSSIL_VLSFO, E_METHANOL_RFNBO
  fuelName: text("fuel_name").notNull(),
  fuelCategory: text("fuel_category", {
    enum: [
      "FOSSIL_LIQUID",
      "FOSSIL_GAS_LNG",
      "BIOFUEL",
      "RFNBO_E_FUEL",
      "ELECTRICITY_OPS",
    ],
  }).notNull(),
  lowerCalorificValueMjPerGram: real(
    "lower_calorific_value_mj_per_gram",
  ).notNull(), // LCV en MJ/g (ej. 0.0410 para VLSFO)
  wttFactorGco2eqPerMj: real("wtt_factor_gco2eq_per_mj").notNull(), // Well-to-Tank
  ttwFactorGco2eqPerMj: real("ttw_factor_gco2eq_per_mj").notNull(), // Tank-to-Wake
  totalWtwFactorGco2eqPerMj: real("total_wtw_factor_gco2eq_per_mj").notNull(), // Well-to-Wake total
  methaneSlipPercent: real("methane_slip_percent").notNull().default(0.0), // % fuga metano para motores de gas
  averageMarketPriceUsdPerTonne: real(
    "average_market_price_usd_per_tonne",
  ).notNull(),
  isRfnboCompliant: integer("is_rfnbo_compliant", { mode: "boolean" })
    .notNull()
    .default(false),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

// 2. Flota de Buques Mercantes & Equipamiento Tecnológico
export const marineVessels = sqliteTable("marine_vessels", {
  id: text("id").primaryKey(),
  imoNumber: text("imo_number").notNull().unique(), // ej. 9811012
  vesselName: text("vessel_name").notNull(),
  vesselType: text("vessel_type", {
    enum: [
      "CONTAINER_SHIP",
      "BULK_CARRIER",
      "GENERAL_CARGO",
      "OIL_CHEMICAL_TANKER",
      "RO_RO_CARGO",
    ],
  }).notNull(),
  flagState: text("flag_state").notNull(),
  grossTonnageGt: integer("gross_tonnage_gt").notNull(), // arqueo bruto (>= 5.000 GT ámbito FuelEU)
  deadweightTonnageDwt: real("deadweight_tonnage_dwt").notNull(),
  teuCapacity: integer("teu_capacity"),
  mainEngineType: text("main_engine_type", {
    enum: [
      "TWO_STROKE_SLOW_SPEED_DIESEL",
      "FOUR_STROKE_MEDIUM_SPEED_DIESEL",
      "DUAL_FUEL_LNG_OTTO",
      "DUAL_FUEL_METHANOL",
      "ZERO_EMISSION_ELECTRIC",
    ],
  }).notNull(),
  hasOpsConnectionInstalled: integer("has_ops_connection_installed", {
    mode: "boolean",
  })
    .notNull()
    .default(false),
  operatingShippingLine: text("operating_shipping_line").notNull(),
  docHolderCompany: text("doc_holder_company").notNull(), // Document of Compliance holder
  classificationSociety: text("classification_society").notNull(), // ej. DNV, Bureau Veritas
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

// 3. Travesías Marítimas, Consumo de Bunker & Emisiones (THETIS-MRV / EU ETS)
export const marineVoyages = sqliteTable("marine_voyages", {
  id: text("id").primaryKey(),
  voyageReferenceNumber: text("voyage_reference_number").notNull().unique(), // ej. VOY-2026-MED-0412
  vesselId: text("vessel_id")
    .notNull()
    .references(() => marineVessels.id),
  departurePortLocode: text("departure_port_locode").notNull(), // ej. ESBCN (Barcelona)
  departurePortName: text("departure_port_name").notNull(),
  arrivalPortLocode: text("arrival_port_locode").notNull(), // ej. ITGOA (Génova) o USNYC
  arrivalPortName: text("arrival_port_name").notNull(),
  geographicScope: text("geographic_scope", {
    enum: ["INTRA_EU_100", "EXTRA_EU_50", "BERTH_PORT_EU_100"],
  }).notNull(),
  distanceNauticalMiles: real("distance_nautical_miles").notNull(),
  departureDate: text("departure_date").notNull(),
  arrivalDate: text("arrival_date").notNull(),
  navigationHours: real("navigation_hours").notNull(),
  berthHours: real("berth_hours").notNull().default(0.0),
  fuelId: text("fuel_id")
    .notNull()
    .references(() => marineFuels.id),
  fuelConsumedTonnes: real("fuel_consumed_tonnes").notNull(),
  opsElectricityConsumedKwh: real("ops_electricity_consumed_kwh")
    .notNull()
    .default(0.0),
  totalEnergyConsumedMj: real("total_energy_consumed_mj").notNull(),
  calculatedGhgIntensityGco2eqPerMj: real(
    "calculated_ghg_intensity_gco2eq_per_mj",
  ).notNull(),
  co2EmissionsTonnes: real("co2_emissions_tonnes").notNull(),
  ch4EmissionsTonnes: real("ch4_emissions_tonnes").notNull().default(0.0),
  n2oEmissionsTonnes: real("n2o_emissions_tonnes").notNull().default(0.0),
  totalGhgEmissionsScopeTco2eq: real(
    "total_ghg_emissions_scope_tco2eq",
  ).notNull(),
  etsApplicableScopeEmissionsTco2eq: real(
    "ets_applicable_scope_emissions_tco2eq",
  ).notNull(),
  carriedTeuCount: integer("carried_teu_count").notNull().default(0),
  status: text("status", {
    enum: ["PLANNED", "UNDERWAY", "COMPLETED_VERIFIED", "AUDITED_THETIS"],
  })
    .notNull()
    .default("COMPLETED_VERIFIED"),
  leadAuditorVerifier: text("lead_auditor_verifier").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

// 4. Balances Anuales de Cumplimiento FuelEU por Buque (Compliance Accounts)
export const fuelEuComplianceAccounts = sqliteTable(
  "fuel_eu_compliance_accounts",
  {
    id: text("id").primaryKey(),
    vesselId: text("vessel_id")
      .notNull()
      .references(() => marineVessels.id),
    reportingYear: integer("reporting_year").notNull(), // ej. 2025, 2026
    targetGhgIntensityGco2eqPerMj: real(
      "target_ghg_intensity_gco2eq_per_mj",
    ).notNull(), // 89.3368 para 2025 (-2%)
    actualAttainedGhgIntensityGco2eqPerMj: real(
      "actual_attained_ghg_intensity_gco2eq_per_mj",
    ).notNull(),
    totalAnnualEnergyMj: real("total_annual_energy_mj").notNull(),
    complianceBalanceGco2eq: real("compliance_balance_gco2eq").notNull(), // Positivo = Superávit, Negativo = Déficit
    complianceStatus: text("compliance_status", {
      enum: ["SURPLUS", "DEFICIT", "BALANCED_BY_POOL", "PENALTY_PAID"],
    })
      .notNull()
      .default("SURPLUS"),
    calculatedFuelEuPenaltyEur: real("calculated_fuel_eu_penalty_eur")
      .notNull()
      .default(0.0),
    bankedSurplusTransferredNextYearGco2eq: real(
      "banked_surplus_transferred_next_year_gco2eq",
    )
      .notNull()
      .default(0.0),
    borrowedDeficitFromNextYearGco2eq: real(
      "borrowed_deficit_from_next_year_gco2eq",
    )
      .notNull()
      .default(0.0),
    poolId: text("pool_id"),
    verifierAccreditationNumber: text(
      "verifier_accreditation_number",
    ).notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
);

// 5. Agrupaciones de Cumplimiento de Flota (FuelEU Pools - Art. 21)
export const fuelEuPools = sqliteTable("fuel_eu_pools", {
  id: text("id").primaryKey(),
  poolCode: text("pool_code").notNull().unique(), // ej. POOL-2025-ATLAS-GREEN
  poolName: text("pool_name").notNull(),
  reportingYear: integer("reporting_year").notNull(),
  managingOperatorName: text("managing_operator_name").notNull(),
  totalEnrolledVesselsCount: integer("total_enrolled_vessels_count").notNull(),
  consolidatedNetComplianceBalanceGco2eq: real(
    "consolidated_net_compliance_balance_gco2eq",
  ).notNull(),
  isPoolCompliantZeroPenalty: integer("is_pool_compliant_zero_penalty", {
    mode: "boolean",
  })
    .notNull()
    .default(true),
  status: text("status", {
    enum: ["DRAFT", "REGISTERED_EMSA", "FINAL_SETTLED"],
  })
    .notNull()
    .default("REGISTERED_EMSA"),
  remarks: text("remarks"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

// 6. Tokens de Insetting Criptográfico (Book-and-Claim Mass Balance - RED II / ISCC-EU)
export const carbonInsettingTokens = sqliteTable("carbon_insetting_tokens", {
  id: text("id").primaryKey(),
  tokenReference: text("token_reference").notNull().unique(), // ej. INS-2026-BIO-001
  fuelId: text("fuel_id")
    .notNull()
    .references(() => marineFuels.id),
  fuelType: text("fuel_type").notNull(), // B100_BIODIESEL, BIO_LNG, E_METHANOL_RFNBO, HVO100
  bunkerPortLocode: text("bunker_port_locode").notNull(), // ej. ESBCN, NLRTM
  bunkerLocationName: text("bunker_location_name").notNull(),
  bdnReference: text("bdn_reference").notNull(), // Bunker Delivery Note ref ej. BDN-BCN-2026-8812
  isccCertificateNumber: text("iscc_certificate_number").notNull(), // ej. ISCC-EU-Cert-DE105-829104
  sustainabilityRegistry: text("sustainability_registry").notNull(), // ej. ISCC_EU, REDCERT, RSB
  registryUrl: text("registry_url"),
  supplierCompanyName: text("supplier_company_name").notNull(), // ej. Repsol Marine Decarb / Maersk Green Bunker
  totalVolumeMetricTonnes: real("total_volume_metric_tonnes").notNull(),
  totalEnergyMj: real("total_energy_mj").notNull(),
  availableEnergyMj: real("available_energy_mj").notNull(),
  baselineGhgIntensityGco2eqPerMj: real("baseline_ghg_intensity_gco2eq_per_mj")
    .notNull()
    .default(91.16),
  certifiedGhgIntensityGco2eqPerMj: real(
    "certified_ghg_intensity_gco2eq_per_mj",
  ).notNull(),
  ghgSavingPercent: real("ghg_saving_percent").notNull(), // ej. 85.0%
  ghgAbatementTco2eqPerTonne: real("ghg_abatement_tco2eq_per_tonne").notNull(),
  unitPriceEurPerMj: real("unit_price_eur_per_mj").notNull(),
  status: text("status", {
    enum: ["AVAILABLE", "PARTIALLY_ALLOCATED", "FULLY_RETIRED", "REVOKED"],
  })
    .notNull()
    .default("AVAILABLE"),
  digitalSealHash: text("digital_seal_hash").notNull(), // SHA-256 genesis seal of the BDN & certification
  createdAt: text("created_at")
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at")
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`),
});

// 7. Asignaciones y Retiros de Insetting (Allocation & Retirement Ledger - Scope 3)
export const carbonInsettingAllocations = sqliteTable(
  "carbon_insetting_allocations",
  {
    id: text("id").primaryKey(),
    allocationReference: text("allocation_reference").notNull().unique(), // ej. ALLOC-2026-0912
    tokenId: text("token_id")
      .notNull()
      .references(() => carbonInsettingTokens.id),
    shipmentId: text("shipment_id").references(() => shipments.id), // Vinculación a expedición (ej. sh_demo_01)
    beneficiaryCompanyId: text("beneficiary_company_id").references(
      () => companies.id,
    ),
    beneficiaryName: text("beneficiary_name").notNull(),
    transportMode: text("transport_mode", {
      enum: [
        "MARITIME_OCEAN",
        "MARITIME_SHORT_SEA",
        "INLAND_WATERWAYS",
        "ROAD_FREIGHT",
        "RAIL_FREIGHT",
      ],
    })
      .notNull()
      .default("MARITIME_OCEAN"),
    allocatedEnergyMj: real("allocated_energy_mj").notNull(),
    equivalentFuelVolumeTonnes: real("equivalent_fuel_volume_tonnes").notNull(),
    abatedGhgTco2eq: real("abated_ghg_tco2eq").notNull(),
    costEur: real("cost_eur").notNull(),
    certificateCode: text("certificate_code").notNull().unique(), // ej. CERT-INS-2026-7788
    verificationQrUrl: text("verification_qr_url").notNull(),
    previousBlockHash: text("previous_block_hash").notNull(), // Blockchain-like hash linkage
    blockHashSha256: text("block_hash_sha256").notNull(),
    status: text("status", {
      enum: ["ALLOCATED", "CLAIMED_RETIRED", "AUDITED_VERIFIED"],
    })
      .notNull()
      .default("CLAIMED_RETIRED"),
    leadAuditorVerifier: text("lead_auditor_verifier")
      .notNull()
      .default("Bureau Veritas / DNV Maritime"),
    allocatedAt: text("allocated_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
);

// 8. Libro Mayor de Penalizaciones y Liquidaciones FuelEU (Art. 23 - 2.400 € / tVLSFOeq)
export const fuelEuPenaltiesLedger = sqliteTable("fuel_eu_penalties_ledger", {
  id: text("id").primaryKey(),
  settlementReference: text("settlement_reference").notNull().unique(), // ej. PEN-2026-0041
  vesselId: text("vessel_id")
    .notNull()
    .references(() => marineVessels.id),
  reportingYear: integer("reporting_year").notNull(),
  complianceDeficitGco2eq: real("compliance_deficit_gco2eq").notNull(), // Déficit en gramos CO2eq
  vlsfoEquivalentEnergyDeficitMj: real(
    "vlsfo_equivalent_energy_deficit_mj",
  ).notNull(),
  vlsfoEquivalentDeficitTonnes: real(
    "vlsfo_equivalent_deficit_tonnes",
  ).notNull(),
  statutoryPenaltyRateEurPerTonne: real("statutory_penalty_rate_eur_per_tonne")
    .notNull()
    .default(2400.0), // 2.400 EUR / tonelada
  penaltyMultiplierConsecutiveYears: real(
    "penalty_multiplier_consecutive_years",
  )
    .notNull()
    .default(1.0),
  totalPenaltyPayableEur: real("total_penalty_payable_eur").notNull(),
  poolOffsetId: text("pool_offset_id").references(() => fuelEuPools.id),
  offsetAmountEur: real("offset_amount_eur").notNull().default(0.0),
  netPayableEur: real("net_payable_eur").notNull(),
  paymentStatus: text("payment_status", {
    enum: [
      "CALCULATED_PENDING",
      "POOL_COMPENSATED",
      "PAID_TO_EU_FUND",
      "DISPUTED_AUDIT",
    ],
  })
    .notNull()
    .default("CALCULATED_PENDING"),
  euFundTreasuryAccount: text("eu_fund_treasury_account")
    .notNull()
    .default("EU-INNOVATION-FUND-FUELEU-ESCROW"),
  bankingTransmissionId: text("banking_transmission_id"),
  settledAt: text("settled_at")
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`),
  createdAt: text("created_at")
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`),
});

// 9. Recargos Dinámicos Green BAF (Bunker Adjustment Factor & EU ETS Container Surcharges)
export const greenBafSurcharges = sqliteTable("green_baf_surcharges", {
  id: text("id").primaryKey(),
  shipmentId: text("shipment_id")
    .notNull()
    .references(() => shipments.id),
  voyageId: text("voyage_id")
    .notNull()
    .references(() => marineVoyages.id),
  bblNumber: text("bbl_number"), // ej. BK-2026-67116
  teuCount: real("teu_count").notNull().default(1.0),
  containerCount40Ft: real("container_count_40ft").notNull().default(0.0),
  etsPhaseInRate: real("ets_phase_in_rate").notNull().default(1.0),
  euaPriceEurPerTonne: real("eua_price_eur_per_tonne").notNull().default(75.0),
  etsImpactPerTeuEur: real("ets_impact_per_teu_eur").notNull(),
  fueleuImpactPerTeuEur: real("fueleu_impact_per_teu_eur").notNull(),
  totalGreenBafPerTeuEur: real("total_green_baf_per_teu_eur").notNull(),
  totalSurchargeEur: real("total_surcharge_eur").notNull(),
  invoiceId: text("invoice_id").references(() => invoices.id),
  invoiceItemId: text("invoice_item_id").references(() => invoiceItems.id),
  settlementStatus: text("settlement_status", {
    enum: ["CALCULATED_PENDING", "INVOICED_SETTLED", "DISPUTED", "CANCELLED"],
  })
    .notNull()
    .default("CALCULATED_PENDING"),
  auditReference: text("audit_reference").notNull().unique(), // ej. ETS-SETTLE-2026-DEMO01
  settledAt: text("settled_at"),
  createdAt: text("created_at")
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at")
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`),
});

// 10. Cuentas del Registro de la Unión (MOHA - Maritime Operator Holding Accounts)
export const unionRegistryAccounts = sqliteTable("union_registry_accounts", {
  id: text("id").primaryKey(),
  accountIdentifier: text("account_identifier").notNull().unique(), // ej. EU-100-7412-0-88-MOHA-ES
  accountType: text("account_type", {
    enum: [
      "MARITIME_OPERATOR_HOLDING_ACCOUNT",
      "NATIONAL_HOLDING_ACCOUNT",
      "SURRENDER_ACCOUNT",
    ],
  })
    .notNull()
    .default("MARITIME_OPERATOR_HOLDING_ACCOUNT"),
  operatorCompanyId: text("operator_company_id")
    .notNull()
    .references(() => companies.id),
  administeringMemberState: text("administering_member_state").notNull(), // ej. ES, FR, DE
  administeringAuthorityName: text("administering_authority_name")
    .notNull()
    .default("Oficina Española del Cambio Climático (MITECO)"),
  authorizedRepresentativeName: text(
    "authorized_representative_name",
  ).notNull(),
  authorizedRepresentativeEmail: text(
    "authorized_representative_email",
  ).notNull(),
  euaActiveBalanceTonnes: real("eua_active_balance_tonnes")
    .notNull()
    .default(0.0),
  euaReservedBalanceTonnes: real("eua_reserved_balance_tonnes")
    .notNull()
    .default(0.0),
  euaSurrenderedTotalTonnes: real("eua_surrendered_total_tonnes")
    .notNull()
    .default(0.0),
  complianceStatus: text("compliance_status", {
    enum: ["COMPLIANT", "SURRENDER_PENDING", "DEFICIT_PENALTY_WARNING"],
  })
    .notNull()
    .default("COMPLIANT"),
  registryStatus: text("registry_status", {
    enum: ["ACTIVE_OPEN", "SUSPENDED", "BLOCKED"],
  })
    .notNull()
    .default("ACTIVE_OPEN"),
  createdAt: text("created_at")
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at")
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`),
});

// 11. Libro de Transacciones y Liquidaciones de Entrega EUA (URTI Ledger)
export const unionRegistryTransactions = sqliteTable(
  "union_registry_transactions",
  {
    id: text("id").primaryKey(),
    transactionReference: text("transaction_reference").notNull().unique(), // URTI (Unique Registry Transaction Identifier)
    transactionType: text("transaction_type", {
      enum: [
        "ALLOCATION_PURCHASE",
        "INTERNAL_TRANSFER",
        "SURRENDER_COMPLIANCE",
        "SURPLUS_SALE",
      ],
    }).notNull(),
    sourceAccountId: text("source_account_id")
      .notNull()
      .references(() => unionRegistryAccounts.id),
    destinationAccountId: text("destination_account_id").notNull(), // ej. EU-SURRENDER-ACCOUNT-ES
    voyageId: text("voyage_id").references(() => marineVoyages.id),
    reportingYear: integer("reporting_year").notNull(),
    euaAmountTonnes: real("eua_amount_tonnes").notNull(),
    euaUnitPriceEur: real("eua_unit_price_eur").notNull().default(75.0),
    totalFinancialValueEur: real("total_financial_value_eur").notNull(),
    executionStatus: text("execution_status", {
      enum: [
        "REQUESTED_VALIDATED",
        "EXECUTED_SETTLED",
        "REJECTED_INSUFFICIENT_FUNDS",
        "REVERSED",
      ],
    })
      .notNull()
      .default("EXECUTED_SETTLED"),
    xmlAuditDigestSha256: text("xml_audit_digest_sha256").notNull(),
    xmlPayloadContent: text("xml_payload_content"),
    settledAt: text("settled_at").notNull(),
    createdAt: text("created_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
);

export type CarbonInsettingToken = typeof carbonInsettingTokens.$inferSelect;
export type InsertCarbonInsettingToken =
  typeof carbonInsettingTokens.$inferInsert;
export type CarbonInsettingAllocation =
  typeof carbonInsettingAllocations.$inferSelect;
export type InsertCarbonInsettingAllocation =
  typeof carbonInsettingAllocations.$inferInsert;
export type FuelEuPenaltyLedger = typeof fuelEuPenaltiesLedger.$inferSelect;
export type InsertFuelEuPenaltyLedger =
  typeof fuelEuPenaltiesLedger.$inferInsert;
export type GreenBafSurcharge = typeof greenBafSurcharges.$inferSelect;
export type InsertGreenBafSurcharge = typeof greenBafSurcharges.$inferInsert;
export type UnionRegistryAccount = typeof unionRegistryAccounts.$inferSelect;
export type InsertUnionRegistryAccount =
  typeof unionRegistryAccounts.$inferInsert;
export type UnionRegistryTransaction =
  typeof unionRegistryTransactions.$inferSelect;
export type InsertUnionRegistryTransaction =
  typeof unionRegistryTransactions.$inferInsert;
