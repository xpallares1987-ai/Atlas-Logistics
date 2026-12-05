/**
 * @file engine-domain-links.ts
 * @description Canonical metadata and deep-link route builders for all 24 sovereign
 * Atlas Logistics calculation engines persisted in `engine_evaluations` (ADR 0077).
 * Provides uniform URL query-parameter hydration helpers (`?tab=` and `?shipmentId=`)
 * safe in both browser Router contexts and headless Vitest environments.
 * @module @atlas/frontend/utils/engine-domain-links
 * @see {@link docs/adr/0077-unified-engine-evaluation-persistence-and-live-entity-binding.md}
 */

export interface EngineDomainRouteMeta {
  label: string;
  wave: 1 | 2 | 3;
  route: string;
  tab: string;
}

export const ENGINE_DOMAIN_LINK_MAP: Record<string, EngineDomainRouteMeta> = {
  FTZ_OPTIMIZER: {
    label: "FTZ Inverted Tariff Optimizer",
    wave: 1,
    route: "/customs-warehouse",
    tab: "FTZ_OPTIMIZER",
  },
  CUSTOMS_VALUATION: {
    label: "Customs Valuation & Transfer Pricing",
    wave: 1,
    route: "/customs",
    tab: "valuation",
  },
  CUSTOMS_PCA: {
    label: "Customs Post-Clearance Audit (PCA)",
    wave: 1,
    route: "/customs",
    tab: "pca",
  },
  TRANSIT_GUARANTEE: {
    label: "Customs Transit Guarantee Monitor",
    wave: 1,
    route: "/customs",
    tab: "guarantee",
  },
  FMC_DEMURRAGE: {
    label: "FMC § 541 Demurrage Arbitrator",
    wave: 1,
    route: "/demurrage",
    tab: "FMC_ARBITRATOR",
  },
  DEMURRAGE_OCR: {
    label: "Demurrage OCR Invoice Auditor",
    wave: 1,
    route: "/demurrage",
    tab: "OCR_DISPUTE_AUDITOR",
  },
  DRY_PORT_ALLOCATOR: {
    label: "Dry Port Intermodal Slot Allocator",
    wave: 2,
    route: "/rail-freight",
    tab: "DRY_PORT_SLOTS",
  },
  CIM_SMGS: {
    label: "Cross-Border Rail CIM/SMGS",
    wave: 2,
    route: "/rail-freight",
    tab: "CIM_SMGS_CONSIGNMENT",
  },
  RAIL_GAUGE_AXLE: {
    label: "Rail Wheelset Gauge & Axle Load",
    wave: 2,
    route: "/rail-freight",
    tab: "GAUGE_AXLE_DISPATCH",
  },
  INLAND_BARGE: {
    label: "Inland Waterway Barge Dispatch",
    wave: 2,
    route: "/rail-freight",
    tab: "INLAND_BARGE",
  },
  PORT_CALL_JIT: {
    label: "Port Call JIT Optimization",
    wave: 2,
    route: "/port-congestion",
    tab: "PORT_CALL_JIT",
  },
  FEEDER_STOWAGE: {
    label: "Feeder Stowage & Lashing",
    wave: 2,
    route: "/planner",
    tab: "FEEDER_LASHING",
  },
  CROSSDOCK_CFS: {
    label: "Cross-Dock CFS Deconsolidation",
    wave: 2,
    route: "/warehouse",
    tab: "crossdock",
  },
  IN_BOND_TRANSIT: {
    label: "Bonded CFS In-Bond Transit",
    wave: 2,
    route: "/customs-warehouse",
    tab: "IN_BOND_TRANSIT",
  },
  CARBON_INSETTING_GLEC: {
    label: "GLEC v3 Scope 3 Carbon Insetting",
    wave: 3,
    route: "/carbon-insetting",
    tab: "GLEC_SCOPE3_ENGINE",
  },
  REEFER_COLD_TREATMENT: {
    label: "Reefer Cold Treatment & Phytosanitary",
    wave: 3,
    route: "/cold-chain",
    tab: "COLD_TREATMENT",
  },
  MARINE_POLLUTANT_SPILL: {
    label: "DG Marine Pollutant POLREP & Spill",
    wave: 3,
    route: "/dangerous-goods",
    tab: "marine_pollutant_spill",
  },
  AIR_ULD_DISPATCH: {
    label: "Air Freight ULD Contour & Deck Dispatch",
    wave: 3,
    route: "/air-freight",
    tab: "uld_dispatch",
  },
  LIQUID_BULK_ULLAGE: {
    label: "Pipeline & Liquid Bulk GSV Ullage",
    wave: 3,
    route: "/bulk-operations",
    tab: "liquid_telemetry",
  },
  DUAL_USE_CONTROL: {
    label: "Dual-Use & Military Export Control",
    wave: 3,
    route: "/aeo-security",
    tab: "DUAL_USE_EXPORT",
  },
  SPOT_MARKETPLACE: {
    label: "Multimodal Spot Marketplace Engine",
    wave: 3,
    route: "/control-tower",
    tab: "spot",
  },
  EDI_RECONCILIATION: {
    label: "EDI 310/214 Carrier Reconciliation",
    wave: 3,
    route: "/edi",
    tab: "RECONCILIATION",
  },
  DG_SEGREGATION: {
    label: "ADR/IMDG/IATA DG Segregation Audit",
    wave: 3,
    route: "/dangerous-goods",
    tab: "stowage_checker",
  },
  MOBILITY_PACKAGE: {
    label: "EU Mobility Package I Compliance",
    wave: 3,
    route: "/road-freight",
    tab: "MOBILITY_PACKAGE",
  },
};

export function getEngineDomainMeta(
  engineDomain: string,
): EngineDomainRouteMeta | null {
  return ENGINE_DOMAIN_LINK_MAP[engineDomain] ?? null;
}

export function buildEngineModuleHref(
  engineDomain: string,
  shipmentId?: string | null,
): string | null {
  const meta = getEngineDomainMeta(engineDomain);
  if (!meta) return null;
  const params = new URLSearchParams();
  if (meta.tab) {
    params.set("tab", meta.tab);
  }
  if (shipmentId) {
    params.set("shipmentId", shipmentId);
  }
  const qs = params.toString();
  return qs ? `${meta.route}?${qs}` : meta.route;
}

export function getInitialUrlParam(paramName: string): string | null {
  if (typeof window === "undefined") return null;
  const val = new URLSearchParams(window.location.search).get(paramName);
  return val && val.trim().length > 0 ? val.trim() : null;
}

export function getInitialUrlTab<T extends string>(
  validTabs: readonly T[],
  fallback: T,
  paramName = "tab",
): T {
  const candidate = getInitialUrlParam(paramName);
  if (!candidate) return fallback;
  return validTabs.includes(candidate as T) ? (candidate as T) : fallback;
}
