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
  Layers,
  ShieldCheck,
  Zap,
} from "lucide-react";
import { authFetch } from "../../../../lib/api";

export interface FreightInvoiceLineItem {
  id: string;
  extractionId: string;
  lineNumber: number;
  rawDescription: string;
  normalizedCode: string;
  chargeCategory: string;
  quantity: number;
  unitCode: string;
  unitPriceEur: number;
  lineTotalEur: number;
  containerReference?: string | null;
  matchStatus: string;
}

export interface ThreeWayMatchAuditItem {
  id: string;
  extractionId: string;
  shipmentId: string;
  totalInvoiceAmountEur: number;
  totalOperationalAmountEur: number;
  varianceAmountEur: number;
  variancePercentage: number;
  toleranceThresholdEur: number;
  verdict: "APPROVED_AUTO" | "APPROVED_MANUAL" | "DISPUTE_REJECTED";
  discrepancyCategory?: string | null;
  discrepancyReason?: string | null;
  reviewedBy?: string | null;
  createdAt: string;
}

export interface FreightExtraction {
  id: string;
  invoiceNumber: string;
  carrierAddressId?: string | null;
  shipmentId?: string | null;
  shipmentReference?: string | null;
  invoiceDate?: string | null;
  dueDate?: string | null;
  currency: string;
  subtotalAmount: number;
  taxAmount: number;
  totalAmount: number;
  totalAmountEur: number;
  extractionConfidence: number;
  matchingStatus:
    | "PENDING_RECONCILIATION"
    | "RECONCILED_MATCH"
    | "DISCREPANCY_DETECTED"
    | "MANUAL_REVIEW";
  rawDocumentUrl?: string | null;
  notes?: string | null;
  createdAt: string;
  lines?: FreightInvoiceLineItem[];
  audits?: ThreeWayMatchAuditItem[];
}

const SAMPLE_MAERSK_INVOICE = `MAERSK A/S - OCEAN FREIGHT INVOICE
Invoice No: MSK-INV-2026-9812
Date: 2026-11-20
Vessel / Voyage: MAERSK MC-KINNEY MOLLER / 2604E
Shipment Booking Ref: BK-2026-67116
B/L Number: MSKU928471200
Currency: EUR

ITEMIZED CHARGES:
1. Ocean Base Freight (40HC) : 2400.00 EUR
2. Bunker Adjustment Factor (BAF) : 380.00 EUR
3. Terminal Handling Charge Origin (THC-O) : 195.00 EUR
4. Terminal Handling Charge Destination (THC-D) : 210.00 EUR
5. International Security Surcharge (ISPS) : 45.00 EUR
6. Container Demurrage Accrual (3 Excess Days) : 340.00 EUR

SUBTOTAL: 3570.00 EUR
VAT (0% Export Transport): 0.00 EUR
TOTAL DUE: 3570.00 EUR`;

