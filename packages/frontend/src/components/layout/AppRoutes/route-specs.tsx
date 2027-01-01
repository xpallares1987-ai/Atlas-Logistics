/**
 * @file route-specs.tsx
 * @description Declarative route specification table mapping application URLs to
 * lazy-loaded page components and optional RBAC allowedRoles allowlists.
 * @module @atlas/frontend/components/layout/AppRoutes/route-specs
 * @see ./lazy-pages.tsx
 */

import type { ComponentType } from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "../../../contexts/AuthContext";
import {
  Login,
  DashboardModule,
  OperationsCockpitModule,
  ShipmentWorkspace360Module,
  ShipmentFilesModule,
  ShipmentFileWorkspaceModule,
  ConsolidationsModule,
  ConsolidationWorkspaceModule,
  ExceptionCenterModule,
  ControlPlaneModule,
  RateComparerContainer,
  ESGCarbonTrackerModule,
  ContainerPlannerModule,
  HumanTasklistModule,
  ProfitabilityModule,
  GlobeTrackerModule,
  DemurrageAlertsModule,
  LclConsolidationModule,
  DynamicPricingModule,
  DocumentVaultModule,
  WarehouseOpsContainer,
  SailingSchedulesModule,
  BookingManagementModule,
  PurchaseOrdersModule,
  AddressesHubModule,
  ExternalDataGovernanceModule,
  CustomsClearanceModule,
  AirCargoModule,
  IncotermsContractsModule,
  CargoClaimsModule,
  RoadFreightModule,
  TreasurySettlementsModule,
  ColdChainModule,
  CbamModule,
  CbamLedgerModule,
  RailFreightModule,
  CustomsWarehouseModule,
  WarehouseTerminalModule,
  FuelEuMaritimeModule,
  TradeFinanceModule,
  FinancialClearingModule,
  SmartContractsModule,
  OmnichannelNotificationsModule,
  WikiHubModule,
  CrossBorderUsmcaModule,
  EFirmaHubModule,
  ErpIntegrationsModule,
  AeoSecurityModule,
  CharteringLaytimeModule,
  GeneralAverageModule,
  DangerousGoodsModule,
  CargoInsuranceModule,
  BulkOperationsModule,
  EdiIntegrationModule,
  SecurityRiskResilienceModule,
  ControlTowerModule,
  InvoicingModule,
  AgentSettlementsModule,
  CustomerPortalModule,
  LinkedBookingsModule,
  PartyOnboardingModule,
  PortalVendorModule,
  PortCongestionControlModule,
  CarbonInsettingModule,
  IataOneRecordModule,
  WorkflowManagerModule,
  DrayageHaulageModule,
  SystemPanelModule,
  SettingsModule,
  PrivacyPolicy,
  TermsOfService,
  PublicTracking,
} from "./lazy-pages";

export interface AppRouteSpec {
  readonly path: string;
  readonly Component: ComponentType;
  readonly allowedRoles?: readonly string[];
}

const ROLE_CORE_STAFF = [
  "ADMIN",
  "EXECUTIVE",
  "MANAGER",
  "SALES",
  "OPERATIONS",
] as const;
/**
 * Shipment file screen: core staff plus the external parties that work on a
 * file (carrier, forwarder, trader, customs broker). The file list and detail
 * are tenant-scoped by the API, so a party only sees files of its own company.
 */
const ROLE_FILE_PARTIES = [
  ...ROLE_CORE_STAFF,
  "SUPPLIER",
  "CARRIER",
  "FORWARDER",
  "TRADER",
  "CUSTOMS_BROKER",
] as const;
const ROLE_OPS_EXEC = ["ADMIN", "EXECUTIVE", "MANAGER", "OPERATIONS"] as const;
const ROLE_COMMERCIAL = ["ADMIN", "EXECUTIVE", "MANAGER", "SALES"] as const;
const ROLE_PORTAL_DRAYAGE = [
  "ADMIN",
  "EXECUTIVE",
  "MANAGER",
  "SALES",
  "OPERATIONS",
  "CUSTOMER",
] as const;
const ROLE_CUSTOMS = [
  "ADMIN",
  "EXECUTIVE",
  "MANAGER",
  "OPERATIONS",
  "CUSTOMS_BROKER",
] as const;
// Finance and treasury screens. ACCOUNTING and MANAGEMENT are internal staff
// that the backend already grants the treasury routes to (see #344).
const ROLE_MANAGEMENT = [
  "ADMIN",
  "EXECUTIVE",
  "MANAGER",
  "ACCOUNTING",
  "MANAGEMENT",
] as const;
/**
 * Landing page for every signed-in role. Internal staff get the dashboard;
 * external parties land on their own portal, never on /unauthorized.
 */
