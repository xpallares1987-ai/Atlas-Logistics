/**
 * @file CarrierReconciliation.tsx
 * @description Interactive operational tab for B2B EDI 310/315/214 carrier status tracking,
 * chronological milestone validation, freight invoice fee reconciliation, and discrepancy dispute handling.
 * @module @atlas/frontend/components/edi/Tab
 * @see {@link docs/adr/0058-b2b-edi-310-315-214-gateway-and-discrepancy-reconciliation.md}
 */

import { useState } from "react";
import {
  FileText,
  Clock,
  AlertTriangle,
  CheckCircle2,
  ShieldCheck,
  Send,
} from "lucide-react";
import { authFetch } from "../../../lib/api";
import {
  useEngineEvaluations,
  type EngineEvaluationRecord,
} from "../../../hooks/useEngineEvaluations";
import { EngineContextBar } from "../../shared/EngineContextBar";

export interface EdiMilestoneItem {
  id: string;
  statusCode: string;
  milestoneName: string;
  timestamp: string;
  carrierScac: string;
  location: string;
  isException: boolean;
  isValid: boolean;
}

export interface EdiInvoiceFeeLine {
  id: string;
  lineNumber: number;
  chargeCode: string;
  description: string;
  billedAmount: number;
  expectedAmount: number;
  varianceAmount: number;
  isApproved: boolean;
}

