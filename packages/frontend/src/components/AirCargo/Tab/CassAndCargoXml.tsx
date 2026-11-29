/**
 * @file CassAndCargoXml.tsx
 * @description Air cargo operations cockpit tab for IATA Cargo-XML messaging (XFWB, XFHL, XFSU), Modulo-7 check digit verification, and automated CASS airline billing 3-way variance reconciliation.
 * @module @atlas/frontend/components/AirCargo/Tab
 * @see {@link docs/adr/0048-iata-cargo-xml-gateway-and-cass-billing-settlement-engine.md}
 */

import React, { useState, useEffect } from "react";
import {
  FileText,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Send,
  FileCode2,
  ShieldCheck,
  Check,
  Copy,
  Receipt,
} from "lucide-react";
import { authFetch } from "../../../lib/api";

interface CassStatementBatch {
  id: string;
  airlineCode: string;
  airlineName: string;
  billingPeriod: string;
  currency: string;
  totalAwbsCount: number;
  exactMatchCount: number;
  discrepancyCount: number;
  totalForwarderAmount: number;
  totalAirlineAmount: number;
  totalNetVariance: number;
  status: string;
  createdAt: string;
}

interface CassReconciliationResult {
  awbNumber: string;
  weightVarianceKg: number;
  rateVariance: number;
  amountVarianceEur: number;
  status: string;
  isMatched: boolean;
  discrepancies: string[];
}