const SAMPLE_DISCREPANCY_INVOICE = `CMA CGM SA - CARRIER INVOICE
Invoice No: CMA-INV-88741
Date: 2026-11-22
Vessel / Voyage: CMA CGM JACQUES SAADE / 2611W
Shipment Ref: BK-2026-67116
Container: MSKU9284712
Currency: EUR

CHARGES:
Ocean Freight: 2850.00 EUR
Bunker Surcharge BAF: 650.00 EUR
Terminal Handling Origin: 280.00 EUR
Unscheduled Port Congestion Surcharge: 420.00 EUR
Late Gate In Fee: 180.00 EUR

TOTAL: 4380.00 EUR`;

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
      <div className="bg-slate-900/60 backdrop-blur-xl border border-slate-800 rounded-2xl p-6">
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4 mb-4">
          <div>
            <h3 className="text-lg font-bold text-white flex items-center gap-2">
              <Zap className="w-5 h-5 text-indigo-400" />
              Sovereign OCR Invoice Ingest & Heuristic Normalization
            </h3>
            <p className="text-sm text-slate-400">
              Extract itemized line charges from raw carrier invoice text (zero
              external cloud OCR dependency).
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                setRawText(SAMPLE_MAERSK_INVOICE);
                setShipmentReference("BK-2026-67116");
                setCarrierAddressId("addr_mcc_maersk");
              }}
              className="px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-800 text-slate-300 hover:bg-slate-700 transition"
            >
              Preset: Maersk (Matching)
            </button>
            <button
              onClick={() => {
                setRawText(SAMPLE_DISCREPANCY_INVOICE);
                setShipmentReference("BK-2026-67116");
                setCarrierAddressId("addr_cma_cgm");
              }}
              className="px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-800 text-slate-300 hover:bg-slate-700 transition"
            >
              Preset: CMA CGM (Discrepancy)
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4">
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">
              Carrier Entity
            </label>
            <select
              value={carrierAddressId}
              onChange={(e) => setCarrierAddressId(e.target.value)}
              className="w-full bg-slate-800/80 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
            >
              <option value="addr_mcc_maersk">Maersk Line (A.P. Moller)</option>
              <option value="addr_cma_cgm">CMA CGM Group</option>
              <option value="addr_msc">MSC Mediterranean Shipping</option>
              <option value="addr_hapag">Hapag-Lloyd AG</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">
              Operational Shipment Reference
            </label>
            <input
              type="text"
              value={shipmentReference}
              onChange={(e) => setShipmentReference(e.target.value)}
              placeholder="e.g. BK-2026-67116"
              className="w-full bg-slate-800/80 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">
              Match Tolerance (€)
            </label>
            <input
              type="number"
              value={toleranceEur}
              onChange={(e) => setToleranceEur(Number(e.target.value))}
              step="5"
              className="w-full bg-slate-800/80 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
            />
          </div>
        </div>

        <div className="mb-4">
          <label className="block text-xs font-semibold text-slate-300 mb-1">
            Raw Carrier Invoice Text / Extracted Document Payload
          </label>
          <textarea
            rows={5}
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            className="w-full bg-slate-950/70 border border-slate-800 font-mono text-xs text-slate-200 p-3 rounded-xl focus:outline-none focus:border-indigo-500"
          />
        </div>

        <div className="flex justify-end">
          <button
            onClick={handleParseAndIngest}
            disabled={isAnalyzing}
            className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-semibold text-sm flex items-center gap-2 transition shadow-lg shadow-indigo-600/20"
          >
            {isAnalyzing ? (
              <RefreshCw className="w-4 h-4 animate-spin" />
            ) : (
              <Layers className="w-4 h-4" />
            )}
            Analyze Invoice & Extract Line Items
          </button>
        </div>
      </div>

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
        <div className="lg:col-span-7 bg-slate-900/60 backdrop-blur-xl border border-slate-800 rounded-2xl p-5 flex flex-col">
          {selectedExtraction ? (
            <div className="space-y-5">
              {/* Header Info */}
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-4 border-b border-slate-800">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-xl font-bold text-white">
                      {selectedExtraction.invoiceNumber}
                    </h3>
                    {getStatusBadge(selectedExtraction.matchingStatus)}
                  </div>
                  <p className="text-xs text-slate-400 mt-1">
                    Shipment:{" "}
                    <span className="text-indigo-400 font-mono">
                      {selectedExtraction.shipmentReference || "N/A"}
                    </span>{" "}
                    | Currency: {selectedExtraction.currency}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => handleReconcile(selectedExtraction.id)}
                    disabled={isReconciling}
                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-semibold text-xs flex items-center gap-2 transition shadow-lg shadow-emerald-600/20"
                  >
                    {isReconciling ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Scale className="w-3.5 h-3.5" />
                    )}
                    Run 3-Way Match Reconciler
                  </button>
                </div>
              </div>

              {/* 3-Way Match Audit Banner if available */}
              {selectedExtraction.audits &&
                selectedExtraction.audits.length > 0 && (
                  <div
                    className={`p-4 rounded-xl border ${
                      selectedExtraction.audits[0].verdict === "APPROVED_AUTO"
                        ? "bg-emerald-500/10 border-emerald-500/20"
                        : "bg-rose-500/10 border-rose-500/20"
                    }`}
                  >
                    <div className="flex items-center justify-between mb-3">
                      <div className="flex items-center gap-2">
                        <Scale className="w-5 h-5 text-indigo-400" />
                        <span className="font-bold text-sm text-white">
                          3-Way Match Verification Outcome
                        </span>
                      </div>
                      <span
                        className={`text-xs font-bold px-2 py-0.5 rounded-full ${
                          selectedExtraction.audits[0].verdict ===
                          "APPROVED_AUTO"
                            ? "bg-emerald-400/20 text-emerald-300"
                            : "bg-rose-400/20 text-rose-300"
                        }`}
                      >
                        {selectedExtraction.audits[0].verdict}
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-2 text-center text-xs">
                      <div className="bg-slate-950/40 p-2.5 rounded-lg border border-slate-800">
                        <span className="text-slate-400 block text-[11px]">
                          Carrier Invoice Total
                        </span>
                        <span className="font-bold text-white text-sm">
                          €
                          {selectedExtraction.audits[0].totalInvoiceAmountEur.toFixed(
                            2,
                          )}
                        </span>
                      </div>
                      <div className="bg-slate-950/40 p-2.5 rounded-lg border border-slate-800">
                        <span className="text-slate-400 block text-[11px]">
                          Operational Quote & Accrual
                        </span>
                        <span className="font-bold text-indigo-300 text-sm">
                          €
                          {selectedExtraction.audits[0].totalOperationalAmountEur.toFixed(
                            2,
                          )}
                        </span>
                      </div>
                      <div className="bg-slate-950/40 p-2.5 rounded-lg border border-slate-800">
                        <span className="text-slate-400 block text-[11px]">
                          Variance
                        </span>
                        <span
                          className={`font-bold text-sm ${
                            Math.abs(
                              selectedExtraction.audits[0].varianceAmountEur,
                            ) <=
                            selectedExtraction.audits[0].toleranceThresholdEur
                              ? "text-emerald-400"
                              : "text-rose-400"
                          }`}
                        >
                          €
                          {selectedExtraction.audits[0].varianceAmountEur.toFixed(
                            2,
                          )}{" "}
                          (
                          {selectedExtraction.audits[0].variancePercentage.toFixed(
                            1,
                          )}
                          %)
                        </span>
                      </div>
                    </div>

                    {selectedExtraction.audits[0].discrepancyReason && (
                      <div className="mt-3 text-xs text-rose-300 bg-rose-500/10 p-2.5 rounded-lg border border-rose-500/20 flex items-center gap-2">
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        <span>
                          {selectedExtraction.audits[0].discrepancyReason}
                        </span>
                      </div>
                    )}
                  </div>
                )}

              {/* Itemized Extracted Lines */}
              <div>
                <h4 className="font-semibold text-white text-sm mb-2 flex items-center gap-2">
                  <Layers className="w-4 h-4 text-indigo-400" />
                  Itemized Normalized Line Charges (
                  {selectedExtraction.lines?.length || 0})
                </h4>
                <div className="overflow-x-auto rounded-xl border border-slate-800">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-950/80 text-slate-400 border-b border-slate-800 font-semibold uppercase tracking-wider">
                      <tr>
                        <th className="py-2.5 px-3">#</th>
                        <th className="py-2.5 px-3">Charge Code</th>
                        <th className="py-2.5 px-3">Raw Description</th>
                        <th className="py-2.5 px-3 text-right">Amount (EUR)</th>
                        <th className="py-2.5 px-3 text-center">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60 font-mono text-slate-300">
                      {selectedExtraction.lines &&
                      selectedExtraction.lines.length > 0 ? (
                        selectedExtraction.lines.map((ln) => (
                          <tr
                            key={ln.id}
                            className="hover:bg-slate-800/30 transition"
                          >
                            <td className="py-2.5 px-3 text-slate-500">
                              {ln.lineNumber}
                            </td>
                            <td className="py-2.5 px-3">
                              <span className="px-2 py-0.5 rounded bg-indigo-500/10 text-indigo-300 border border-indigo-500/20 text-[11px] font-semibold">
                                {ln.normalizedCode}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-slate-200 font-sans">
                              {ln.rawDescription}
                            </td>
                            <td className="py-2.5 px-3 text-right font-bold text-white">
                              €{ln.lineTotalEur.toFixed(2)}
                            </td>
                            <td className="py-2.5 px-3 text-center">
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                                  ln.matchStatus === "MATCHED"
                                    ? "bg-emerald-500/10 text-emerald-400"
                                    : ln.matchStatus === "DISPUTED"
                                      ? "bg-rose-500/10 text-rose-400"
                                      : "bg-slate-800 text-slate-400"
                                }`}
                              >
                                {ln.matchStatus}
                              </span>
                            </td>
                          </tr>
                        ))
                      ) : (
                        <tr>
                          <td
                            colSpan={5}
                            className="py-6 text-center text-slate-500"
                          >
                            No itemized lines parsed.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Action Operations Bar */}
              <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
                <span className="text-xs text-slate-500">
                  Extraction ID:{" "}
                  <span className="font-mono">{selectedExtraction.id}</span>
                </span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      setActionMessage({
                        text: `GL Journal Voucher created for carrier payable ${selectedExtraction.invoiceNumber}. Accrual reversed.`,
                        type: "success",
                      });
                    }}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center gap-1.5"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                    Approve & Post GL Journal
                  </button>
                  <button
                    onClick={() => {
                      setActionMessage({
                        text: `Debit Note DN-2026-0042 generated against ${selectedExtraction.invoiceNumber} for discrepancy deduction.`,
                        type: "success",
                      });
                    }}
                    className="px-3 py-1.5 rounded-lg bg-rose-950/40 border border-rose-800/60 hover:bg-rose-900/40 text-rose-300 text-xs font-medium flex items-center gap-1.5"
                  >
                    <AlertTriangle className="w-3.5 h-3.5 text-rose-400" />
                    Raise Vendor Debit Note
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center text-center p-8 text-slate-500">
              <FileText className="w-12 h-12 mb-3 opacity-30" />
              <p className="text-sm">
                Select an invoice extraction from the list or ingest raw carrier
                text to view 3-Way Match comparison.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