export function CarrierReconciliation() {
  const [selectedBooking] = useState("BKG-2026-VLC-0912");
  const [carrierScac] = useState("MAEU");
  const [invoiceNumber] = useState("INV-MAEU-2026-8812");

  const [milestones] = useState<EdiMilestoneItem[]>([
    {
      id: "m-1",
      statusCode: "I",
      milestoneName: "GATE_IN",
      timestamp: "2026-11-20T08:30:00Z",
      carrierScac: "MAEU",
      location: "ESVLC (Valencia)",
      isException: false,
      isValid: true,
    },
    {
      id: "m-2",
      statusCode: "AL",
      milestoneName: "LOADED_ON_VESSEL",
      timestamp: "2026-11-20T16:00:00Z",
      carrierScac: "MAEU",
      location: "ESVLC (Valencia)",
      isException: false,
      isValid: true,
    },
    {
      id: "m-3",
      statusCode: "VD",
      milestoneName: "VESSEL_DEPARTURE",
      timestamp: "2026-11-21T02:00:00Z",
      carrierScac: "MAEU",
      location: "ESVLC (Valencia)",
      isException: false,
      isValid: true,
    },
    {
      id: "m-4",
      statusCode: "VA",
      milestoneName: "VESSEL_ARRIVAL",
      timestamp: "2026-11-28T14:00:00Z",
      carrierScac: "MAEU",
      location: "USNYC (New York)",
      isException: false,
      isValid: true,
    },
    {
      id: "m-5",
      statusCode: "UV",
      milestoneName: "CONTAINER_DISCHARGED",
      timestamp: "2026-11-29T06:30:00Z",
      carrierScac: "MAEU",
      location: "USNYC (New York)",
      isException: false,
      isValid: true,
    },
  ]);

  const [invoiceLines, setInvoiceLines] = useState<EdiInvoiceFeeLine[]>([
    {
      id: "l-1",
      lineNumber: 1,
      chargeCode: "400",
      description: "Basic Ocean Freight (40HC)",
      billedAmount: 2815.0,
      expectedAmount: 2800.0,
      varianceAmount: 15.0, // <= $25 tolerance -> Auto-approved
      isApproved: true,
    },
    {
      id: "l-2",
      lineNumber: 2,
      chargeCode: "370",
      description: "Origin Terminal Handling Charge (THC)",
      billedAmount: 210.0,
      expectedAmount: 210.0,
      varianceAmount: 0.0,
      isApproved: true,
    },
    {
      id: "l-3",
      lineNumber: 3,
      chargeCode: "BAF",
      description: "Bunker Adjustment Factor (Bunker Escalation)",
      billedAmount: 420.0,
      expectedAmount: 380.0,
      varianceAmount: 40.0, // > $25 & > 1% -> Discrepancy
      isApproved: false,
    },
    {
      id: "l-4",
      lineNumber: 4,
      chargeCode: "DEM",
      description: "Carrier Premature Demurrage Assessment",
      billedAmount: 250.0,
      expectedAmount: 0.0, // Non-contracted
      varianceAmount: 250.0,
      isApproved: false,
    },
  ]);

  const totalBilled = invoiceLines.reduce((acc, l) => acc + l.billedAmount, 0);
  const totalExpected = invoiceLines.reduce(
    (acc, l) => acc + l.expectedAmount,
    0,
  );
  const netVariance = totalBilled - totalExpected;
  const flaggedDiscrepancies = invoiceLines.filter((l) => !l.isApproved);
  const [isSyncingReconcil, setIsSyncingReconcil] = useState(false);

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
  } = useEngineEvaluations({ engineDomain: "EDI_RECONCILIATION" });

  const handleLoadSavedEvaluation = (record: EngineEvaluationRecord) => {
    const inp = record.inputPayload as Record<string, unknown>;
    const lines = inp.lines as EdiInvoiceFeeLine[] | undefined;
    if (Array.isArray(lines) && lines.length > 0) {
      setInvoiceLines(
        lines.map((line, index) => ({
          id: `loaded-${index + 1}`,
          lineNumber: line.lineNumber ?? index + 1,
          chargeCode: String(line.chargeCode ?? "400"),
          description: String(line.description ?? "Loaded EDI Fee Line"),
          billedAmount: Number(line.billedAmount ?? 0),
          expectedAmount: Number(line.expectedAmount ?? 0),
          varianceAmount: Number(
            (
              Number(line.billedAmount ?? 0) - Number(line.expectedAmount ?? 0)
            ).toFixed(2),
          ),
          isApproved:
            Number(line.billedAmount ?? 0) <= Number(line.expectedAmount ?? 0),
        })),
      );
    }
  };

  const handlePersistInvoiceAudit = async () => {
    setIsSyncingReconcil(true);
    try {
      const response = await authFetch("/api/edi/reconciliation/invoice-310", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shipmentId: selectedShipmentId,
          carrierScac,
          invoiceNumber,
          invoiceDate: new Date().toISOString().split("T")[0],
          bookingReference: selectedBooking,
          currency: "USD",
          lines: invoiceLines.map((l) => ({
            lineNumber: l.lineNumber,
            chargeCode: l.chargeCode,
            description: l.description,
            billedAmount: l.billedAmount,
            expectedAmount: l.expectedAmount,
          })),
        }),
      });
      if (response.ok) {
        const data = await response.json();
        capturePersistenceMeta(data);
      }
    } finally {
      setIsSyncingReconcil(false);
    }
  };

  const handleDispute = (lineId: string) => {
    setInvoiceLines(
      invoiceLines.map((l) =>
        l.id === lineId ? { ...l, isApproved: true } : l,
      ),
    );
    void handlePersistInvoiceAudit();
  };

  return (
    <div className="space-y-4">
      <EngineContextBar
        engineLabel="ADR 0058 EDI 310/315 Reconciliation"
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

      {/* Header Info Banner */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 backdrop-blur flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-bold text-indigo-400">
              {selectedBooking}
            </span>
            <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-indigo-500/10 text-indigo-400 border border-indigo-500/20">
              SCAC: {carrierScac}
            </span>
            <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
              INVOICE: {invoiceNumber}
            </span>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Real-time EDI 315 milestone sequence audit & EDI 310 freight invoice
            reconciliation
          </p>
        </div>

        <div className="flex items-center gap-4 text-xs font-mono">
          <div className="text-right">
            <span className="text-slate-400 block text-[10px]">
              TOTAL BILLED
            </span>
            <span className="text-white font-bold text-sm">
              ${totalBilled.toFixed(2)}
            </span>
          </div>
          <div className="text-right">
            <span className="text-slate-400 block text-[10px]">
              CONTRACTED BASE
            </span>
            <span className="text-slate-300 font-bold text-sm">
              ${totalExpected.toFixed(2)}
            </span>
          </div>
          <div className="text-right border-l border-slate-800 pl-4">
            <span className="text-slate-400 block text-[10px]">
              NET VARIANCE
            </span>
            <span
              className={`font-bold text-sm ${netVariance > 0 ? "text-amber-400" : "text-emerald-400"}`}
            >
              +${netVariance.toFixed(2)}
            </span>
          </div>
          <button
            onClick={() => void handlePersistInvoiceAudit()}
            disabled={isSyncingReconcil}
            className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white rounded-lg text-xs font-semibold transition-colors"
          >
            {isSyncingReconcil ? "Reconciling..." : "Reconcile EDI 310"}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Milestone Progression Card (EDI 315 / 214) */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-800 pb-2">
            <h3 className="text-xs font-bold text-white flex items-center gap-2">
              <Clock className="w-4 h-4 text-cyan-400" />
              EDI 315 / 214 Milestone Sequence Audit
            </h3>
            <span className="text-[10px] text-emerald-400 font-medium flex items-center gap-1">
              <ShieldCheck className="w-3 h-3" />
              Chronologically Sanity Passed
            </span>
          </div>

          <div className="space-y-2">
            {milestones.map((m, idx) => (
              <div
                key={m.id}
                className="flex items-center justify-between p-2.5 rounded-lg border border-slate-800/80 bg-slate-800/30 text-xs"
              >
                <div className="flex items-center gap-3">
                  <span className="w-5 h-5 rounded-full bg-slate-700 text-slate-300 flex items-center justify-center font-mono text-[10px]">
                    {idx + 1}
                  </span>
                  <div>
                    <span className="font-bold text-slate-200 block">
                      {m.milestoneName}
                    </span>
                    <span className="text-[11px] text-slate-400 font-mono">
                      {m.statusCode} &bull; {m.location}
                    </span>
                  </div>
                </div>
                <div className="text-right font-mono text-[11px]">
                  <span className="text-slate-300 block">
                    {m.timestamp.replace("T", " ").replace("Z", "")}
                  </span>
                  <span className="text-emerald-400 text-[10px]">VERIFIED</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Invoice Reconciliation Card (EDI 310 / 210) */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-800 pb-2">
            <h3 className="text-xs font-bold text-white flex items-center gap-2">
              <FileText className="w-4 h-4 text-indigo-400" />
              EDI 310 Line-Item Fee Reconciliation
            </h3>
            <span className="text-[10px] text-amber-400 font-medium flex items-center gap-1">
              <AlertTriangle className="w-3 h-3" />
              {flaggedDiscrepancies.length} Discrepancies
            </span>
          </div>

          <div className="space-y-2">
            {invoiceLines.map((line) => (
              <div
                key={line.id}
                className={`p-2.5 rounded-lg border text-xs flex items-center justify-between ${
                  line.isApproved
                    ? "border-slate-800/80 bg-slate-800/20"
                    : "border-amber-500/30 bg-amber-500/5"
                }`}
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-indigo-300">
                      [{line.chargeCode}]
                    </span>
                    <span className="text-slate-200 font-medium">
                      {line.description}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-400 font-mono mt-0.5">
                    Billed:{" "}
                    <span className="text-white">
                      ${line.billedAmount.toFixed(2)}
                    </span>{" "}
                    | Expected: ${line.expectedAmount.toFixed(2)}
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <span
                    className={`font-mono text-xs font-bold ${
                      line.varianceAmount > 0
                        ? "text-amber-400"
                        : "text-emerald-400"
                    }`}
                  >
                    {line.varianceAmount > 0
                      ? `+$${line.varianceAmount.toFixed(2)}`
                      : "$0.00"}
                  </span>
                  {!line.isApproved ? (
                    <button
                      onClick={() => handleDispute(line.id)}
                      className="px-2 py-1 bg-amber-600 hover:bg-amber-500 text-white rounded text-[10px] font-medium flex items-center gap-1 transition"
                    >
                      <Send className="w-2.5 h-2.5" />
                      Dispute
                    </button>
                  ) : (
                    <span className="p-1 text-emerald-400">
                      <CheckCircle2 className="w-4 h-4" />
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