const LandingRedirect = () => {
  const { user } = useAuth();
  if (user?.role === "CUSTOMER") return <Navigate to="/portal" replace />;
  if (
    user?.role === "CARRIER" ||
    user?.role === "FORWARDER" ||
    user?.role === "SUPPLIER" ||
    user?.role === "TRADER" ||
    user?.role === "CUSTOMS_BROKER"
  ) {
    return <Navigate to="/files" replace />;
  }
  return <DashboardModule />;
};
const ROLE_OPS_MANAGER = ["ADMIN", "MANAGER", "OPERATIONS"] as const;
const ROLE_MGR_OPS_EXEC = [
  "ADMIN",
  "MANAGER",
  "OPERATIONS",
  "EXECUTIVE",
] as const;
const ROLE_FULL_STAFF = [
  "ADMIN",
  "MANAGER",
  "OPERATIONS",
  "EXECUTIVE",
  "SALES",
] as const;
const ROLE_FLEET_OPS = [
  "ADMIN",
  "MANAGER",
  "OPERATIONS",
  "EXECUTIVE",
  "DRIVER",
] as const;
const ROLE_ALL_INTERNAL_AND_CLIENT = [
  "ADMIN",
  "MANAGER",
  "OPERATIONS",
  "EXECUTIVE",
  "SALES",
  "CUSTOMER",
] as const;
const ROLE_ADMIN_MANAGER = ["ADMIN", "MANAGER"] as const;
const ROLE_ADMIN_CUSTOMER = ["ADMIN", "CUSTOMER"] as const;
const ROLE_SYSTEM_ADMIN_OPS = [
  "ADMIN",
  "MANAGER",
  "EXECUTIVE",
  "OPERATIONS",
] as const;