export function CassAndCargoXml() {
  const [activeSubTab, setActiveSubTab] = useState<"cass" | "cargo_xml">(
    "cass",
  );
  const [cassBatches, setCassBatches] = useState<CassStatementBatch[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [copiedHash, setCopiedHash] = useState<string | null>(null);

  // CASS Reconciler form state
  const [airlineCode, setAirlineCode] = useState<string>("074");
  const [airlineName, setAirlineName] = useState<string>(
    "Iberia Lineas Aereas de Espana",
  );
  const [billingPeriod, setBillingPeriod] = useState<string>("2026-11-B2");
  const [toleranceEur, setToleranceEur] = useState<number>(1.0);
  const [reconciliationReport, setReconciliationReport] = useState<{
    totalLines: number;
    matchedLines: number;
    discrepancyLines: number;
    totalBilledEur: number;
    totalExpectedEur: number;
    totalVarianceEur: number;
    results: CassReconciliationResult[];
  } | null>(null);
  const [isReconciling, setIsReconciling] = useState<boolean>(false);

  // Cargo-XML generator state
  const [xmlAwb, setXmlAwb] = useState<string>("074-88192031");
  const [xmlOrigin, setXmlOrigin] = useState<string>("MAD");
  const [xmlDest, setXmlDest] = useState<string>("JFK");
  const [xmlPieces, setXmlPieces] = useState<number>(20);
  const [xmlGrossKg, setXmlGrossKg] = useState<number>(850);
  const [xmlVolumeCbm, setXmlVolumeCbm] = useState<number>(5.5);
  const [xmlGoods, setXmlGoods] = useState<string>(
    "Aerospace Avionics Spare Parts",
  );
  const [xmlFlightNum, setXmlFlightNum] = useState<string>("IB6251");
  const [generatedXml, setGeneratedXml] = useState<string>("");
  const [isGeneratingXml, setIsGeneratingXml] = useState<boolean>(false);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // TACT calculation helper
  const volumetricWeightKg = Math.round(xmlVolumeCbm * 166.6667 * 100) / 100;
  const chargeableWeightKg = Math.max(xmlGrossKg, volumetricWeightKg);

  const fetchCassBatches = async () => {
    try {
      setLoading(true);
      const res = await authFetch("/api/air/clearing/cass/statements");
      const json = await res.json();
      if (json.data) {
        setCassBatches(json.data);
      }
    } catch (err: unknown) {
      console.error("Failed to load CASS statements", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchCassBatches();
  }, []);

  const handleRunCassReconciliation = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setIsReconciling(true);
      setActionError(null);

      // Demo sample lines for CASS matching
      const sampleCassLines = [
        {
          awbNumber: "074-88192031",
          billedChargeableWeightKg: 916.67,
          billedRatePerKg: 3.2,
          billedFreightEur: 2933.34,
          billedFuelSurchargeEur: 183.33,
          billedSecuritySurchargeEur: 45.83,
          billedTotalEur: 3162.5,
        },
        {
          awbNumber: "020-12345675",
          billedChargeableWeightKg: 450.0, // Expected 400kg (+50kg discrepancy)
          billedRatePerKg: 4.5,
          billedFreightEur: 2025.0,
          billedFuelSurchargeEur: 135.0,
          billedSecuritySurchargeEur: 30.0,
          billedTotalEur: 2190.0,
        },
        {
          awbNumber: "125-99887711",
          billedChargeableWeightKg: 120.0,
          billedRatePerKg: 5.1,
          billedFreightEur: 612.0,
          billedFuelSurchargeEur: 40.0,
          billedSecuritySurchargeEur: 15.0,
          billedTotalEur: 667.0,
        },
      ];

      const sampleAccruals = [
        {
          awbNumber: "074-88192031",
          chargeableWeightKg: 916.67,
          ratePerKg: 3.2,
          baseFreightEur: 2933.34,
          fuelSurchargeEur: 183.33,
          securitySurchargeEur: 45.83,
          totalNetEur: 3162.5, // Exact Match
        },
        {
          awbNumber: "020-12345675",
          chargeableWeightKg: 400.0,
          ratePerKg: 4.5,
          baseFreightEur: 1800.0,
          fuelSurchargeEur: 120.0,
          securitySurchargeEur: 30.0,
          totalNetEur: 1950.0, // Overbilled +240 EUR
        },
        {
          awbNumber: "125-99887711",
          chargeableWeightKg: 120.0,
          ratePerKg: 5.1,
          baseFreightEur: 612.0,
          fuelSurchargeEur: 40.0,
          securitySurchargeEur: 15.0,
          totalNetEur: 667.0, // Exact Match
        },
      ];

      const res = await authFetch("/api/air/clearing/cass/reconcile", {
        method: "POST",
        body: JSON.stringify({
          airlineCode,
          airlineName,
          billingPeriod,
          toleranceEur,
          cassLines: sampleCassLines,
          accruals: sampleAccruals,
        }),
      });

      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "Failed to reconcile CASS statement");
      }

      setReconciliationReport(json.report);
      setActionSuccess(`CASS statement reconciled. Batch ID: ${json.batchId}`);
      await fetchCassBatches();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Reconciliation failed";
      setActionError(msg);
    } finally {
      setIsReconciling(false);
    }
  };

  const handleGenerateCargoXml = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setIsGeneratingXml(true);
      setActionError(null);

      const res = await authFetch("/api/air/messaging/cargo-xml/xfwb", {
        method: "POST",
        body: JSON.stringify({
          awbNumber: xmlAwb,
          originAirport: xmlOrigin,
          destinationAirport: xmlDest,
          piecesCount: xmlPieces,
          grossWeightKg: xmlGrossKg,
          chargeableWeightKg,
          volumeCbm: xmlVolumeCbm,
          natureOfGoods: xmlGoods,
          shipper: {
            name: "BioPharma Laboratories Catalonia S.A.",
            streetAddress: "Parc Cientific de Barcelona",
            cityName: "Barcelona",
            countryCode: "ES",
          },
          consignee: {
            name: "NorthEast Health Distribution LLC",
            streetAddress: "450 Lexington Ave",
            cityName: "New York",
            countryCode: "US",
          },
          flights: [
            {
              carrierCode: xmlFlightNum.slice(0, 2),
              flightNumber: xmlFlightNum.slice(2),
              departureDate: new Date().toISOString().split("T")[0],
              originAirport: xmlOrigin,
              destinationAirport: xmlDest,
            },
          ],
        }),
      });

      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "Failed to generate XFWB XML");
      }

      setGeneratedXml(json.xml);
      setActionSuccess(
        `IATA Cargo-XML XFWB v3.0 successfully generated for ${json.awbNumber}`,
      );
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : "Cargo-XML generation failed";
      setActionError(msg);
    } finally {
      setIsGeneratingXml(false);
    }
  };

  const copyToClipboard = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedHash(id);
    setTimeout(() => setCopiedHash(null), 2000);
  };

  return (
    <div className="space-y-6">
      {/* Top Banner */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-lg">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-sky-500/10 text-sky-400 border border-sky-500/20">
                IATA Resolution 670 & 600b
              </span>
              <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-indigo-500/10 text-indigo-400 border border-indigo-500/20">
                CASS Fortnightly 3-Way Match
              </span>
            </div>
            <h2 className="text-xl font-bold text-white mt-1">
              IATA Cargo-XML (XFWB/XFHL/XFSU) & CASS Settlement Engine
            </h2>
            <p className="text-sm text-slate-400 mt-0.5">
              Automated Modulo-7 AWB check-digit verification, TACT volumetric
              weight estimation, and airline invoice dispute auditing.
            </p>
          </div>

          {/* Sub-tab Switcher */}
          <div className="flex items-center gap-2 bg-slate-950 p-1 rounded-lg border border-slate-800">
            <button
              onClick={() => setActiveSubTab("cass")}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-bold transition ${
                activeSubTab === "cass"
                  ? "bg-indigo-600 text-white shadow-sm"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <Receipt className="w-3.5 h-3.5" />
              CASS 3-Way Reconciler
            </button>
            <button
              onClick={() => setActiveSubTab("cargo_xml")}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-bold transition ${
                activeSubTab === "cargo_xml"
                  ? "bg-sky-600 text-white shadow-sm"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <FileCode2 className="w-3.5 h-3.5" />
              Cargo-XML Gateway (XFWB)
            </button>
          </div>
        </div>
      </div>

      {actionSuccess && (
        <div className="p-4 bg-emerald-950/40 border border-emerald-500/40 rounded-xl flex items-center justify-between text-emerald-200 text-sm">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
            <span>{actionSuccess}</span>
          </div>
          <button
            onClick={() => setActionSuccess(null)}
            className="text-xs text-emerald-400 hover:text-white"
          >
            Dismiss
          </button>
        </div>
      )}

      {actionError && (
        <div className="p-4 bg-rose-950/40 border border-rose-500/40 rounded-xl flex items-center justify-between text-rose-200 text-sm">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0" />
            <span>{actionError}</span>
          </div>
          <button
            onClick={() => setActionError(null)}
            className="text-xs text-rose-400 hover:text-white"
          >
            Dismiss
          </button>
        </div>
      )}

      {activeSubTab === "cass" ? (
        /* CASS RECONCILIATION COCKPIT */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Column: Reconciler Run (5 cols) */}
          <div className="lg:col-span-5 space-y-5">
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-sm space-y-4">
              <h3 className="text-sm font-semibold text-white uppercase tracking-wider flex items-center gap-2">
                <Receipt className="w-4 h-4 text-indigo-400" />
                Execute CASS Statement 3-Way Match
              </h3>
              <p className="text-xs text-slate-400">
                Audit airline billing files against internal shipment financial
                accruals. Auto-flags rate, weight, and surcharge discrepancies
                exceeding tolerance.
              </p>

              <form
                onSubmit={handleRunCassReconciliation}
                className="space-y-3 text-xs"
              >
                <div>
                  <label className="block text-slate-300 font-medium mb-1">
                    Airline IATA Code & Name
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    <input
                      type="text"
                      required
                      placeholder="074"
                      value={airlineCode}
                      onChange={(e) => setAirlineCode(e.target.value)}
                      className="px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-200 font-mono"
                    />
                    <input
                      type="text"
                      required
                      placeholder="Iberia Lineas Aereas"
                      value={airlineName}
                      onChange={(e) => setAirlineName(e.target.value)}
                      className="col-span-2 px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-200"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-slate-300 font-medium mb-1">
                      Billing Period
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="2026-11-B2"
                      value={billingPeriod}
                      onChange={(e) => setBillingPeriod(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-200 font-mono"
                    />
                  </div>

                  <div>
                    <label className="block text-slate-300 font-medium mb-1">
                      Tolerance Threshold (€)
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      required
                      value={toleranceEur}
                      onChange={(e) =>
                        setToleranceEur(parseFloat(e.target.value))
                      }
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-200"
                    />
                  </div>
                </div>

                <div className="p-3 bg-slate-950/60 border border-slate-800 rounded-lg text-slate-400 text-[11px] space-y-1">
                  <div className="flex justify-between">
                    <span>Validation Rule:</span>
                    <span className="text-slate-200 font-mono">
                      IATA Resolution 600a Mod-7
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Audit Scope:</span>
                    <span className="text-slate-200">
                      Weight + Base Rate + FSC + SCC
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Action on Discrepancy:</span>
                    <span className="text-amber-400 font-medium">
                      Flag for Airline Dispute
                    </span>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isReconciling}
                  className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg font-bold transition flex items-center justify-center gap-2 shadow-md shadow-indigo-500/20 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${isReconciling ? "animate-spin" : ""}`}
                  />
                  {isReconciling
                    ? "Reconciling CASS Lines..."
                    : "Execute 3-Way Match Audit"}
                </button>
              </form>
            </div>

            {/* Historical Batches */}
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 shadow-sm">
              <h4 className="text-xs font-semibold text-slate-300 uppercase tracking-wider mb-3">
                Historical Reconciliation Batches ({cassBatches.length})
              </h4>
              {loading ? (
                <div className="py-6 text-center text-slate-500 text-xs">
                  Loading batches...
                </div>
              ) : cassBatches.length === 0 ? (
                <div className="py-6 text-center text-slate-500 text-xs">
                  Zero historical batches.
                </div>
              ) : (
                <div className="space-y-2 max-h-[300px] overflow-y-auto pr-1">
                  {cassBatches.map((b) => (
                    <div
                      key={b.id}
                      className="p-3 bg-slate-950/50 border border-slate-800 rounded-lg text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-white font-mono">
                          {b.airlineName} ({b.airlineCode})
                        </span>
                        <span
                          className={`text-[10px] px-2 py-0.5 rounded-full font-bold uppercase ${
                            b.status === "RECONCILED"
                              ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                              : "bg-amber-500/20 text-amber-300 border border-amber-500/30"
                          }`}
                        >
                          {b.status}
                        </span>
                      </div>
                      <div className="flex justify-between text-slate-400">
                        <span>Period: {b.billingPeriod}</span>
                        <span>{b.totalAwbsCount} AWBs</span>
                      </div>
                      <div className="flex justify-between text-[11px] text-slate-500 pt-1 border-t border-slate-900">
                        <span>Billed: €{b.totalAirlineAmount?.toFixed(2)}</span>
                        <span
                          className={
                            b.totalNetVariance !== 0
                              ? "text-amber-400 font-semibold"
                              : "text-emerald-400"
                          }
                        >
                          Variance: €{b.totalNetVariance?.toFixed(2)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right Column: Active Reconciliation Report (7 cols) */}
          <div className="lg:col-span-7 space-y-5">
            {reconciliationReport ? (
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-sm space-y-4">
                <div className="flex items-center justify-between pb-3 border-b border-slate-800">
                  <div>
                    <h3 className="text-base font-bold text-white flex items-center gap-2">
                      <ShieldCheck className="w-5 h-5 text-emerald-400" />
                      CASS Statement Reconciliation Report
                    </h3>
                    <span className="text-xs text-slate-400 font-mono">
                      Period: {billingPeriod} • Carrier: {airlineName}
                    </span>
                  </div>

                  <span
                    className={`px-2.5 py-1 rounded-full text-xs font-bold uppercase ${
                      reconciliationReport.discrepancyLines === 0
                        ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                        : "bg-amber-500/20 text-amber-300 border border-amber-500/30"
                    }`}
                  >
                    {reconciliationReport.discrepancyLines === 0
                      ? "100% CLEAN MATCH"
                      : "DISPUTE PENDING"}
                  </span>
                </div>

                {/* KPI Summary Cards */}
                <div className="grid grid-cols-3 gap-3">
                  <div className="p-3 bg-slate-950/60 border border-slate-800 rounded-lg">
                    <span className="text-[11px] text-slate-400 block">
                      Total Audited
                    </span>
                    <span className="text-lg font-bold text-white">
                      {reconciliationReport.totalLines} lines
                    </span>
                  </div>

                  <div className="p-3 bg-slate-950/60 border border-slate-800 rounded-lg">
                    <span className="text-[11px] text-emerald-400 block">
                      Clean Matches
                    </span>
                    <span className="text-lg font-bold text-emerald-300">
                      {reconciliationReport.matchedLines}
                    </span>
                  </div>

                  <div className="p-3 bg-slate-950/60 border border-slate-800 rounded-lg">
                    <span className="text-[11px] text-amber-400 block">
                      Net Variance
                    </span>
                    <span
                      className={`text-lg font-bold font-mono ${
                        reconciliationReport.totalVarianceEur !== 0
                          ? "text-amber-300"
                          : "text-emerald-300"
                      }`}
                    >
                      €{reconciliationReport.totalVarianceEur.toFixed(2)}
                    </span>
                  </div>
                </div>

                {/* Line Item Table */}
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-950/80 text-slate-400 font-semibold border-b border-slate-800">
                      <tr>
                        <th className="p-2.5">AWB Number</th>
                        <th className="p-2.5">Δ Weight (kg)</th>
                        <th className="p-2.5">Δ Rate (€)</th>
                        <th className="p-2.5">Δ Net Amount</th>
                        <th className="p-2.5">Audit Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60 font-mono text-slate-300">
                      {reconciliationReport.results.map((r, i) => (
                        <tr
                          key={i}
                          className="hover:bg-slate-800/30 transition"
                        >
                          <td className="p-2.5 font-bold text-white">
                            {r.awbNumber}
                          </td>
                          <td
                            className={`p-2.5 ${r.weightVarianceKg !== 0 ? "text-amber-400" : ""}`}
                          >
                            {r.weightVarianceKg > 0
                              ? `+${r.weightVarianceKg}`
                              : r.weightVarianceKg}
                          </td>
                          <td
                            className={`p-2.5 ${r.rateVariance !== 0 ? "text-amber-400" : ""}`}
                          >
                            {r.rateVariance > 0
                              ? `+${r.rateVariance}`
                              : r.rateVariance}
                          </td>
                          <td
                            className={`p-2.5 font-bold ${r.amountVarianceEur !== 0 ? "text-rose-400" : "text-emerald-400"}`}
                          >
                            {r.amountVarianceEur > 0
                              ? `+€${r.amountVarianceEur.toFixed(2)}`
                              : `€${r.amountVarianceEur.toFixed(2)}`}
                          </td>
                          <td className="p-2.5">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                r.status === "EXACT_MATCH"
                                  ? "bg-emerald-500/20 text-emerald-300"
                                  : "bg-rose-500/20 text-rose-300"
                              }`}
                            >
                              {r.status}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-12 text-center text-slate-500">
                <Receipt className="w-8 h-8 mx-auto mb-2 text-slate-600" />
                <p className="text-sm">
                  Execute a 3-way match audit on the left to inspect CASS
                  variance breakdown.
                </p>
              </div>
            )}
          </div>
        </div>
      ) : (
        /* IATA CARGO-XML GATEWAY */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* XML Form (5 cols) */}
          <div className="lg:col-span-5 space-y-4">
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-sm space-y-4">
              <h3 className="text-sm font-semibold text-white uppercase tracking-wider flex items-center gap-2">
                <FileCode2 className="w-4 h-4 text-sky-400" />
                Synthesize IATA Cargo-XML XFWB v3.0
              </h3>
              <p className="text-xs text-slate-400">
                Produces W3C-compliant XML messages according to IATA Resolution
                670, with Modulo-7 check digit validation and TACT volumetric
                calculation.
              </p>

              <form
                onSubmit={handleGenerateCargoXml}
                className="space-y-3 text-xs"
              >
                <div>
                  <label className="block text-slate-300 font-medium mb-1">
                    Master AWB Number (PPP-NNNNNNNC)
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="074-88192031"
                    value={xmlAwb}
                    onChange={(e) => setXmlAwb(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-200 font-mono"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-slate-300 font-medium mb-1">
                      Origin Airport
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="MAD"
                      value={xmlOrigin}
                      onChange={(e) => setXmlOrigin(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-200 font-mono"
                    />
                  </div>

                  <div>
                    <label className="block text-slate-300 font-medium mb-1">
                      Dest Airport
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="JFK"
                      value={xmlDest}
                      onChange={(e) => setXmlDest(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-200 font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-slate-300 font-medium mb-1">
                      Pieces
                    </label>
                    <input
                      type="number"
                      required
                      value={xmlPieces}
                      onChange={(e) =>
                        setXmlPieces(parseInt(e.target.value, 10))
                      }
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-200 font-mono"
                    />
                  </div>

                  <div>
                    <label className="block text-slate-300 font-medium mb-1">
                      Gross (kg)
                    </label>
                    <input
                      type="number"
                      required
                      value={xmlGrossKg}
                      onChange={(e) =>
                        setXmlGrossKg(parseFloat(e.target.value))
                      }
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-200 font-mono"
                    />
                  </div>

                  <div>
                    <label className="block text-slate-300 font-medium mb-1">
                      Volume (m³)
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      required
                      value={xmlVolumeCbm}
                      onChange={(e) =>
                        setXmlVolumeCbm(parseFloat(e.target.value))
                      }
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-200 font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-slate-300 font-medium mb-1">
                      Flight Number
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="IB6251"
                      value={xmlFlightNum}
                      onChange={(e) => setXmlFlightNum(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-200 font-mono"
                    />
                  </div>

                  <div>
                    <label className="block text-slate-300 font-medium mb-1">
                      Nature of Goods
                    </label>
                    <input
                      type="text"
                      required
                      value={xmlGoods}
                      onChange={(e) => setXmlGoods(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-200"
                    />
                  </div>
                </div>

                <div className="p-3 bg-slate-950/60 border border-slate-800 rounded-lg text-[11px] space-y-1">
                  <div className="flex justify-between text-slate-400">
                    <span>TACT Volumetric Mass:</span>
                    <span className="text-slate-200 font-mono">
                      {volumetricWeightKg.toFixed(2)} kg
                    </span>
                  </div>
                  <div className="flex justify-between text-slate-400">
                    <span>Chargeable Basis:</span>
                    <span className="text-sky-400 font-bold font-mono">
                      {chargeableWeightKg.toFixed(2)} kg
                    </span>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isGeneratingXml}
                  className="w-full py-2.5 bg-sky-600 hover:bg-sky-500 text-white rounded-lg font-bold transition flex items-center justify-center gap-2 shadow-md shadow-sky-500/20 disabled:opacity-50"
                >
                  <Send
                    className={`w-3.5 h-3.5 ${isGeneratingXml ? "animate-spin" : ""}`}
                  />
                  {isGeneratingXml
                    ? "Synthesizing XML..."
                    : "Generate XFWB v3.0 XML"}
                </button>
              </form>
            </div>
          </div>

          {/* XML Inspector (7 cols) */}
          <div className="lg:col-span-7 space-y-4">
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-sm space-y-3">
              <div className="flex items-center justify-between pb-3 border-b border-slate-800">
                <h3 className="text-sm font-semibold text-white uppercase tracking-wider flex items-center gap-2">
                  <FileText className="w-4 h-4 text-sky-400" />
                  Cargo-XML Payload Inspector
                </h3>
                {generatedXml && (
                  <button
                    onClick={() => copyToClipboard(generatedXml, "xml")}
                    className="flex items-center gap-1 px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded text-xs transition"
                  >
                    {copiedHash === "xml" ? (
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    Copy XML
                  </button>
                )}
              </div>

              {generatedXml ? (
                <pre className="p-4 bg-slate-950 rounded-lg border border-slate-800 text-xs font-mono text-sky-300 overflow-x-auto max-h-[500px]">
                  {generatedXml}
                </pre>
              ) : (
                <div className="p-16 text-center text-slate-500 text-xs">
                  <FileCode2 className="w-8 h-8 mx-auto mb-2 text-slate-600" />
                  Click "Generate XFWB v3.0 XML" on the left to preview the W3C
                  XML payload.
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
