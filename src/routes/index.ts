import { FastifyPluginAsync } from "fastify";

import shipmentsRoutes from "./shipments.routes.js";
import shipmentLifecycleRoutes from "./shipments/lifecycle.routes.js";
import bookingsRoutes from "./bookings.routes.js";
import quotesRoutes from "./quotes.routes.js";
import financialRoutes from "./financial.routes.js";
import eventsRoutes, { handleNotificationsWebSocket } from "./events.routes.js";
import documentsRoutes from "./documents.routes.js";
import authRoutes from "./auth.routes.js";
import authSessionsRoutes from "./auth/sessions.routes.js";
import trackingRoutes from "./tracking.routes.js";
import healthRoutes from "./health.routes.js";
import operationsRoutes from "./operations.routes.js";
import schedulesRoutes from "./schedules.routes.js";
import tasksRoutes from "./tasks.routes.js";
import aiRoutes from "./ai.routes.js";
import adminDbRoutes from "./admin-db.routes.js";
import adminOutboxRoutes from "./admin-outbox.routes.js";
import adminSeedRoutes from "./admin-seed.routes.js";
import adminRoutes from "./admin.routes.js";
import settingsRoutes from "./settings.routes.js";
import apiKeysRoutes from "./settings/api-keys.routes.js";
import customsRoutes from "./customs.routes.js";
import warehouseRoutes from "./warehouse.routes.js";
import airCargoRoutes from "./air-cargo.routes.js";
import { incotermsRoutes } from "./incoterms.routes.js";
import { claimsRoutes } from "./claims.routes.js";
import { roadFreightRoutes } from "./road-freight.routes.js";
import { treasuryRoutes } from "./treasury.routes.js";
import { coldChainRoutes } from "./cold-chain.routes.js";
import { cbamRoutes } from "./cbam.routes.js";
import { railRoutes } from "./rail.routes.js";
import { customsWarehouseRoutes } from "./customs-warehouse.routes.js";
import { fuelEuRoutes } from "./fueleu.routes.js";
import { tradeFinanceRoutes } from "./trade-finance.routes.js";
import { aeoSecurityRoutes } from "./aeo-security.routes.js";
import { charteringLaytimeRoutes } from "./chartering-laytime.routes.js";
import { generalAverageRoutes } from "./general-average.routes.js";
import { dangerousGoodsRoutes } from "./dangerous-goods.routes.js";
import { cargoInsuranceRoutes } from "./cargo-insurance.routes.js";
import { bulkOperationsRoutes } from "./bulk-operations.routes.js";
import { carbonRoutes } from "./carbon.routes.js";
import { telemetryRoutes } from "./telemetry.routes.js";
import { ediRoutes } from "./edi.routes.js";
import dcsaRoutes from "./dcsa.routes.js";
import controlTowerRoutes from "./control-tower.routes.js";
import bpmnRoutes from "./bpmn.routes.js";
import dashboardRoutes from "./dashboard.routes.js";
import stowageRoutes from "../modules/stowage/stowage.routes.js";
import smartContractsRoutes from "../modules/smart-contracts/smart-contracts.routes.js";
import notificationsRoutes from "../modules/notifications/notifications.routes.js";
import crossBorderRoutes from "../modules/cross-border/cross-border.routes.js";
import efirmaRoutes from "../modules/efirma/efirma.routes.js";
import passkeysRoutes from "../modules/passkeys/passkeys.routes.js";
import erpIntegrationsRoutes from "../modules/erp-integrations/erp-integrations.routes.js";
import demurrageDisputeRoutes from "../modules/demurrage-dispute/demurrage-dispute.routes.js";
import oceanBookingRoutes from "../modules/ocean-booking/ocean-booking.routes.js";
import portCongestionRoutes from "../modules/port-congestion/port-congestion.routes.js";
import carbonInsettingRoutes from "../modules/carbon-insetting/carbon-insetting.routes.js";
import iataOneRecordRoutes from "../modules/iata-one-record/iata-one-record.routes.js";
import scmV1Routes from "./scm-v1.routes.js";
import purchaseOrdersRoutes from "./purchase-orders.routes.js";
import supplyChainVisibilityRoutes from "./supply-chain-visibility.routes.js";
import { carrierTelemetryRoutes } from "./carrier-telemetry.routes.js";
import addressesRoutes from "./addresses.routes.js";
import drayageRoutes from "./drayage.routes.js";
import externalGovernanceRoutes from "./external-governance.routes.js";
import { organizationRoutes } from "./organization.routes.js";
import carrierIntegrationsRoutes from "./carrier/carrier-integrations.routes.js";
import customsBrokerageRoutes from "./customs/customs-brokerage.routes.js";
import airCargoClearingRoutes from "./air-cargo/air-cargo-clearing.routes.js";
import uneceTransportRoutes from "./unece-transport.routes.js";
import portalVendorRoutes from "./portal-vendor.routes.js";
import { resolutionPlansRoutes } from "./scm/resolution-plans.routes.js";
import { customsFilingRoutes } from "./customs-filing.routes.js";
import { dcsaVgmRoutes } from "./dcsa-vgm.routes.js";
import { crdtSyncRoutes } from "./crdt-sync.routes.js";
import { marineTelemetryRoutes } from "./marine-telemetry.routes.js";
import { iso20022Routes } from "./financial/iso20022.routes.js";
import { nctsRoutes } from "./customs/ncts.routes.js";
import { freightMatchingRoutes } from "./financial/freight-matching.routes.js";
import { intermodalRoutes } from "./operations/intermodal.routes.js";
import { fmcDemurrageRoutes } from "../modules/demurrage-dispute/fmc-demurrage.routes.js";
import { demurrageOcrAuditorRoutes } from "../modules/demurrage-dispute/demurrage-ocr-auditor.routes.js";
import { customsValuationRoutes } from "../modules/customs/customs-valuation.routes.js";
import { ftzOptimizerRoutes } from "../modules/customs/ftz-optimizer.routes.js";
import { carbonInsettingGlecRoutes } from "../modules/carbon/carbon-insetting-glec.routes.js";
import { crossDockCfsRoutes } from "./operations/crossdock-cfs.routes.js";
import { spotMarketplaceRoutes } from "./commercial/spot-marketplace.routes.js";
import { ediReconciliationRoutes } from "./edi-reconciliation.routes.js";
import { customsPcaRoutes } from "../modules/customs/customs-pca.routes.js";
import { inBondRoutes } from "../modules/customs/in-bond.routes.js";
import { inlandBargeRoutes } from "../modules/intermodal/inland-barge.routes.js";
import portCallJitRoutes from "../modules/maritime/port-call-jit.routes.js";
import reeferColdTreatmentRoutes from "../modules/reefer/reefer-cold-treatment.routes.js";
import railGaugeAxleRoutes from "../modules/rail/rail-gauge-axle.routes.js";
import feederStowageLashingRoutes from "../modules/maritime/feeder-stowage-lashing.routes.js";
import marinePollutantSpillRoutes from "../modules/dangerous-goods/marine-pollutant-spill.routes.js";
import { uldDispatchRoutes } from "../modules/air-freight/uld-dispatch.routes.js";
import { transitGuaranteeRoutes } from "../modules/customs/transit-guarantee.routes.js";
import { liquidUllageRoutes } from "../modules/bulk-operations/liquid-ullage.routes.js";
import { dualUseControlRoutes } from "../modules/customs/dual-use-control.routes.js";
import { customsReleaseRoutes } from "../modules/customs/customs-release.routes.js";
import { cimSmgsRoutes } from "../modules/rail/cim-smgs.routes.js";
import { dryPortAllocatorRoutes } from "../modules/intermodal/dry-port-allocator.routes.js";
import { engineEvaluationsRoutes } from "./engine-evaluations.routes.js";
import { mobilityPackageRoutes } from "../modules/road-freight/mobility-package.routes.js";
import { shipmentFilesRoutes } from "../modules/shipment-files/shipment-files.routes.js";
import { fileLegsRoutes } from "../modules/shipment-files/file-legs.routes.js";
import { transportDocumentsRoutes } from "../modules/shipment-files/transport-documents.routes.js";
import { documentNumberSeriesRoutes } from "../modules/shipment-files/document-number-series.routes.js";
import { consolidationsRoutes } from "../modules/consolidations/consolidations.routes.js";
import { einvoicingRoutes } from "../modules/einvoicing/einvoicing.routes.js";
import { epodClosureRoutes } from "../modules/road-freight/epod-closure.routes.js";
import { bondedReleaseRoutes } from "../modules/warehouse/bonded-release.routes.js";
import { customerDossierRoutes } from "../modules/portal/customer-dossier.routes.js";
import { cbamDefinitiveSettlementRoutes } from "../modules/cbam/definitive-settlement.routes.js";

