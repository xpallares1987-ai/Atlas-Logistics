/**
 * @file CassAndCargoXml.tsx
 * @description Air cargo operations cockpit tab for IATA Cargo-XML messaging (XFWB, XFHL, XFSU), Modulo-7 check digit verification, and automated CASS airline billing 3-way variance reconciliation.
 * @module @atlas/frontend/components/AirCargo/Tab
 * @see {@link docs/adr/0048-iata-cargo-xml-gateway-and-cass-billing-settlement-engine.md}
 */

import React, { useState, useEffect } from "react";
import { CheckCircle2, AlertTriangle, FileCode2, Receipt } from "lucide-react";
import { authFetch } from "../../../lib/api";
import type {
  CassStatementBatch,
  CassReconciliationReport,
} from "./CassAndCargoXml/types";
import { CassReconcilerView } from "./CassAndCargoXml/Panel/Cass";
import { CargoXmlGatewayView } from "./CassAndCargoXml/Panel/CargoXml";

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
  const [reconciliationReport, setReconciliationReport] =
    useState<CassReconciliationReport | null>(null);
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
        <CassReconcilerView
          airlineCode={airlineCode}
          setAirlineCode={setAirlineCode}
          airlineName={airlineName}
          setAirlineName={setAirlineName}
          billingPeriod={billingPeriod}
          setBillingPeriod={setBillingPeriod}
          toleranceEur={toleranceEur}
          setToleranceEur={setToleranceEur}
          isReconciling={isReconciling}
          loading={loading}
          cassBatches={cassBatches}
          reconciliationReport={reconciliationReport}
          onRunReconciliation={handleRunCassReconciliation}
        />
      ) : (
        <CargoXmlGatewayView
          xmlAwb={xmlAwb}
          setXmlAwb={setXmlAwb}
          xmlOrigin={xmlOrigin}
          setXmlOrigin={setXmlOrigin}
          xmlDest={xmlDest}
          setXmlDest={setXmlDest}
          xmlPieces={xmlPieces}
          setXmlPieces={setXmlPieces}
          xmlGrossKg={xmlGrossKg}
          setXmlGrossKg={setXmlGrossKg}
          xmlVolumeCbm={xmlVolumeCbm}
          setXmlVolumeCbm={setXmlVolumeCbm}
          xmlFlightNum={xmlFlightNum}
          setXmlFlightNum={setXmlFlightNum}
          xmlGoods={xmlGoods}
          setXmlGoods={setXmlGoods}
          volumetricWeightKg={volumetricWeightKg}
          chargeableWeightKg={chargeableWeightKg}
          isGeneratingXml={isGeneratingXml}
          generatedXml={generatedXml}
          copiedHash={copiedHash}
          onGenerateXml={handleGenerateCargoXml}
          onCopyXml={copyToClipboard}
        />
      )}
    </div>
  );
}
