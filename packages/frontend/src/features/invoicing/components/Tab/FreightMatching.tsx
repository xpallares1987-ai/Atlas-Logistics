/**
 * @file FreightMatching.tsx
 * @description Cockpit tab for layout-aware freight invoice OCR extraction,
 * line-item normalization, and automated 3-Way Match reconciliation against operational quotes and demurrage.
 * @module @atlas/frontend/features/invoicing/components/Tab
 * @see {@link docs/adr/0045-freight-invoice-ocr-extraction-and-3way-match-reconciler.md}
 */

import { useState, useEffect, useCallback } from "react";
import {
  FileText,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Search,
  Scale,
  TrendingDown,
  ShieldCheck,
} from "lucide-react";
import { authFetch } from "../../../../lib/api";
import {
  SAMPLE_MAERSK_INVOICE,
  type FreightExtraction,
} from "./FreightMatching/types";
import { FreightIngestForm } from "./FreightMatching/Panel/IngestForm";
import { FreightExtractionInspector } from "./FreightMatching/Panel/ExtractionInspector";

export type * from "./FreightMatching/types";

export function FreightMatching() {
  const [extractions, setExtractions] = useState<FreightExtraction[]>([]);
  const [selectedExtraction, setSelectedExtraction] =
    useState<FreightExtraction | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false);
  const [isReconciling, setIsReconciling] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");

  // Ingestion form state
  const [rawText, setRawText] = useState<string>(SAMPLE_MAERSK_INVOICE);
  const [carrierAddressId, setCarrierAddressId] =
    useState<string>("addr_mcc_maersk");
  const [shipmentReference, setShipmentReference] =
    useState<string>("BK-2026-67116");
  const [toleranceEur, setToleranceEur] = useState<number>(25.0);
  const [actionMessage, setActionMessage] = useState<{
    text: string;
    type: "success" | "error";
  } | null>(null);

  const fetchExtractions = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await authFetch(
        "/api/financial/freight-matching/extractions",
      );
      if (res.ok) {
        const json = await res.json();
        setExtractions(json.data || []);
        if (json.data && json.data.length > 0 && !selectedExtraction) {
          fetchExtractionDetails(json.data[0].id);
        }
      }
    } catch (err) {
      console.error("Failed to load extractions:", err);
    } finally {
      setIsLoading(false);
    }
  }, [selectedExtraction]);

  const fetchExtractionDetails = async (id: string) => {
    try {
      const res = await authFetch(
        `/api/financial/freight-matching/extractions/${id}`,
      );
      if (res.ok) {
        const json = await res.json();
        setSelectedExtraction(json.data);
      }
    } catch (err) {
      console.error("Failed to fetch extraction details:", err);
    }
  };

  useEffect(() => {
    fetchExtractions();
  }, [fetchExtractions]);

  const handleParseAndIngest = async () => {
    if (!rawText.trim()) return;
    setIsAnalyzing(true);
    setActionMessage(null);
    try {
      const res = await authFetch(
        "/api/financial/freight-matching/extractions/parse",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            rawText,
            carrierAddressId,
            shipmentReference,
          }),
        },
      );
      if (res.ok) {
        const json = await res.json();
        setActionMessage({
          text: `Invoice '${json.data.invoiceNumber}' parsed successfully with ${json.data.lines?.length || 0} line items.`,
          type: "success",
        });
        await fetchExtractions();
        if (json.data.id) {
          await fetchExtractionDetails(json.data.id);
        }
      } else {
        const errJson = await res.json();
        setActionMessage({
          text: errJson.message || "Failed to parse invoice text.",
          type: "error",
        });
      }
    } catch (err: unknown) {
      setActionMessage({
        text: err instanceof Error ? err.message : String(err),
        type: "error",
      });
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleReconcile = async (extractionId: string) => {
    setIsReconciling(true);
    setActionMessage(null);
    try {
      const res = await authFetch(
        `/api/financial/freight-matching/extractions/${extractionId}/reconcile`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ toleranceThresholdEur: toleranceEur }),
        },
      );
      if (res.ok) {
        const json = await res.json();
        setActionMessage({
          text: `3-Way Match reconciliation complete. Verdict: ${json.data.verdict} (Variance: €${json.data.varianceAmountEur.toFixed(2)})`,
          type: "success",
        });
        await fetchExtractionDetails(extractionId);
        await fetchExtractions();
      } else {
        const errJson = await res.json();
        setActionMessage({
          text: errJson.message || "Reconciliation failed.",
          type: "error",
        });
      }
    } catch (err: unknown) {
      setActionMessage({
        text: err instanceof Error ? err.message : String(err),
        type: "error",
      });
    } finally {
      setIsReconciling(false);
    }
  };

  // KPIs
  const totalAnalyzed = extractions.length;
  const autoApprovedCount = extractions.filter(
    (e) =>
      e.matchingStatus === "RECONCILED_MATCH" ||
      e.audits?.some((a) => a.verdict === "APPROVED_AUTO"),
  ).length;
  const autoApprovalRate =
    totalAnalyzed > 0
      ? Math.round((autoApprovedCount / totalAnalyzed) * 100)
      : 0;
  const activeDiscrepancies = extractions.filter(
    (e) =>
      e.matchingStatus === "DISCREPANCY_DETECTED" ||
      e.audits?.some((a) => a.verdict === "DISPUTE_REJECTED"),
  ).length;
  const interceptedSavings = extractions
    .flatMap((e) => e.audits || [])
    .filter((a) => a.verdict === "DISPUTE_REJECTED" && a.varianceAmountEur > 0)
    .reduce((sum, a) => sum + a.varianceAmountEur, 0);

  const filteredExtractions = extractions.filter((ext) => {
    const matchesSearch =
      (ext.invoiceNumber || "")
        .toLowerCase()
        .includes(searchQuery.toLowerCase()) ||
      (ext.shipmentReference || "")
        .toLowerCase()
        .includes(searchQuery.toLowerCase());
    const matchesStatus =
      statusFilter === "ALL" || ext.matchingStatus === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "RECONCILED_MATCH":
      case "APPROVED_AUTO":
        return (
          <span className="px-2.5 py-1 text-xs font-semibold rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5" /> Auto-Matched
          </span>
        );
      case "DISCREPANCY_DETECTED":
      case "DISPUTE_REJECTED":
        return (
          <span className="px-2.5 py-1 text-xs font-semibold rounded-full bg-rose-500/10 text-rose-400 border border-rose-500/20 flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5" /> Discrepancy
          </span>
        );
      case "MANUAL_REVIEW":
        return (
          <span className="px-2.5 py-1 text-xs font-semibold rounded-full bg-amber-500/10 text-amber-400 border border-amber-500/20 flex items-center gap-1.5">
            <Scale className="w-3.5 h-3.5" /> Manual Review
          </span>
        );
      default:
        return (
          <span className="px-2.5 py-1 text-xs font-semibold rounded-full bg-slate-500/10 text-slate-300 border border-slate-500/20 flex items-center gap-1.5">
            <FileText className="w-3.5 h-3.5" /> Ingested
          </span>
        );
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. Hero KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-slate-900/60 backdrop-blur-xl border border-slate-800 p-5 rounded-2xl">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Freight Invoices Ingested
            </span>
            <FileText className="w-5 h-5 text-indigo-400" />
          </div>
          <div className="text-2xl font-bold text-white">{totalAnalyzed}</div>
          <p className="text-xs text-slate-500 mt-1">
            Processed via pure domain heuristic OCR
          </p>
        </div>

        <div className="bg-slate-900/60 backdrop-blur-xl border border-slate-800 p-5 rounded-2xl">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Auto-Approval Rate
            </span>
            <ShieldCheck className="w-5 h-5 text-emerald-400" />
          </div>
          <div className="text-2xl font-bold text-emerald-400">
            {autoApprovalRate}%
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Zero-touch 3-Way Match within tolerance
          </p>
        </div>

        <div className="bg-slate-900/60 backdrop-blur-xl border border-slate-800 p-5 rounded-2xl">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Active Discrepancies
            </span>
            <AlertTriangle className="w-5 h-5 text-rose-400" />
          </div>
          <div className="text-2xl font-bold text-rose-400">
            {activeDiscrepancies}
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Pending dispute or debit note generation
          </p>
        </div>

        <div className="bg-slate-900/60 backdrop-blur-xl border border-slate-800 p-5 rounded-2xl">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Overcharges Intercepted
            </span>
            <TrendingDown className="w-5 h-5 text-amber-400" />
          </div>
          <div className="text-2xl font-bold text-amber-400">
            €
            {interceptedSavings.toLocaleString(undefined, {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Savings preserved from billing leakage
          </p>
        </div>
      </div>

      {actionMessage && (
        <div
          className={`p-4 rounded-xl border flex items-center justify-between ${
            actionMessage.type === "success"
              ? "bg-emerald-500/10 border-emerald-500/20 text-emerald-300"
              : "bg-rose-500/10 border-rose-500/20 text-rose-300"
          }`}
        >
          <div className="flex items-center gap-2">
            {actionMessage.type === "success" ? (
              <CheckCircle2 className="w-5 h-5" />
            ) : (
              <AlertTriangle className="w-5 h-5" />
            )}
            <span className="text-sm font-medium">{actionMessage.text}</span>
          </div>
          <button
            onClick={() => setActionMessage(null)}
            className="text-xs opacity-70 hover:opacity-100"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* 2. Text Ingestion & Parsing Area */}
      <FreightIngestForm
        rawText={rawText}
        setRawText={setRawText}
        carrierAddressId={carrierAddressId}
        setCarrierAddressId={setCarrierAddressId}
        shipmentReference={shipmentReference}
        setShipmentReference={setShipmentReference}
        toleranceEur={toleranceEur}
        setToleranceEur={setToleranceEur}
        isAnalyzing={isAnalyzing}
        onParseAndIngest={handleParseAndIngest}
      />

      {/* 3. Main Workspace: Extractions Table & 3-Way Reconciliation Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left List (5 cols) */}
        <div className="lg:col-span-5 bg-slate-900/60 backdrop-blur-xl border border-slate-800 rounded-2xl p-5 flex flex-col">
          <div className="flex items-center justify-between mb-4">
            <h4 className="font-bold text-white text-base">
              Parsed Invoices ({filteredExtractions.length})
            </h4>
            <div className="flex items-center gap-2">
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="bg-slate-800 border border-slate-700 text-xs text-slate-300 rounded-lg px-2 py-1"
              >
                <option value="ALL">All Status</option>
                <option value="RECONCILED_MATCH">Auto-Matched</option>
                <option value="DISCREPANCY_DETECTED">Discrepancy</option>
                <option value="PENDING_RECONCILIATION">Pending</option>
              </select>
              <button
                onClick={fetchExtractions}
                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`}
                />
              </button>
            </div>
          </div>

          <div className="relative mb-3">
            <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-500" />
            <input
              type="text"
              placeholder="Search by invoice # or shipment ref..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-slate-950/60 border border-slate-800 pl-9 pr-3 py-1.5 text-xs text-white rounded-xl focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div className="space-y-2 overflow-y-auto max-h-[480px] pr-1">
            {filteredExtractions.length === 0 ? (
              <div className="text-center py-12 text-slate-500 text-sm">
                No freight invoice extractions match the filter.
              </div>
            ) : (
              filteredExtractions.map((ext) => {
                const isSelected = selectedExtraction?.id === ext.id;
                return (
                  <div
                    key={ext.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => fetchExtractionDetails(ext.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        fetchExtractionDetails(ext.id);
                      }
                    }}
                    className={`p-3.5 rounded-xl border cursor-pointer transition ${
                      isSelected
                        ? "bg-indigo-600/10 border-indigo-500/40 shadow-sm"
                        : "bg-slate-950/40 border-slate-800/80 hover:bg-slate-800/40"
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="font-semibold text-sm text-white">
                        {ext.invoiceNumber}
                      </span>
                      {getStatusBadge(ext.matchingStatus)}
                    </div>
                    <div className="flex items-center justify-between text-xs text-slate-400">
                      <span>Ref: {ext.shipmentReference || "N/A"}</span>
                      <span className="font-bold text-slate-200">
                        €{ext.totalAmountEur.toFixed(2)}
                      </span>
                    </div>
                    <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500">
                      <span>Conf: {ext.extractionConfidence}%</span>
                      <span>
                        {new Date(ext.createdAt).toLocaleDateString()}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right Details & Reconciler (7 cols) */}
        <FreightExtractionInspector
          selectedExtraction={selectedExtraction}
          isReconciling={isReconciling}
          renderStatusBadge={getStatusBadge}
          onReconcile={handleReconcile}
          onNotifyAction={setActionMessage}
        />
      </div>
    </div>
  );
}
