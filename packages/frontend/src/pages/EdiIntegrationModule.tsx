/**
 * @file EdiIntegrationModule.tsx
 * @description Orchestrator for EDIFACT / ANSI X12 / DCSA 3.0 integration workbench, AST studio, outbound generator, and partner directory.
 * @module @atlas/frontend/pages/EdiIntegrationModule
 * @see {@link docs/adr/0020-frontend-modular-decomposition-and-file-size-guardrails.md}
 */

import { useState } from "react";
import { motion, Variants } from "framer-motion";
import { Layers, Radio, FileCode2, Send, Users, BookOpen } from "lucide-react";

import {
  EdiDcsaTab,
  EdiStudioTab,
  EdiOutboundTab,
  EdiAuditTab,
  EdiPartnersTab,
  EdiCatalogTab,
  CarrierReconciliation,
  useEdiIntegration,
} from "../components/edi/index";
import { getInitialUrlTab } from "../utils/engine-domain-links";

const VALID_EDI_TABS = [
  "DCSA",
  "STUDIO",
  "OUTBOUND",
  "AUDIT",
  "PARTNERS",
  "CATALOG",
  "RECONCILIATION",
] as const;

type EdiTabId = (typeof VALID_EDI_TABS)[number];

const containerVariants: Variants = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: { staggerChildren: 0.05 },
  },
};

const itemVariants: Variants = {
  hidden: { opacity: 0, y: 15 },
  show: {
    opacity: 1,
    y: 0,
    transition: { type: "spring", stiffness: 300, damping: 24 },
  },
};

