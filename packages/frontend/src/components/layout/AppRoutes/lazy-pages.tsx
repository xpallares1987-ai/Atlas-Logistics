/**
 * @file lazy-pages.tsx
 * @description Code-split page modules and Module Federation remote containers
 * mounted by AppRoutes. Every page is loaded with React.lazy so each route ships
 * in its own chunk; the Rate Comparer and Warehouse Ops micro-frontends fall back
 * to their workspace packages when the remote is unavailable.
 * @module @atlas/frontend/components/layout/AppRoutes/lazy-pages
 * @see ../AppRoutes.tsx
 */

import React from "react";
import { SafeRemoteLoader } from "../../mfe/SafeRemoteLoader";
import { getMfeRemoteUrl } from "../../../lib/mfe/mfe-config";
import type { MfeSharedProps } from "../../../lib/mfe/mfe-context";

export const Login = React.lazy(() => import("../../../pages/Login"));
export const DashboardModule = React.lazy(
  () => import("../../../pages/DashboardModule"),
);
export const OperationsCockpitModule = React.lazy(
  () => import("../../../pages/OperationsCockpitModule"),
);
export const ShipmentWorkspace360Module = React.lazy(
  () => import("../../../pages/ShipmentWorkspace360Module"),
);
export const ShipmentFilesModule = React.lazy(
  () => import("../../../pages/ShipmentFilesModule"),
);
export const LinkedBookingsModule = React.lazy(
  () => import("../../../pages/LinkedBookingsModule"),
);
export const PartyOnboardingModule = React.lazy(
  () => import("../../../pages/PartyOnboardingModule"),
);
export const ShipmentFileWorkspaceModule = React.lazy(
  () => import("../../../pages/ShipmentFileWorkspaceModule"),
);
export const ConsolidationsModule = React.lazy(
  () => import("../../../pages/ConsolidationsModule"),
);
export const ConsolidationWorkspaceModule = React.lazy(
  () => import("../../../pages/ConsolidationWorkspaceModule"),
);
export const ExceptionCenterModule = React.lazy(
  () => import("../../../pages/ExceptionCenterModule"),
);
export const ControlPlaneModule = React.lazy(
  () => import("../../../pages/ControlPlaneModule"),
);

const loadRemoteRates = () =>
  import("rates/RateComparer") as Promise<{
    default: React.ComponentType<MfeSharedProps>;
  }>;
const loadFallbackRates = () =>
  import("@atlas/rate-comparer") as unknown as Promise<{
    default: React.ComponentType<MfeSharedProps>;
  }>;

export const RateComparerContainer = () => (
  <SafeRemoteLoader
    moduleName="Rate Comparer"
    remoteUrl={getMfeRemoteUrl("rates")}
    remoteLoader={loadRemoteRates}
    fallbackLoader={loadFallbackRates}
  />
);

export const ESGCarbonTrackerModule = React.lazy(
  () => import("../../../pages/ESGCarbonTrackerModule"),
);
export const ContainerPlannerModule = React.lazy(
  () => import("../../../pages/ContainerPlannerModule"),
);
export const HumanTasklistModule = React.lazy(
  () => import("../../../pages/HumanTasklistModule"),
);
export const ProfitabilityModule = React.lazy(
  () => import("../../../pages/ProfitabilityModule"),
);
export const GlobeTrackerModule = React.lazy(
  () => import("../../../pages/GlobeTrackerModule"),
);
export const DemurrageAlertsModule = React.lazy(
  () => import("../../../pages/DemurrageAlertsModule"),
);
export const LclConsolidationModule = React.lazy(
  () => import("../../../pages/LclConsolidationModule"),
);
export const DynamicPricingModule = React.lazy(
  () => import("../../../pages/DynamicPricingModule"),
);
export const DocumentVaultModule = React.lazy(
  () => import("../../../pages/DocumentVaultModule"),
);
const loadRemoteWarehouse = () =>
  import("warehouse/WarehouseOps") as Promise<{
    default: React.ComponentType<MfeSharedProps>;
  }>;
const loadFallbackWarehouse = () =>
  // @ts-expect-error Optional MFE workspace dependency resolved at runtime
  import("@atlas/mfe-warehouse/src/WarehouseOps").then((m) => ({
    default: m.default,
  }));