export {
  shipmentsRoutes,
  bookingsRoutes,
  quotesRoutes,
  financialRoutes,
  eventsRoutes,
  documentsRoutes,
  authRoutes,
  trackingRoutes,
  healthRoutes,
  operationsRoutes,
  schedulesRoutes,
  tasksRoutes,
  aiRoutes,
  adminDbRoutes,
  adminOutboxRoutes,
  adminRoutes,
  settingsRoutes,
  customsRoutes,
  warehouseRoutes,
  airCargoRoutes,
  incotermsRoutes,
  claimsRoutes,
  roadFreightRoutes,
  treasuryRoutes,
  coldChainRoutes,
  cbamRoutes,
  railRoutes,
  customsWarehouseRoutes,
  fuelEuRoutes,
  tradeFinanceRoutes,
  aeoSecurityRoutes,
  charteringLaytimeRoutes,
  generalAverageRoutes,
  dangerousGoodsRoutes,
  cargoInsuranceRoutes,
  bulkOperationsRoutes,
  carbonRoutes,
  telemetryRoutes,
  ediRoutes,
  bpmnRoutes,
  dashboardRoutes,
  stowageRoutes,
  smartContractsRoutes,
  notificationsRoutes,
  crossBorderRoutes,
  efirmaRoutes,
  passkeysRoutes,
  erpIntegrationsRoutes,
  demurrageDisputeRoutes,
  oceanBookingRoutes,
  portCongestionRoutes,
  carbonInsettingRoutes,
  iataOneRecordRoutes,
  addressesRoutes,
  purchaseOrdersRoutes,
  supplyChainVisibilityRoutes,
  carrierTelemetryRoutes,
  externalGovernanceRoutes,
  customsFilingRoutes,
  dcsaVgmRoutes,
};