export const APP_ROUTE_SPECS: readonly AppRouteSpec[] = [
  { path: "/login", Component: Login },
  {
    path: "/",
    Component: LandingRedirect,
    allowedRoles: [
      ...ROLE_FILE_PARTIES,
      "CUSTOMER",
      "ACCOUNTING",
      "MANAGEMENT",
    ] as const,
  },
  {
    path: "/cockpit",
    Component: OperationsCockpitModule,
    allowedRoles: ROLE_CORE_STAFF,
  },
  {
    path: "/my-work",
    Component: OperationsCockpitModule,
    allowedRoles: ROLE_CORE_STAFF,
  },
  {
    path: "/shipment-360",
    Component: ShipmentWorkspace360Module,
    allowedRoles: ROLE_CORE_STAFF,
  },
  {
    path: "/files",
    Component: ShipmentFilesModule,
    allowedRoles: ROLE_FILE_PARTIES,
  },
  {
    path: "/alta",
    Component: PartyOnboardingModule,
    allowedRoles: ROLE_FILE_PARTIES,
  },
  {
    path: "/reservas",
    Component: LinkedBookingsModule,
    allowedRoles: ROLE_FILE_PARTIES,
  },
  {
    path: "/files/:id",
    Component: ShipmentFileWorkspaceModule,
    allowedRoles: ROLE_FILE_PARTIES,
  },
  {
    path: "/consolidations",
    Component: ConsolidationsModule,
    allowedRoles: ROLE_CORE_STAFF,
  },
  {
    path: "/consolidations/:id",
    Component: ConsolidationWorkspaceModule,
    allowedRoles: ROLE_CORE_STAFF,
  },
  {
    path: "/exceptions",
    Component: ExceptionCenterModule,
    allowedRoles: ROLE_CORE_STAFF,
  },
  {
    path: "/control-plane",
    Component: ControlPlaneModule,
    allowedRoles: ROLE_OPS_EXEC,
  },
  {
    path: "/rate-comparer",
    Component: RateComparerContainer,
    allowedRoles: ROLE_CORE_STAFF,
  },
  {
    path: "/quotes",
    Component: RateComparerContainer,
    allowedRoles: ROLE_CORE_STAFF,
  },
  {
    path: "/pricing",
    Component: DynamicPricingModule,
    allowedRoles: ROLE_COMMERCIAL,
  },
  {
    path: "/globe",
    Component: GlobeTrackerModule,
    allowedRoles: ROLE_CORE_STAFF,
  },
  {
    path: "/control-tower",
    Component: ControlTowerModule,
    allowedRoles: ROLE_CORE_STAFF,
  },
  {
    path: "/schedules",
    Component: SailingSchedulesModule,
    allowedRoles: ROLE_CORE_STAFF,
  },
  {
    path: "/bookings",
    Component: BookingManagementModule,
    allowedRoles: ROLE_CORE_STAFF,
  },
  {
    path: "/purchase-orders",
    Component: PurchaseOrdersModule,
    allowedRoles: ROLE_PORTAL_DRAYAGE,
  },
  {
    path: "/addresses",
    Component: AddressesHubModule,
    allowedRoles: ROLE_PORTAL_DRAYAGE,
  },
  {
    path: "/external-data",
    Component: ExternalDataGovernanceModule,
    allowedRoles: ROLE_CUSTOMS,
  },
  {
    path: "/invoices",
    Component: InvoicingModule,
    allowedRoles: ROLE_MANAGEMENT,
  },
  {
    path: "/settlements",
    Component: AgentSettlementsModule,
    allowedRoles: ROLE_MANAGEMENT,
  },
  {
    path: "/financial-clearing",
    Component: FinancialClearingModule,
    allowedRoles: ROLE_MANAGEMENT,
  },
  {
    path: "/customs",
    Component: CustomsClearanceModule,
    allowedRoles: ROLE_OPS_MANAGER,
  },
  {
    path: "/air-freight",
    Component: AirCargoModule,
    allowedRoles: ROLE_MGR_OPS_EXEC,
  },
  {
    path: "/contracts",
    Component: IncotermsContractsModule,
    allowedRoles: ROLE_FULL_STAFF,
  },
  {
    path: "/claims",
    Component: CargoClaimsModule,
    allowedRoles: ROLE_MGR_OPS_EXEC,
  },
  {
    path: "/road-freight",
    Component: RoadFreightModule,
    allowedRoles: ROLE_FLEET_OPS,
  },
  {
    path: "/treasury",
    Component: TreasurySettlementsModule,
    allowedRoles: ROLE_MGR_OPS_EXEC,
  },
  {
    path: "/cold-chain",
    Component: ColdChainModule,
    allowedRoles: ROLE_MGR_OPS_EXEC,
  },
  { path: "/cbam", Component: CbamModule, allowedRoles: ROLE_MGR_OPS_EXEC },
  {
    path: "/cbam-ledger",
    Component: CbamLedgerModule,
    allowedRoles: ROLE_MGR_OPS_EXEC,
  },
  {
    path: "/rail-freight",
    Component: RailFreightModule,
    allowedRoles: ROLE_MGR_OPS_EXEC,
  },
  {
    path: "/customs-warehouse",
    Component: CustomsWarehouseModule,
    allowedRoles: ROLE_MGR_OPS_EXEC,
  },
  {
    path: "/fueleu-maritime",
    Component: FuelEuMaritimeModule,
    allowedRoles: ROLE_MGR_OPS_EXEC,
  },
  {
    path: "/trade-finance",
    Component: TradeFinanceModule,
    allowedRoles: ROLE_MGR_OPS_EXEC,
  },
  {
    path: "/smart-contracts",
    Component: SmartContractsModule,
    allowedRoles: ROLE_MGR_OPS_EXEC,
  },
  {
    path: "/notifications",
    Component: OmnichannelNotificationsModule,
    allowedRoles: ROLE_MGR_OPS_EXEC,
  },
  {
    path: "/cross-border-usmca",
    Component: CrossBorderUsmcaModule,
    allowedRoles: ROLE_MGR_OPS_EXEC,
  },
  {
    path: "/efirma-hub",
    Component: EFirmaHubModule,
    allowedRoles: ROLE_MGR_OPS_EXEC,
  },
  {
    path: "/erp-integrations",
    Component: ErpIntegrationsModule,
    allowedRoles: ROLE_MGR_OPS_EXEC,
  },
  {
    path: "/aeo-security",
    Component: AeoSecurityModule,
    allowedRoles: ROLE_MGR_OPS_EXEC,
  },
  {
    path: "/security-risk",
    Component: SecurityRiskResilienceModule,
    allowedRoles: ROLE_ALL_INTERNAL_AND_CLIENT,
  },
  {
    path: "/chartering-laytime",
    Component: CharteringLaytimeModule,
    allowedRoles: ROLE_MGR_OPS_EXEC,
  },
  {
    path: "/port-congestion",
    Component: PortCongestionControlModule,
    allowedRoles: ROLE_FULL_STAFF,
  },
  {
    path: "/carbon-insetting",
    Component: CarbonInsettingModule,
    allowedRoles: ROLE_ALL_INTERNAL_AND_CLIENT,
  },
  {
    path: "/iata-one-record",
    Component: IataOneRecordModule,
    allowedRoles: ROLE_ALL_INTERNAL_AND_CLIENT,
  },
  {
    path: "/general-average",
    Component: GeneralAverageModule,
    allowedRoles: ROLE_MGR_OPS_EXEC,
  },
  {
    path: "/dangerous-goods",
    Component: DangerousGoodsModule,
    allowedRoles: ROLE_MGR_OPS_EXEC,
  },
  {
    path: "/cargo-insurance",
    Component: CargoInsuranceModule,
    allowedRoles: ROLE_MGR_OPS_EXEC,
  },
  {
    path: "/bulk-operations",
    Component: BulkOperationsModule,
    allowedRoles: ROLE_MGR_OPS_EXEC,
  },
  {
    path: "/edi",
    Component: EdiIntegrationModule,
    allowedRoles: ROLE_MGR_OPS_EXEC,
  },
  {
    path: "/profitability",
    Component: ProfitabilityModule,
    allowedRoles: ROLE_MANAGEMENT,
  },
  {
    path: "/esg-tracker",
    Component: ESGCarbonTrackerModule,
    allowedRoles: ROLE_OPS_EXEC,
  },
  {
    path: "/demurrage",
    Component: DemurrageAlertsModule,
    allowedRoles: ROLE_OPS_MANAGER,
  },
  {
    path: "/planner",
    Component: ContainerPlannerModule,
    allowedRoles: ROLE_OPS_MANAGER,
  },
  {
    path: "/stowage-3d",
    Component: ContainerPlannerModule,
    allowedRoles: ROLE_OPS_MANAGER,
  },
  {
    path: "/lcl",
    Component: LclConsolidationModule,
    allowedRoles: ROLE_OPS_MANAGER,
  },
  {
    path: "/warehouse",
    Component: WarehouseOpsContainer,
    allowedRoles: ROLE_OPS_MANAGER,
  },
  {
    path: "/warehouse-terminal",
    Component: WarehouseTerminalModule,
    allowedRoles: ROLE_OPS_MANAGER,
  },
  {
    path: "/tasks",
    Component: HumanTasklistModule,
    allowedRoles: ROLE_CORE_STAFF,
  },
  {
    path: "/documents",
    Component: DocumentVaultModule,
    allowedRoles: ROLE_CORE_STAFF,
  },
  {
    path: "/workflows",
    Component: WorkflowManagerModule,
    allowedRoles: ROLE_ADMIN_MANAGER,
  },
  {
    path: "/portal",
    Component: CustomerPortalModule,
    allowedRoles: ROLE_ADMIN_CUSTOMER,
  },
  { path: "/portal/vendor", Component: PortalVendorModule },
  { path: "/track/:referenceNumber?", Component: PublicTracking },
  {
    path: "/drayage",
    Component: DrayageHaulageModule,
    allowedRoles: ROLE_PORTAL_DRAYAGE,
  },
  {
    path: "/system-panel",
    Component: SystemPanelModule,
    allowedRoles: ROLE_SYSTEM_ADMIN_OPS,
  },
  { path: "/wiki", Component: WikiHubModule },
  { path: "/knowledge", Component: WikiHubModule },
  { path: "/settings", Component: SettingsModule },
  { path: "/privacy", Component: PrivacyPolicy },
  { path: "/terms", Component: TermsOfService },
];