export const WarehouseOpsContainer = () => (
  <SafeRemoteLoader
    moduleName="Warehouse Operations"
    remoteUrl={getMfeRemoteUrl("warehouse")}
    remoteLoader={loadRemoteWarehouse}
    fallbackLoader={loadFallbackWarehouse}
  />
);
export const SailingSchedulesModule = React.lazy(
  () => import("../../../pages/SailingSchedulesModule"),
);
export const BookingManagementModule = React.lazy(
  () => import("../../../pages/BookingManagementModule"),
);
export const PurchaseOrdersModule = React.lazy(
  () => import("../../../pages/PurchaseOrdersModule"),
);
export const AddressesHubModule = React.lazy(
  () => import("../../../pages/AddressesHubModule"),
);
export const ExternalDataGovernanceModule = React.lazy(
  () => import("../../../pages/ExternalDataGovernanceModule"),
);
export const CustomsClearanceModule = React.lazy(
  () => import("../../../pages/CustomsClearanceModule"),
);
export const AirCargoModule = React.lazy(
  () => import("../../../pages/AirCargoModule"),
);
export const IncotermsContractsModule = React.lazy(
  () => import("../../../pages/IncotermsContractsModule"),
);
export const CargoClaimsModule = React.lazy(
  () => import("../../../pages/CargoClaimsModule"),
);
export const RoadFreightModule = React.lazy(
  () => import("../../../pages/RoadFreightModule"),
);
export const TreasurySettlementsModule = React.lazy(
  () => import("../../../pages/TreasurySettlementsModule"),
);
export const ColdChainModule = React.lazy(
  () => import("../../../pages/ColdChainModule"),
);
export const CbamModule = React.lazy(() => import("../../../pages/CbamModule"));
export const CbamLedgerModule = React.lazy(
  () => import("../../../pages/CbamLedgerModule"),
);
export const RailFreightModule = React.lazy(
  () => import("../../../pages/RailFreightModule"),
);
export const CustomsWarehouseModule = React.lazy(
  () => import("../../../pages/CustomsWarehouseModule"),
);
export const WarehouseTerminalModule = React.lazy(
  () => import("../../../pages/WarehouseTerminalModule"),
);
export const FuelEuMaritimeModule = React.lazy(
  () => import("../../../pages/FuelEuMaritimeModule"),
);
export const TradeFinanceModule = React.lazy(
  () => import("../../../pages/TradeFinanceModule"),
);
export const FinancialClearingModule = React.lazy(
  () => import("../../../pages/FinancialClearingModule"),
);
export const SmartContractsModule = React.lazy(
  () => import("../../../pages/SmartContractsModule"),
);
export const OmnichannelNotificationsModule = React.lazy(
  () => import("../../../pages/OmnichannelNotificationsModule"),
);
export const WikiHubModule = React.lazy(
  () => import("../../../pages/WikiHubModule"),
);
export const CrossBorderUsmcaModule = React.lazy(
  () => import("../../../pages/CrossBorderUsmcaModule"),
);
export const EFirmaHubModule = React.lazy(
  () => import("../../../pages/EFirmaHubModule"),
);
export const ErpIntegrationsModule = React.lazy(
  () => import("../../../pages/ErpIntegrationsModule"),
);
export const AeoSecurityModule = React.lazy(
  () => import("../../../pages/AeoSecurityModule"),
);
export const CharteringLaytimeModule = React.lazy(
  () => import("../../../pages/CharteringLaytimeModule"),
);
export const GeneralAverageModule = React.lazy(
  () => import("../../../pages/GeneralAverageModule"),
);
export const DangerousGoodsModule = React.lazy(
  () => import("../../../pages/DangerousGoodsModule"),
);
export const CargoInsuranceModule = React.lazy(
  () => import("../../../pages/CargoInsuranceModule"),
);
export const BulkOperationsModule = React.lazy(
  () => import("../../../pages/BulkOperationsModule"),
);
export const EdiIntegrationModule = React.lazy(
  () => import("../../../pages/EdiIntegrationModule"),
);
export const SecurityRiskResilienceModule = React.lazy(
  () => import("../../../pages/SecurityRiskResilienceModule"),
);
export const ControlTowerModule = React.lazy(
  () => import("../../../pages/ControlTowerModule"),
);
export const InvoicingModule = React.lazy(
  () => import("../../../pages/InvoicingModule"),
);
export const AgentSettlementsModule = React.lazy(
  () => import("../../../pages/AgentSettlementsModule"),
);
export const CustomerPortalModule = React.lazy(
  () => import("../../../pages/CustomerPortalModule"),
);
export const PortalVendorModule = React.lazy(
  () => import("../../../pages/PortalVendorModule"),
);
export const PortCongestionControlModule = React.lazy(
  () => import("../../../pages/PortCongestionControlModule"),
);
export const CarbonInsettingModule = React.lazy(
  () => import("../../../pages/CarbonInsettingModule"),
);
export const IataOneRecordModule = React.lazy(
  () => import("../../../pages/IataOneRecordModule"),
);
export const WorkflowManagerModule = React.lazy(
  () => import("../../../pages/WorkflowManagerModule"),
);
export const DrayageHaulageModule = React.lazy(
  () => import("../../../pages/DrayageHaulageModule"),
);
export const SystemPanelModule = React.lazy(
  () => import("../../../pages/SystemPanelModule"),
);
export const SettingsModule = React.lazy(
  () => import("../../../pages/SettingsModule"),
);
export const PrivacyPolicy = React.lazy(
  () => import("../../../pages/PrivacyPolicy"),
);
export const TermsOfService = React.lazy(
  () => import("../../../pages/TermsOfService"),
);
export const PublicTracking = React.lazy(
  () => import("../../../pages/PublicTracking"),
);