/**
 * Unified Fastify route registrar plugin.
 * Mounts all core and specialized logistics domain endpoints with their canonical URL prefixes.
 */
export const registerAllRoutes: FastifyPluginAsync = async (fastify) => {
  // Core Operational & Transactional Routes
  await fastify.register(shipmentsRoutes, { prefix: "/api/shipments" });
  await fastify.register(shipmentLifecycleRoutes, { prefix: "/api/shipments" });
  await fastify.register(bookingsRoutes, { prefix: "/api/bookings" });
  await fastify.register(quotesRoutes, { prefix: "/api/quotes" });
  await fastify.register(quotesRoutes, { prefix: "/api/rates" });
  await fastify.register(financialRoutes, { prefix: "/api" });
  await fastify.register(eventsRoutes, { prefix: "/api" });
  fastify.get(
    "/ws/notifications",
    {
      websocket: true,
      schema: {
        tags: ["Events & Notifications"],
        summary:
          "WebSocket stream for real-time operational alerts and notifications",
      },
    },
    handleNotificationsWebSocket,
  );
  await fastify.register(documentsRoutes, { prefix: "/api/documents" });
  await fastify.register(authRoutes, { prefix: "/api/auth" });
  await fastify.register(authSessionsRoutes, { prefix: "/api/auth/sessions" });
  await fastify.register(adminRoutes);
  await fastify.register(settingsRoutes, { prefix: "/api/settings" });
  await fastify.register(apiKeysRoutes, { prefix: "/api/settings/api-keys" });
  await fastify.register(adminDbRoutes, { prefix: "/api/admin/db" });
  await fastify.register(adminOutboxRoutes, { prefix: "/api/admin/outbox" });
  await fastify.register(adminSeedRoutes, { prefix: "/api/admin/seed" });
  await fastify.register(operationsRoutes, { prefix: "/api/operations" });
  await fastify.register(trackingRoutes, { prefix: "/api/tracking" });
  await fastify.register(schedulesRoutes, { prefix: "/api/schedules" });
  await fastify.register(tasksRoutes, { prefix: "/api/tasks" });
  await fastify.register(aiRoutes, { prefix: "/api/ai" });
  await fastify.register(bpmnRoutes, { prefix: "/api" });
  await fastify.register(dashboardRoutes, { prefix: "/api/dashboard" });
  await fastify.register(healthRoutes, { prefix: "/api" });
  await fastify.register(healthRoutes);

  // Specialized Logistics & Regulatory Domain Routes
  await fastify.register(customsRoutes, { prefix: "/api" });
  await fastify.register(warehouseRoutes, { prefix: "/api/warehouse" });
  await fastify.register(airCargoRoutes, { prefix: "/api" });
  await fastify.register(incotermsRoutes, { prefix: "/api/incoterms" });
  await fastify.register(claimsRoutes, { prefix: "/api/claims" });
  await fastify.register(roadFreightRoutes, { prefix: "/api/road-freight" });
  await fastify.register(treasuryRoutes, { prefix: "/api/treasury" });
  await fastify.register(coldChainRoutes, { prefix: "/api/cold-chain" });
  await fastify.register(cbamRoutes, { prefix: "/api/cbam" });
  await fastify.register(railRoutes, { prefix: "/api/rail" });
  await fastify.register(customsWarehouseRoutes, {
    prefix: "/api/customs-warehouse",
  });
  await fastify.register(fuelEuRoutes, { prefix: "/api/fueleu" });
  await fastify.register(tradeFinanceRoutes, { prefix: "/api/trade-finance" });
  await fastify.register(aeoSecurityRoutes, { prefix: "/api/aeo-security" });
  await fastify.register(charteringLaytimeRoutes, {
    prefix: "/api/chartering",
  });
  await fastify.register(generalAverageRoutes, {
    prefix: "/api/general-average",
  });
  await fastify.register(dangerousGoodsRoutes, {
    prefix: "/api/dangerous-goods",
  });
  await fastify.register(cargoInsuranceRoutes, {
    prefix: "/api/cargo-insurance",
  });
  await fastify.register(bulkOperationsRoutes, {
    prefix: "/api/bulk-operations",
  });
  await fastify.register(carbonRoutes, { prefix: "/api/carbon" });
  await fastify.register(telemetryRoutes, { prefix: "/api/telemetry" });
  await fastify.register(ediRoutes, { prefix: "/api/edi" });
  await fastify.register(dcsaRoutes, { prefix: "/api/dcsa/v3" });
  await fastify.register(dcsaRoutes, { prefix: "/api/dcsa" });
  await fastify.register(controlTowerRoutes, { prefix: "/api/control-tower" });
  await fastify.register(stowageRoutes, { prefix: "/api/stowage" });
  await fastify.register(smartContractsRoutes, {
    prefix: "/api/smart-contracts",
  });
  await fastify.register(notificationsRoutes, {
    prefix: "/api/notifications",
  });
  await fastify.register(crossBorderRoutes, {
    prefix: "/api/cross-border",
  });
  await fastify.register(efirmaRoutes, {
    prefix: "/api/efirma",
  });
  await fastify.register(passkeysRoutes, {
    prefix: "/api/passkeys",
  });
  await fastify.register(erpIntegrationsRoutes, {
    prefix: "/api/erp-integrations",
  });
  await fastify.register(demurrageDisputeRoutes, {
    prefix: "/api/demurrage-dispute",
  });
  await fastify.register(oceanBookingRoutes, {
    prefix: "/api/ocean-booking",
  });
  await fastify.register(portCongestionRoutes, {
    prefix: "/api/port-congestion",
  });
  await fastify.register(carbonInsettingRoutes, {
    prefix: "/api/carbon-insetting",
  });
  await fastify.register(iataOneRecordRoutes, {
    prefix: "/api/one-record",
  });
  await fastify.register(addressesRoutes, {
    prefix: "/api/addresses",
  });
  await fastify.register(drayageRoutes, {
    prefix: "/api/drayage",
  });
  await fastify.register(scmV1Routes, {
    prefix: "/api/scm/v1",
  });
  await fastify.register(purchaseOrdersRoutes, {
    prefix: "/api/scm/purchase-orders",
  });
  await fastify.register(supplyChainVisibilityRoutes, {
    prefix: "/api/scm/visibility",
  });
  await fastify.register(carrierTelemetryRoutes, {
    prefix: "/api/scm/telemetry",
  });
  await fastify.register(carrierTelemetryRoutes, {
    prefix: "/api/carrier/track-and-trace",
  });
  await fastify.register(externalGovernanceRoutes, {
    prefix: "/api/external-governance",
  });
  await fastify.register(organizationRoutes, {
    prefix: "/api/organization",
  });
  await fastify.register(organizationRoutes, {
    prefix: "/api/v1/organization",
  });
  await fastify.register(carrierIntegrationsRoutes, {
    prefix: "/api/carrier",
  });
  await fastify.register(customsBrokerageRoutes, {
    prefix: "/api/customs/brokerage",
  });
  await fastify.register(airCargoClearingRoutes, {
    prefix: "/api/air",
  });
  await fastify.register(uneceTransportRoutes, {
    prefix: "/api/analytics/unece-transport",
  });
  await fastify.register(portalVendorRoutes, {
    prefix: "/api/portal/vendor",
  });
  await fastify.register(resolutionPlansRoutes, {
    prefix: "/api/scm/disruptions",
  });
  await fastify.register(customsFilingRoutes);
  await fastify.register(dcsaVgmRoutes);
  await fastify.register(crdtSyncRoutes, {
    prefix: "/api/sync",
  });
  await fastify.register(marineTelemetryRoutes);
  await fastify.register(iso20022Routes);
  await fastify.register(nctsRoutes, {
    prefix: "/api/customs/ncts",
  });
  await fastify.register(freightMatchingRoutes, {
    prefix: "/api/financial/freight-matching",
  });
  await fastify.register(intermodalRoutes, {
    prefix: "/api/operations/intermodal",
  });
  await fastify.register(fmcDemurrageRoutes, {
    prefix: "/api/demurrage/fmc",
  });
  await fastify.register(demurrageOcrAuditorRoutes, {
    prefix: "/api/demurrage/ocr-auditor",
  });
  await fastify.register(customsValuationRoutes, {
    prefix: "/api/customs/valuation",
  });
  await fastify.register(ftzOptimizerRoutes, {
    prefix: "/api/customs/ftz",
  });
  await fastify.register(carbonInsettingGlecRoutes, {
    prefix: "/api/carbon/insetting",
  });
  await fastify.register(crossDockCfsRoutes, {
    prefix: "/api/operations/crossdock-cfs",
  });
  await fastify.register(spotMarketplaceRoutes, {
    prefix: "/api/spot-marketplace",
  });
  await fastify.register(ediReconciliationRoutes, {
    prefix: "/api/edi/reconciliation",
  });
  await fastify.register(customsPcaRoutes, {
    prefix: "/api/customs/pca",
  });
  await fastify.register(inBondRoutes, {
    prefix: "/api/customs/in-bond",
  });
  await fastify.register(inlandBargeRoutes, {
    prefix: "/api/intermodal/barge",
  });
  await fastify.register(portCallJitRoutes, {
    prefix: "/api/maritime/jit",
  });
  await fastify.register(reeferColdTreatmentRoutes, {
    prefix: "/api/reefer/cold-treatment",
  });
  await fastify.register(railGaugeAxleRoutes, {
    prefix: "/api/rail/gauge-axle",
  });
  await fastify.register(feederStowageLashingRoutes, {
    prefix: "/api/maritime/feeder-stowage",
  });
  await fastify.register(marinePollutantSpillRoutes, {
    prefix: "/api/dangerous-goods/spill-response",
  });
  await fastify.register(uldDispatchRoutes, {
    prefix: "/api/air-freight/uld",
  });
  await fastify.register(transitGuaranteeRoutes, {
    prefix: "/api/customs/transit-guarantee",
  });
  await fastify.register(liquidUllageRoutes, {
    prefix: "/api/bulk-operations/liquid-ullage",
  });
  await fastify.register(dualUseControlRoutes, {
    prefix: "/api/customs/dual-use",
  });
  await fastify.register(customsReleaseRoutes, {
    prefix: "/api/customs/release-readiness",
  });
  await fastify.register(epodClosureRoutes, {
    prefix: "/api/road-freight/epod-closure",
  });
  await fastify.register(bondedReleaseRoutes, {
    prefix: "/api/customs-warehouse/bonded-release",
  });
  await fastify.register(customerDossierRoutes, {
    prefix: "/api/portal/customer",
  });
  await fastify.register(cbamDefinitiveSettlementRoutes, {
    prefix: "/api/cbam/definitive-settlement",
  });
  await fastify.register(cimSmgsRoutes, {
    prefix: "/api/rail/cim-smgs",
  });
  await fastify.register(dryPortAllocatorRoutes, {
    prefix: "/api/intermodal/dry-port",
  });
  await fastify.register(engineEvaluationsRoutes, {
    prefix: "/api/engine-evaluations",
  });
  await fastify.register(mobilityPackageRoutes, {
    prefix: "/api/road-freight/mobility",
  });
  await fastify.register(shipmentFilesRoutes, { prefix: "/api/files" });
  // Transport legs of a file (ADR 0092), under the same prefix.
  await fastify.register(fileLegsRoutes, { prefix: "/api/files" });
  // Transport documents of a file (ADR 0092), under the same prefix.
  await fastify.register(transportDocumentsRoutes, { prefix: "/api/files" });
  // Number series of the documents Atlas issues (ADR 0092).
  await fastify.register(documentNumberSeriesRoutes, {
    prefix: "/api/document-number-series",
  });
  // Consolidations of file legs (ADR 0092, delivery 4).
  await fastify.register(consolidationsRoutes, {
    prefix: "/api/consolidations",
  });
  // E-invoicing profile and applicability (roadmap phase 1).
  await fastify.register(einvoicingRoutes, {
    prefix: "/api/einvoicing",
  });
};

export default registerAllRoutes;