export default function EdiIntegrationModule() {
  const [activeTab, setActiveTab] = useState<EdiTabId>(() =>
    getInitialUrlTab(VALID_EDI_TABS, "DCSA"),
  );

  const edi = useEdiIntegration();

  const tabs: Array<{
    id: EdiTabId;
    label: string;
    icon: React.ReactNode;
  }> = [
    {
      id: "DCSA",
      label: `DCSA 3.0 Hub (${edi.dcsaEvents.length})`,
      icon: <Radio size={16} aria-hidden="true" />,
    },
    {
      id: "STUDIO",
      label: "EDI Message Studio & Parser",
      icon: <FileCode2 size={16} aria-hidden="true" />,
    },
    {
      id: "OUTBOUND",
      label: "Generador Outbound (304/310/IFTMIN)",
      icon: <Send size={16} aria-hidden="true" />,
    },
    {
      id: "AUDIT",
      label: `Libro Mayor de Intercambios (${edi.interchanges.length})`,
      icon: <Layers size={16} aria-hidden="true" />,
    },
    {
      id: "PARTNERS",
      label: `Directorio de Trading Partners (${edi.partners.length})`,
      icon: <Users size={16} aria-hidden="true" />,
    },
    {
      id: "CATALOG",
      label: "UN/EDIFACT & UN/CEFACT XML",
      icon: <BookOpen size={16} aria-hidden="true" />,
    },
    {
      id: "RECONCILIATION",
      label: "Conciliación 310/214",
      icon: <Layers size={16} aria-hidden="true" />,
    },
  ];

  return (
    <motion.div
      variants={containerVariants}
      initial="hidden"
      animate="show"
      className="p-6 max-w-[1600px] mx-auto flex flex-col gap-6"
    >
      {/* Top Header Hero */}
      <motion.div
        variants={itemVariants}
        className="bg-slate-900/80 border border-slate-800 rounded-3xl p-6 shadow-xl relative overflow-hidden"
      >
        <div className="absolute top-0 right-0 w-96 h-96 bg-indigo-500/10 rounded-full blur-3xl pointer-events-none" />

        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 relative z-10">
          <div>
            <div className="flex items-center gap-2 mb-2">
              <span className="p-2 rounded-xl bg-indigo-500/20 text-indigo-400">
                <Layers size={20} aria-hidden="true" />
              </span>
              <span className="text-xs font-bold uppercase tracking-wider text-indigo-400">
                Interoperabilidad B2B & Estándares Globales
              </span>
            </div>
            <h1 className="text-2xl font-black text-white">
              Consola Integral EDIFACT / ANSI X12 / DCSA 3.0
            </h1>
            <p className="text-xs text-slate-400 mt-1 max-w-2xl">
              Motor de traducción sintáctica, parseo de árboles AST, generación
              outbound multimodal (SOLAS VGM, Ocean SI, Freight Invoice) y
              sincronización telemática directa con navieras asociadas.
            </p>
          </div>

          {/* Quick Metrics */}
          <div className="flex items-center gap-3">
            <div className="p-3.5 rounded-2xl bg-slate-950/80 border border-white/5 flex flex-col items-center min-w-[100px]">
              <span className="text-slate-400 text-[10px] font-bold uppercase">
                Intercambios
              </span>
              <span className="text-white text-lg font-black font-mono">
                {edi.interchanges.length}
              </span>
            </div>
            <div className="p-3.5 rounded-2xl bg-slate-950/80 border border-white/5 flex flex-col items-center min-w-[100px]">
              <span className="text-indigo-400 text-[10px] font-bold uppercase">
                Eventos DCSA
              </span>
              <span className="text-indigo-400 text-lg font-black font-mono">
                {edi.dcsaEvents.length}
              </span>
            </div>
            <div className="p-3.5 rounded-2xl bg-slate-950/80 border border-white/5 flex flex-col items-center min-w-[100px]">
              <span className="text-emerald-400 text-[10px] font-bold uppercase">
                Partners
              </span>
              <span className="text-emerald-400 text-lg font-black font-mono">
                {edi.partners.length}
              </span>
            </div>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div
          role="tablist"
          aria-label="EDI Integration sections"
          className="flex flex-wrap gap-2 mt-8 border-t border-white/10 pt-4"
        >
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${
                activeTab === tab.id
                  ? "bg-indigo-600 text-white shadow-lg shadow-indigo-600/30"
                  : "text-slate-400 hover:text-white hover:bg-white/5"
              }`}
            >
              {tab.icon}
              {tab.label}
            </button>
          ))}
        </div>
      </motion.div>

      {/* TAB 1: DCSA 3.0 TELEMETRY & EMITTER */}
      {activeTab === "DCSA" && (
        <EdiDcsaTab
          dcsaEvents={edi.dcsaEvents}
          dcsaSubscriptions={edi.dcsaSubscriptions}
          selectedDcsaEvent={edi.selectedDcsaEvent}
          onSelectDcsaEvent={edi.setSelectedDcsaEvent}
          dcsaFilterType={edi.dcsaFilterType}
          onDcsaFilterTypeChange={edi.setDcsaFilterType}
          isSimulating={edi.isSimulating}
          simulationResult={edi.simulationResult}
          simCarrier={edi.simCarrier}
          onSimCarrierChange={edi.setSimCarrier}
          simEventType={edi.simEventType}
          onSimEventTypeChange={edi.setSimEventType}
          simEventTypeCode={edi.simEventTypeCode}
          onSimEventTypeCodeChange={edi.setSimEventTypeCode}
          simBookingRef={edi.simBookingRef}
          onSimBookingRefChange={edi.setSimBookingRef}
          simContainerNum={edi.simContainerNum}
          onSimContainerNumChange={edi.setSimContainerNum}
          simLocode={edi.simLocode}
          onSimLocodeChange={edi.setSimLocode}
          simIsDisruption={edi.simIsDisruption}
          onSimIsDisruptionChange={edi.setSimIsDisruption}
          simDisruptionReason={edi.simDisruptionReason}
          onSimDisruptionReasonChange={edi.setSimDisruptionReason}
          onSimulateEvent={edi.handleSimulateCarrierEvent}
          onFetchEvents={edi.fetchDcsaEvents}
          subCarrier={edi.subCarrier}
          onSubCarrierChange={edi.setSubCarrier}
          subUrl={edi.subUrl}
          onSubUrlChange={edi.setSubUrl}
          subSecret={edi.subSecret}
          onSubSecretChange={edi.setSubSecret}
          isSubmittingSub={edi.isSubmittingSub}
          onCreateSubscription={edi.handleCreateSubscription}
          copyToClipboard={edi.copyToClipboard}
        />
      )}

      {/* TAB 2: EDI STUDIO & PARSER */}
      {activeTab === "STUDIO" && (
        <EdiStudioTab
          ediInput={edi.ediInput}
          onEdiInputChange={edi.setEdiInput}
          isParsing={edi.isParsing}
          isProcessing={edi.isProcessing}
          parseResult={edi.parseResult}
          processResult={edi.processResult}
          selectedSegment={edi.selectedSegment}
          onSelectSegment={edi.setSelectedSegment}
          onParse={edi.handleParse}
          onProcessInbound={edi.handleProcessInbound}
          interchanges={edi.interchanges}
        />
      )}

      {/* TAB 3: OUTBOUND GENERATOR */}
      {activeTab === "OUTBOUND" && (
        <EdiOutboundTab
          outboundFormat={edi.outboundFormat}
          onOutboundFormatChange={edi.setOutboundFormat}
          scmShipments={edi.scmShipments}
          onScmPreFill={edi.handleScmPreFill}
          bookingRef={edi.bookingRef}
          onBookingRefChange={edi.setBookingRef}
          containerNum={edi.containerNum}
          onContainerNumChange={edi.setContainerNum}
          consignorName={edi.consignorName}
          onConsignorNameChange={edi.setConsignorName}
          consigneeName={edi.consigneeName}
          onConsigneeNameChange={edi.setConsigneeName}
          originLocode={edi.originLocode}
          onOriginLocodeChange={edi.setOriginLocode}
          destLocode={edi.destLocode}
          onDestLocodeChange={edi.setDestLocode}
          invoiceNumber={edi.invoiceNumber}
          onInvoiceNumberChange={edi.setInvoiceNumber}
          billOfLading={edi.billOfLading}
          onBillOfLadingChange={edi.setBillOfLading}
          currency={edi.currency}
          onCurrencyChange={edi.setCurrency}
          vgmWeightKg={edi.vgmWeightKg}
          onVgmWeightKgChange={edi.setVgmWeightKg}
          vgmMethod={edi.vgmMethod}
          onVgmMethodChange={edi.setVgmMethod}
          vgmPerson={edi.vgmPerson}
          onVgmPersonChange={edi.setVgmPerson}
          vesselName={edi.vesselName}
          onVesselNameChange={edi.setVesselName}
          voyageNum={edi.voyageNum}
          onVoyageNumChange={edi.setVoyageNum}
          sealNum={edi.sealNum}
          onSealNumChange={edi.setSealNum}
          baseFreightRate={edi.baseFreightRate}
          onBaseFreightRateChange={edi.setBaseFreightRate}
          bafAmount={edi.bafAmount}
          onBafAmountChange={edi.setBafAmount}
          thcAmount={edi.thcAmount}
          onThcAmountChange={edi.setThcAmount}
          cargoDesc={edi.cargoDesc}
          onCargoDescChange={edi.setCargoDesc}
          isGenerating={edi.isGenerating}
          onGenerateOutbound={edi.handleGenerateOutbound}
          outboundResult={edi.outboundResult}
          copyToClipboard={edi.copyToClipboard}
          downloadEdiFile={edi.downloadEdiFile}
        />
      )}

      {/* TAB 4: AUDIT LEDGER */}
      {activeTab === "AUDIT" && (
        <EdiAuditTab
          interchanges={edi.interchanges}
          filterQuery={edi.filterQuery}
          onFilterQueryChange={edi.setFilterQuery}
          onRefresh={edi.fetchInterchanges}
          selectedInterchange={edi.selectedInterchange}
          onSelectInterchange={edi.setSelectedInterchange}
          downloadEdiFile={edi.downloadEdiFile}
        />
      )}

      {/* TAB 5: PARTNERS DIRECTORY */}
      {activeTab === "PARTNERS" && <EdiPartnersTab partners={edi.partners} />}

      {/* TAB 6: UN/EDIFACT & UN/CEFACT XML CATALOG + GENERATORS */}
      {activeTab === "CATALOG" && <EdiCatalogTab />}

      {/* TAB 7: CARRIER INVOICE 310/214 RECONCILIATION */}
      {activeTab === "RECONCILIATION" && <CarrierReconciliation />}
    </motion.div>
  );
}
