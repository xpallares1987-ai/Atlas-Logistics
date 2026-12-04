/**
 * @file FmcArbitrator.tsx
 * @description Interactive FMC Ocean Demurrage & Detention Dispute Arbitrator cockpit tab.
 * Validates 13 statutory data elements under 46 CFR § 541, evaluates terminal clock-stopping
 * intervals under the Incentive Principle, and synthesizes FMC Part 502 dispute dossiers.
 * @module @atlas/frontend/components/Demurrage/Tab
 * @see {@link docs/adr/0051-fmc-ocean-demurrage-and-detention-dispute-arbitrator.md}
 */

import { useState } from "react";
import {
  ShieldAlert,
  CheckCircle2,
  XCircle,
  FileText,
  AlertTriangle,
  Clock,
  Download,
  Copy,
  RefreshCw,
} from "lucide-react";
import type { CarrierInvoiceData } from "@atlas/shared";
import { authFetch } from "../../../lib/api";
import {
  useEngineEvaluations,
  type EngineEvaluationRecord,
} from "../../../hooks/useEngineEvaluations";
import { EngineContextBar } from "../../shared/EngineContextBar";

interface FmcArbitratorProps {
  currentInvoice: CarrierInvoiceData;
  activeShipmentId?: string;
}

interface StatutoryAuditResult {
  invoiceNumber: string;
  isFullyCompliant: boolean;
  isStatutoryVoid: boolean;
  statutoryReleaseFromPayment: boolean;
  daysToIssueFromLastIncurred?: number;
  isUntimelyIssued: boolean;
  complianceScorePercent: number;
  missingElements: string[];
  elementAudits: {
    elementId: string;
    name: string;
    cfrCitation: string;
    present: boolean;
    value?: string | number;
    violationMessage?: string;
  }[];
  legalGroundsSummary: string[];
}

interface ClockAuditResult {
  totalBilledDays: number;
  lawfulDemurrageDays: number;
  unlawfulClockStoppedDays: number;
  originalInvoicedAmount: number;
  recalculatedLawfulAmount: number;
  disputedRefundAmount: number;
  currency: string;
}

interface FmcDossier {
  dossierId: string;
  createdDate: string;
  regulatoryJurisdiction: string;
  complainantName: string;
  carrierName: string;
  carrierScac: string;
  statutoryVoidStatus: boolean;
  totalDisputedAmount: number;
  currency: string;
  primaryViolations: string[];
  formalDemandLetterText: string;
  xmlComplaintEnvelope: string;
}

