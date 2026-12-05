/**
 * @file AppRoutes.tsx
 * @description Application route table: maps every URL to its lazily loaded page
 * module behind role-based ProtectedRoute guards. Page modules live in
 * ./AppRoutes/lazy-pages.tsx and the error boundary in ./AppRoutes/ErrorBoundary.tsx.
 * @module @atlas/frontend/components/layout/AppRoutes
 * @see ./AppRoutes/lazy-pages.tsx
 */

import { Suspense } from "react";
import { Routes, Route } from "react-router-dom";
import { ProtectedRoute } from "../ProtectedRoute";
import { RouteErrorBoundary } from "./AppRoutes/ErrorBoundary";
import {
  Login,
  DashboardModule,
  OperationsCockpitModule,
  ShipmentWorkspace360Module,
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
} from "./AppRoutes/lazy-pages";

export const AppRoutes = () => {
  return (
    <RouteErrorBoundary>
      <Suspense
        fallback={
          <div className="p-4 md:p-8 max-w-[1600px] mx-auto min-h-[calc(100vh-4rem)] flex flex-col gap-6 w-full animate-pulse">
            <div className="w-64 h-10 bg-slate-800/60 rounded-xl" />
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
              <div className="h-28 bg-slate-900/60 border border-slate-800/80 rounded-2xl" />
              <div className="h-28 bg-slate-900/60 border border-slate-800/80 rounded-2xl" />
              <div className="h-28 bg-slate-900/60 border border-slate-800/80 rounded-2xl" />
              <div className="h-28 bg-slate-900/60 border border-slate-800/80 rounded-2xl" />
            </div>
            <div className="h-[450px] bg-slate-900/50 border border-slate-800/80 rounded-2xl" />
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="h-[400px] bg-slate-900/50 border border-slate-800/80 rounded-2xl" />
              <div className="h-[400px] bg-slate-900/50 border border-slate-800/80 rounded-2xl" />
            </div>
          </div>
        }
      >
        <Routes>
          {/* Public Route */}
          <Route path="/login" element={<Login />} />

          {/* Core Modules - Accessible by internal roles */}
          <Route
            path="/"
            element={
              <ProtectedRoute
                allowedRoles={[
                  "ADMIN",
                  "EXECUTIVE",
                  "MANAGER",
                  "SALES",
                  "OPERATIONS",
                ]}
              >
                <DashboardModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/cockpit"
            element={
              <ProtectedRoute
                allowedRoles={[
                  "ADMIN",
                  "EXECUTIVE",
                  "MANAGER",
                  "SALES",
                  "OPERATIONS",
                ]}
              >
                <OperationsCockpitModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/my-work"
            element={
              <ProtectedRoute
                allowedRoles={[
                  "ADMIN",
                  "EXECUTIVE",
                  "MANAGER",
                  "SALES",
                  "OPERATIONS",
                ]}
              >
                <OperationsCockpitModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/shipment-360"
            element={
              <ProtectedRoute
                allowedRoles={[
                  "ADMIN",
                  "EXECUTIVE",
                  "MANAGER",
                  "SALES",
                  "OPERATIONS",
                ]}
              >
                <ShipmentWorkspace360Module />
              </ProtectedRoute>
            }
          />
          <Route
            path="/exceptions"
            element={
              <ProtectedRoute
                allowedRoles={[
                  "ADMIN",
                  "EXECUTIVE",
                  "MANAGER",
                  "SALES",
                  "OPERATIONS",
                ]}
              >
                <ExceptionCenterModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/control-plane"
            element={
              <ProtectedRoute
                allowedRoles={["ADMIN", "EXECUTIVE", "MANAGER", "OPERATIONS"]}
              >
                <ControlPlaneModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/rate-comparer"
            element={
              <ProtectedRoute
                allowedRoles={[
                  "ADMIN",
                  "EXECUTIVE",
                  "MANAGER",
                  "SALES",
                  "OPERATIONS",
                ]}
              >
                <RateComparerContainer />
              </ProtectedRoute>
            }
          />
          <Route
            path="/quotes"
            element={
              <ProtectedRoute
                allowedRoles={[
                  "ADMIN",
                  "EXECUTIVE",
                  "MANAGER",
                  "SALES",
                  "OPERATIONS",
                ]}
              >
                <RateComparerContainer />
              </ProtectedRoute>
            }
          />
          <Route
            path="/pricing"
            element={
              <ProtectedRoute
                allowedRoles={["ADMIN", "EXECUTIVE", "MANAGER", "SALES"]}
              >
                <DynamicPricingModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/globe"
            element={
              <ProtectedRoute
                allowedRoles={[
                  "ADMIN",
                  "EXECUTIVE",
                  "MANAGER",
                  "SALES",
                  "OPERATIONS",
                ]}
              >
                <GlobeTrackerModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/control-tower"
            element={
              <ProtectedRoute
                allowedRoles={[
                  "ADMIN",
                  "EXECUTIVE",
                  "MANAGER",
                  "SALES",
                  "OPERATIONS",
                ]}
              >
                <ControlTowerModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/schedules"
            element={
              <ProtectedRoute
                allowedRoles={[
                  "ADMIN",
                  "EXECUTIVE",
                  "MANAGER",
                  "SALES",
                  "OPERATIONS",
                ]}
              >
                <SailingSchedulesModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/bookings"
            element={
              <ProtectedRoute
                allowedRoles={[
                  "ADMIN",
                  "EXECUTIVE",
                  "MANAGER",
                  "SALES",
                  "OPERATIONS",
                ]}
              >
                <BookingManagementModule />
              </ProtectedRoute>
            }
          />

          {/* Supply Chain PO Management & Allocation */}
          <Route
            path="/purchase-orders"
            element={
              <ProtectedRoute
                allowedRoles={[
                  "ADMIN",
                  "EXECUTIVE",
                  "MANAGER",
                  "SALES",
                  "OPERATIONS",
                  "CUSTOMER",
                ]}
              >
                <PurchaseOrdersModule />
              </ProtectedRoute>
            }
          />

          {/* Master Data & Entity Directory */}
          <Route
            path="/addresses"
            element={
              <ProtectedRoute
                allowedRoles={[
                  "ADMIN",
                  "EXECUTIVE",
                  "MANAGER",
                  "SALES",
                  "OPERATIONS",
                  "CUSTOMER",
                ]}
              >
                <AddressesHubModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/external-data"
            element={
              <ProtectedRoute
                allowedRoles={[
                  "ADMIN",
                  "EXECUTIVE",
                  "MANAGER",
                  "OPERATIONS",
                  "CUSTOMS_BROKER",
                ]}
              >
                <ExternalDataGovernanceModule />
              </ProtectedRoute>
            }
          />

          {/* Finance & Compliance - High Privilege */}
          <Route
            path="/invoices"
            element={
              <ProtectedRoute allowedRoles={["ADMIN", "EXECUTIVE", "MANAGER"]}>
                <InvoicingModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/settlements"
            element={
              <ProtectedRoute allowedRoles={["ADMIN", "EXECUTIVE", "MANAGER"]}>
                <AgentSettlementsModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/financial-clearing"
            element={
              <ProtectedRoute allowedRoles={["ADMIN", "EXECUTIVE", "MANAGER"]}>
                <FinancialClearingModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/customs"
            element={
              <ProtectedRoute allowedRoles={["ADMIN", "MANAGER", "OPERATIONS"]}>
                <CustomsClearanceModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/air-freight"
            element={
              <ProtectedRoute
                allowedRoles={["ADMIN", "MANAGER", "OPERATIONS", "EXECUTIVE"]}
              >
                <AirCargoModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/contracts"
            element={
              <ProtectedRoute
                allowedRoles={[
                  "ADMIN",
                  "MANAGER",
                  "OPERATIONS",
                  "EXECUTIVE",
                  "SALES",
                ]}
              >
                <IncotermsContractsModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/claims"
            element={
              <ProtectedRoute
                allowedRoles={["ADMIN", "MANAGER", "OPERATIONS", "EXECUTIVE"]}
              >
                <CargoClaimsModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/road-freight"
            element={
              <ProtectedRoute
                allowedRoles={[
                  "ADMIN",
                  "MANAGER",
                  "OPERATIONS",
                  "EXECUTIVE",
                  "DRIVER",
                ]}
              >
                <RoadFreightModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/treasury"
            element={
              <ProtectedRoute
                allowedRoles={["ADMIN", "MANAGER", "OPERATIONS", "EXECUTIVE"]}
              >
                <TreasurySettlementsModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/cold-chain"
            element={
              <ProtectedRoute
                allowedRoles={["ADMIN", "MANAGER", "OPERATIONS", "EXECUTIVE"]}
              >
                <ColdChainModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/cbam"
            element={
              <ProtectedRoute
                allowedRoles={["ADMIN", "MANAGER", "OPERATIONS", "EXECUTIVE"]}
              >
                <CbamModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/cbam-ledger"
            element={
              <ProtectedRoute
                allowedRoles={["ADMIN", "MANAGER", "OPERATIONS", "EXECUTIVE"]}
              >
                <CbamLedgerModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/rail-freight"
            element={
              <ProtectedRoute
                allowedRoles={["ADMIN", "MANAGER", "OPERATIONS", "EXECUTIVE"]}
              >
                <RailFreightModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/customs-warehouse"
            element={
              <ProtectedRoute
                allowedRoles={["ADMIN", "MANAGER", "OPERATIONS", "EXECUTIVE"]}
              >
                <CustomsWarehouseModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/fueleu-maritime"
            element={
              <ProtectedRoute
                allowedRoles={["ADMIN", "MANAGER", "OPERATIONS", "EXECUTIVE"]}
              >
                <FuelEuMaritimeModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/trade-finance"
            element={
              <ProtectedRoute
                allowedRoles={["ADMIN", "MANAGER", "OPERATIONS", "EXECUTIVE"]}
              >
                <TradeFinanceModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/smart-contracts"
            element={
              <ProtectedRoute
                allowedRoles={["ADMIN", "MANAGER", "OPERATIONS", "EXECUTIVE"]}
              >
                <SmartContractsModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/notifications"
            element={
              <ProtectedRoute
                allowedRoles={["ADMIN", "MANAGER", "OPERATIONS", "EXECUTIVE"]}
              >
                <OmnichannelNotificationsModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/cross-border-usmca"
            element={
              <ProtectedRoute
                allowedRoles={["ADMIN", "MANAGER", "OPERATIONS", "EXECUTIVE"]}
              >
                <CrossBorderUsmcaModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/efirma-hub"
            element={
              <ProtectedRoute
                allowedRoles={["ADMIN", "MANAGER", "OPERATIONS", "EXECUTIVE"]}
              >
                <EFirmaHubModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/erp-integrations"
            element={
              <ProtectedRoute
                allowedRoles={["ADMIN", "MANAGER", "OPERATIONS", "EXECUTIVE"]}
              >
                <ErpIntegrationsModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/aeo-security"
            element={
              <ProtectedRoute
                allowedRoles={["ADMIN", "MANAGER", "OPERATIONS", "EXECUTIVE"]}
              >
                <AeoSecurityModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/security-risk"
            element={
              <ProtectedRoute
                allowedRoles={[
                  "ADMIN",
                  "MANAGER",
                  "OPERATIONS",
                  "EXECUTIVE",
                  "SALES",
                  "CUSTOMER",
                ]}
              >
                <SecurityRiskResilienceModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/chartering-laytime"
            element={
              <ProtectedRoute
                allowedRoles={["ADMIN", "MANAGER", "OPERATIONS", "EXECUTIVE"]}
              >
                <CharteringLaytimeModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/port-congestion"
            element={
              <ProtectedRoute
                allowedRoles={[
                  "ADMIN",
                  "MANAGER",
                  "OPERATIONS",
                  "EXECUTIVE",
                  "SALES",
                ]}
              >
                <PortCongestionControlModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/carbon-insetting"
            element={
              <ProtectedRoute
                allowedRoles={[
                  "ADMIN",
                  "MANAGER",
                  "OPERATIONS",
                  "EXECUTIVE",
                  "SALES",
                  "CUSTOMER",
                ]}
              >
                <CarbonInsettingModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/iata-one-record"
            element={
              <ProtectedRoute
                allowedRoles={[
                  "ADMIN",
                  "MANAGER",
                  "OPERATIONS",
                  "EXECUTIVE",
                  "SALES",
                  "CUSTOMER",
                ]}
              >
                <IataOneRecordModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/general-average"

            element={
              <ProtectedRoute
                allowedRoles={["ADMIN", "MANAGER", "OPERATIONS", "EXECUTIVE"]}
              >
                <GeneralAverageModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/dangerous-goods"
            element={
              <ProtectedRoute
                allowedRoles={["ADMIN", "MANAGER", "OPERATIONS", "EXECUTIVE"]}
              >
                <DangerousGoodsModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/cargo-insurance"
            element={
              <ProtectedRoute
                allowedRoles={["ADMIN", "MANAGER", "OPERATIONS", "EXECUTIVE"]}
              >
                <CargoInsuranceModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/bulk-operations"
            element={
              <ProtectedRoute
                allowedRoles={["ADMIN", "MANAGER", "OPERATIONS", "EXECUTIVE"]}
              >
                <BulkOperationsModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/edi"
            element={
              <ProtectedRoute
                allowedRoles={["ADMIN", "MANAGER", "OPERATIONS", "EXECUTIVE"]}
              >
                <EdiIntegrationModule />
              </ProtectedRoute>
            }
          />

          {/* Analytics */}
          <Route
            path="/profitability"
            element={
              <ProtectedRoute allowedRoles={["ADMIN", "EXECUTIVE", "MANAGER"]}>
                <ProfitabilityModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/esg-tracker"
            element={
              <ProtectedRoute
                allowedRoles={["ADMIN", "EXECUTIVE", "MANAGER", "OPERATIONS"]}
              >
                <ESGCarbonTrackerModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/demurrage"
            element={
              <ProtectedRoute allowedRoles={["ADMIN", "MANAGER", "OPERATIONS"]}>
                <DemurrageAlertsModule />
              </ProtectedRoute>
            }
          />

          {/* Operations */}
          <Route
            path="/planner"
            element={
              <ProtectedRoute allowedRoles={["ADMIN", "MANAGER", "OPERATIONS"]}>
                <ContainerPlannerModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/stowage-3d"
            element={
              <ProtectedRoute allowedRoles={["ADMIN", "MANAGER", "OPERATIONS"]}>
                <ContainerPlannerModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/lcl"
            element={
              <ProtectedRoute allowedRoles={["ADMIN", "MANAGER", "OPERATIONS"]}>
                <LclConsolidationModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/warehouse"
            element={
              <ProtectedRoute allowedRoles={["ADMIN", "MANAGER", "OPERATIONS"]}>
                <WarehouseOpsContainer />
              </ProtectedRoute>
            }
          />
          <Route
            path="/warehouse-terminal"
            element={
              <ProtectedRoute allowedRoles={["ADMIN", "MANAGER", "OPERATIONS"]}>
                <WarehouseTerminalModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/tasks"
            element={
              <ProtectedRoute
                allowedRoles={[
                  "ADMIN",
                  "EXECUTIVE",
                  "MANAGER",
                  "SALES",
                  "OPERATIONS",
                ]}
              >
                <HumanTasklistModule />
              </ProtectedRoute>
            }
          />
          <Route
            path="/documents"
            element={
              <ProtectedRoute
                allowedRoles={[
                  "ADMIN",
                  "EXECUTIVE",
                  "MANAGER",
                  "SALES",
                  "OPERATIONS",
                ]}
              >
                <DocumentVaultModule />
              </ProtectedRoute>
            }
          />

          <Route
            path="/workflows"
            element={
              <ProtectedRoute allowedRoles={["ADMIN", "MANAGER"]}>
                <WorkflowManagerModule />
              </ProtectedRoute>
            }
          />

          {/* External Portal */}
          <Route
            path="/portal"
            element={
              <ProtectedRoute allowedRoles={["ADMIN", "CUSTOMER"]}>
                <CustomerPortalModule />
              </ProtectedRoute>
            }
          />
          <Route path="/portal/vendor" element={<PortalVendorModule />} />
          <Route path="/track/:referenceNumber?" element={<PublicTracking />} />

          {/* Multimodal Drayage & Port Haulage */}
          <Route
            path="/drayage"
            element={
              <ProtectedRoute
                allowedRoles={[
                  "ADMIN",
                  "EXECUTIVE",
                  "MANAGER",
                  "SALES",
                  "OPERATIONS",
                  "CUSTOMER",
                ]}
              >
                <DrayageHaulageModule />
              </ProtectedRoute>
            }
          />

          {/* System Administration Panel */}
          <Route
            path="/system-panel"
            element={
              <ProtectedRoute
                allowedRoles={["ADMIN", "MANAGER", "EXECUTIVE", "OPERATIONS"]}
              >
                <SystemPanelModule />
              </ProtectedRoute>
            }
          />

          {/* Global Settings & Wiki Knowledge Hub */}
          <Route path="/wiki" element={<WikiHubModule />} />
          <Route path="/knowledge" element={<WikiHubModule />} />
          <Route path="/settings" element={<SettingsModule />} />

          {/* Legal Pages */}
          <Route path="/privacy" element={<PrivacyPolicy />} />
          <Route path="/terms" element={<TermsOfService />} />

          {/* Fallback 404 Route */}
          <Route
            path="*"
            element={
              <div className="flex items-center justify-center h-full text-slate-500 font-medium">
                404 - Page Not Found
              </div>
            }
          />
        </Routes>
      </Suspense>
    </RouteErrorBoundary>
  );
};