export function FmcArbitrator({
  currentInvoice,
  activeShipmentId,
}: FmcArbitratorProps) {
  // ============================================================================
  // 1. STATE & HOOKS
  // ============================================================================
  const {
    shipments,
    loadingShipments,
    selectedShipmentId,
    setSelectedShipmentId,
    activeShipment,
    evaluations,
    loadingHistory,
    refreshHistory,
    updateStatus,
    lastPersistedMeta,
    capturePersistenceMeta,
  } = useEngineEvaluations({
    engineDomain: "FMC_DEMURRAGE",
    initialShipmentId: activeShipmentId,
  });

  const [isAuditing, setIsAuditing] = useState(false);
  const [auditResult, setAuditResult] = useState<StatutoryAuditResult | null>(
    null,
  );
  const [clockResult, setClockResult] = useState<ClockAuditResult | null>(null);
  const [fmcDossier, setFmcDossier] = useState<FmcDossier | null>(null);
  const [copied, setCopied] = useState(false);
  const [activeSubTab, setActiveSubTab] = useState<
    "STATUTORY" | "CLOCK" | "DOSSIER"
  >("STATUTORY");

  // Sample clock-stopping events
  const [stopEvents] = useState([
    {
      id: "ev-01",
      reasonCode: "TERMINAL_GATE_CLOSED" as const,
      description: "Severe weather high-wind gate closure at Port Terminal",
      startDate: "2026-11-03",
      endDate: "2026-11-04",
    },
    {
      id: "ev-02",
      reasonCode: "GOVERNMENT_HOLD" as const,
      description:
        "U.S. Customs and Border Protection VACIS non-intrusive exam",
      startDate: "2026-11-07",
      endDate: "2026-11-08",
    },
  ]);

  // ============================================================================
  // 2. HANDLERS
  // ============================================================================
  const handleRunStatutoryAudit = async () => {
    setIsAuditing(true);
    try {
      const payload = {
        shipmentId: selectedShipmentId,
        invoiceNumber: currentInvoice.invoiceNumber || "INV-DEMO-2026",
        invoiceDate: currentInvoice.invoiceDate || "2026-11-20",
        carrierName: currentInvoice.carrierName || "Ocean Carrier Line",
        carrierScac: currentInvoice.carrierScac || "MSCU",
        billOfLadingNumber: currentInvoice.billOfLading,
        containerNumber: currentInvoice.containerNumber,
        portOfDischarge: currentInvoice.pod || "USLAX",
        containerAvailabilityDate: currentInvoice.availableDate || "2026-11-01",
        earliestReturnDate: "2026-11-08",
        freeTimeStartDate: currentInvoice.freeTimeStartDate || "2026-11-02",
        freeTimeEndDate: currentInvoice.freeTimeEndDate || "2026-11-06",
        freeTimeDaysAllowed: 5,
        invoiceDueDate: "2026-12-20",
        lastIncurredDate: "2026-11-10",
        tariffTiers: [
          { fromDay: 1, toDay: 5, dailyRate: 150, currency: "USD" },
        ],
        carrierDisputeContact: "disputes@carrier.com",
        hasFmcComplianceCertification: false, // Intentionally test statutory void rule
        chargeType: currentInvoice.chargeType || "DEMURRAGE",
        totalAmountInvoiced: 750,
        currency: "USD",
      };

      const res = await authFetch("/api/demurrage/fmc/audit-invoice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (res.ok) {
        const data = (await res.json()) as StatutoryAuditResult;
        setAuditResult(data);
        capturePersistenceMeta(data);
      }

      // Also evaluate clock stoppage
      const clockRes = await authFetch(
        "/api/demurrage/fmc/evaluate-clock-stoppage",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            shipmentId: selectedShipmentId,
            invoice: payload,
            billedStartDate: "2026-11-01",
            billedEndDate: "2026-11-10",
            stopEvents,
            tariffTiers: [{ fromDay: 1, dailyRate: 150, currency: "USD" }],
          }),
        },
      );

      if (clockRes.ok) {
        const clockData = (await clockRes.json()) as ClockAuditResult;
        setClockResult(clockData);
        capturePersistenceMeta(clockData);
      }
    } catch (err) {
      console.error("FMC audit failed:", err);
    } finally {
      setIsAuditing(false);
    }
  };

  const handleGenerateDossier = async () => {
    try {
      const payload = {
        shipmentId: selectedShipmentId,
        complainantName: "Atlas Forwarding Operations Corp",
        invoice: {
          invoiceNumber: currentInvoice.invoiceNumber || "INV-DEMO-2026",
          invoiceDate: currentInvoice.invoiceDate || "2026-11-20",
          carrierName: currentInvoice.carrierName || "Ocean Carrier Line",
          carrierScac: currentInvoice.carrierScac || "MSCU",
          billOfLadingNumber: currentInvoice.billOfLading,
          containerNumber: currentInvoice.containerNumber,
          portOfDischarge: currentInvoice.pod || "USLAX",
          containerAvailabilityDate:
            currentInvoice.availableDate || "2026-11-01",
          earliestReturnDate: "2026-11-08",
          freeTimeStartDate: currentInvoice.freeTimeStartDate || "2026-11-02",
          freeTimeEndDate: currentInvoice.freeTimeEndDate || "2026-11-06",
          freeTimeDaysAllowed: 5,
          invoiceDueDate: "2026-12-20",
          lastIncurredDate: "2026-11-10",
          carrierDisputeContact: "disputes@carrier.com",
          hasFmcComplianceCertification: false,
          chargeType: currentInvoice.chargeType || "DEMURRAGE",
          totalAmountInvoiced: 750,
          currency: "USD",
        },
        billedStartDate: "2026-11-01",
        billedEndDate: "2026-11-10",
        stopEvents,
        tariffTiers: [{ fromDay: 1, dailyRate: 150, currency: "USD" }],
      };

      const res = await authFetch(
        "/api/demurrage/fmc/generate-charge-complaint",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );

      if (res.ok) {
        const data = (await res.json()) as FmcDossier;
        setFmcDossier(data);
        setActiveSubTab("DOSSIER");
        capturePersistenceMeta(data);
      }
    } catch (err) {
      console.error("Failed to generate FMC dossier:", err);
    }
  };

  const handleCopyText = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleLoadSavedEvaluation = (record: EngineEvaluationRecord) => {
    if (record.engineAction === "audit-invoice") {
      setAuditResult(record.resultPayload as unknown as StatutoryAuditResult);
      setActiveSubTab("STATUTORY");
    } else if (record.engineAction === "evaluate-clock-stoppage") {
      setClockResult(record.resultPayload as unknown as ClockAuditResult);
      setActiveSubTab("CLOCK");
    } else if (record.engineAction === "generate-charge-complaint") {
      setFmcDossier(record.resultPayload as unknown as FmcDossier);
      setActiveSubTab("DOSSIER");
    }
  };

  // ============================================================================
  // 3. RENDER
  // ============================================================================
  return (
    <div className="space-y-6">
      <EngineContextBar
        engineLabel="ADR 0051 FMC D&D Arbitrator"
        shipments={shipments}
        loadingShipments={loadingShipments}
        selectedShipmentId={selectedShipmentId}
        onSelectShipmentId={setSelectedShipmentId}
        activeShipment={activeShipment}
        evaluations={evaluations}
        loadingHistory={loadingHistory}
        onRefreshHistory={() => void refreshHistory()}
        onLoadEvaluation={handleLoadSavedEvaluation}
        onUpdateStatus={updateStatus}
        lastPersistedMeta={lastPersistedMeta}
      />

      {/* Header Banner */}
      <div className="bg-slate-800/80 border border-slate-700/80 rounded-xl p-6">
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-blue-500/10 border border-blue-500/20 rounded-lg text-blue-400">
              <ShieldAlert className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-100">
                FMC Ocean Demurrage & Detention Dispute Arbitrator
              </h2>
              <p className="text-xs text-slate-400">
                Ocean Shipping Reform Act of 2022 (OSRA-22) • 46 CFR Part 541
                Statutory Audit & Incentive Principle
              </p>
            </div>
          </div>
          <button
            onClick={handleRunStatutoryAudit}
            disabled={isAuditing}
            className="flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white rounded-lg text-xs font-semibold transition-all shadow-lg shadow-blue-600/20"
          >
            <RefreshCw
              className={`w-4 h-4 ${isAuditing ? "animate-spin" : ""}`}
            />
            {isAuditing
              ? "Auditing 13 Statutory Elements..."
              : "Run 46 CFR § 541 Statutory Audit"}
          </button>
        </div>
      </div>

      {/* Audit Status Bar */}
      {auditResult && (
        <div
          className={`border rounded-xl p-5 ${
            auditResult.isStatutoryVoid
              ? "bg-amber-500/10 border-amber-500/30 text-amber-200"
              : "bg-emerald-500/10 border-emerald-500/30 text-emerald-200"
          }`}
        >
          <div className="flex items-start gap-3">
            {auditResult.isStatutoryVoid ? (
              <AlertTriangle className="w-6 h-6 text-amber-400 shrink-0 mt-0.5" />
            ) : (
              <CheckCircle2 className="w-6 h-6 text-emerald-400 shrink-0 mt-0.5" />
            )}
            <div className="space-y-1">
              <div className="flex items-center gap-3">
                <span className="font-bold text-sm">
                  {auditResult.isStatutoryVoid
                    ? "STATUTORY DISCHARGE OF PAYMENT OBLIGATION (46 CFR § 541.4)"
                    : "100% STATUTORY COMPLIANCE CONFIRMED"}
                </span>
                <span className="text-xs px-2 py-0.5 rounded-full bg-slate-900/60 font-mono">
                  Score: {auditResult.complianceScorePercent}%
                </span>
              </div>
              <p className="text-xs text-slate-300">
                {auditResult.isStatutoryVoid
                  ? "This invoice omits required statutory data elements. Under federal law (46 CFR § 541.4), the billed party has zero legal liability to pay."
                  : "All 13 mandatory statutory elements are present and verified compliant."}
              </p>
              {auditResult.legalGroundsSummary.length > 0 && (
                <ul className="text-xs space-y-0.5 pt-2 list-disc list-inside text-amber-300/90 font-mono">
                  {auditResult.legalGroundsSummary.map((ground, i) => (
                    <li key={i}>{ground}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Sub-Navigation */}
      <div className="flex border-b border-slate-800 gap-2">
        <button
          onClick={() => setActiveSubTab("STATUTORY")}
          className={`px-4 py-2 text-xs font-semibold border-b-2 transition-all ${
            activeSubTab === "STATUTORY"
              ? "border-blue-500 text-blue-400 bg-blue-500/5"
              : "border-transparent text-slate-400 hover:text-slate-200"
          }`}
        >
          13 Statutory Elements Checklist
        </button>
        <button
          onClick={() => setActiveSubTab("CLOCK")}
          className={`px-4 py-2 text-xs font-semibold border-b-2 transition-all ${
            activeSubTab === "CLOCK"
              ? "border-blue-500 text-blue-400 bg-blue-500/5"
              : "border-transparent text-slate-400 hover:text-slate-200"
          }`}
        >
          Incentive Principle Clock-Stop Ledger
        </button>
        <button
          onClick={() => setActiveSubTab("DOSSIER")}
          className={`px-4 py-2 text-xs font-semibold border-b-2 transition-all ${
            activeSubTab === "DOSSIER"
              ? "border-blue-500 text-blue-400 bg-blue-500/5"
              : "border-transparent text-slate-400 hover:text-slate-200"
          }`}
        >
          FMC Part 502 Dispute Packet
        </button>
      </div>

      {/* Sub-Tab 1: 13 Statutory Elements */}
      {activeSubTab === "STATUTORY" && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {(auditResult?.elementAudits || []).map((elem) => (
            <div
              key={elem.elementId}
              className={`p-4 rounded-xl border flex items-start gap-3 transition-all ${
                elem.present
                  ? "bg-slate-800/40 border-slate-700/60"
                  : "bg-red-500/5 border-red-500/30"
              }`}
            >
              {elem.present ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <XCircle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
              )}
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-slate-200">
                    {elem.name}
                  </span>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 bg-slate-900 rounded text-slate-400">
                    {elem.cfrCitation}
                  </span>
                </div>
                <p className="text-xs text-slate-400">
                  Status:{" "}
                  <span
                    className={
                      elem.present
                        ? "text-emerald-400"
                        : "text-red-400 font-semibold"
                    }
                  >
                    {elem.present
                      ? `Verified (${elem.value || "Present"})`
                      : elem.violationMessage}
                  </span>
                </p>
              </div>
            </div>
          ))}

          {!auditResult && (
            <div className="col-span-2 text-center p-8 bg-slate-800/20 border border-slate-700/50 rounded-xl text-slate-400 text-xs">
              Click &quot;Run 46 CFR § 541 Statutory Audit&quot; above to
              evaluate this invoice against all 13 statutory elements.
            </div>
          )}
        </div>
      )}

      {/* Sub-Tab 2: Clock-Stopping Ledger */}
      {activeSubTab === "CLOCK" && (
        <div className="space-y-4">
          <div className="bg-slate-800/40 border border-slate-700/60 rounded-xl p-5">
            <h3 className="text-sm font-bold text-slate-200 flex items-center gap-2 mb-3">
              <Clock className="w-4 h-4 text-blue-400" />
              Terminal Clock-Stopping Events (Incentive Principle)
            </h3>
            <div className="space-y-2">
              {stopEvents.map((ev) => (
                <div
                  key={ev.id}
                  className="p-3 bg-slate-900/60 border border-slate-800 rounded-lg flex items-center justify-between text-xs"
                >
                  <div className="space-y-0.5">
                    <span className="font-bold text-amber-400">
                      {ev.reasonCode}
                    </span>
                    <p className="text-slate-300">{ev.description}</p>
                  </div>
                  <span className="font-mono text-slate-400">
                    {ev.startDate} → {ev.endDate}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {clockResult && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="p-4 bg-slate-800/40 border border-slate-700/60 rounded-xl text-center">
                <span className="text-xs text-slate-400">
                  Unlawful Clock-Stopped Days
                </span>
                <p className="text-xl font-bold text-amber-400">
                  {clockResult.unlawfulClockStoppedDays} days
                </p>
              </div>
              <div className="p-4 bg-slate-800/40 border border-slate-700/60 rounded-xl text-center">
                <span className="text-xs text-slate-400">
                  Lawful Demurrage Days
                </span>
                <p className="text-xl font-bold text-emerald-400">
                  {clockResult.lawfulDemurrageDays} days
                </p>
              </div>
              <div className="p-4 bg-slate-800/40 border border-slate-700/60 rounded-xl text-center">
                <span className="text-xs text-slate-400">Refund Demanded</span>
                <p className="text-xl font-bold text-blue-400">
                  {clockResult.currency} $
                  {clockResult.disputedRefundAmount.toFixed(2)}
                </p>
              </div>
            </div>
          )}

          <div className="flex justify-end">
            <button
              onClick={handleGenerateDossier}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-semibold transition-all flex items-center gap-2"
            >
              <FileText className="w-4 h-4" />
              Generate FMC Part 502 Dispute Dossier
            </button>
          </div>
        </div>
      )}

      {/* Sub-Tab 3: FMC Dispute Dossier */}
      {activeSubTab === "DOSSIER" && (
        <div className="space-y-4">
          {fmcDossier ? (
            <div className="bg-slate-800/40 border border-slate-700/60 rounded-xl p-6 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-700/80 pb-3">
                <div>
                  <span className="text-xs font-mono text-blue-400">
                    {fmcDossier.dossierId}
                  </span>
                  <h3 className="text-sm font-bold text-slate-100">
                    FMC Formal Charge Complaint Package
                  </h3>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() =>
                      handleCopyText(fmcDossier.formalDemandLetterText)
                    }
                    className="p-2 bg-slate-700/60 hover:bg-slate-700 text-slate-200 rounded-lg text-xs flex items-center gap-1.5 transition-all"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    {copied ? "Copied!" : "Copy Letter"}
                  </button>
                  <button
                    onClick={() => {
                      const blob = new Blob([fmcDossier.xmlComplaintEnvelope], {
                        type: "application/xml",
                      });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement("a");
                      a.href = url;
                      a.download = `${fmcDossier.dossierId}.xml`;
                      a.click();
                      URL.revokeObjectURL(url);
                    }}
                    className="p-2 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-xs flex items-center gap-1.5 transition-all"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download FMC XML
                  </button>
                </div>
              </div>

              {/* Demand Letter Preview */}
              <pre className="p-4 bg-slate-900/90 border border-slate-800 rounded-lg text-xs font-mono text-slate-300 overflow-x-auto whitespace-pre-wrap max-h-96">
                {fmcDossier.formalDemandLetterText}
              </pre>
            </div>
          ) : (
            <div className="text-center p-8 bg-slate-800/20 border border-slate-700/50 rounded-xl text-slate-400 text-xs">
              Click &quot;Generate FMC Part 502 Dispute Dossier&quot; to
              synthesize the legal dispute packet.
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default FmcArbitrator;
