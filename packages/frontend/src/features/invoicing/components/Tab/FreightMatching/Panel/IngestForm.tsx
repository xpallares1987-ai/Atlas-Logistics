/**
 * @file IngestForm.tsx
 * @description Sovereign OCR invoice ingestion form with preset carrier templates
 * and tolerance configuration for FreightMatching.
 * @module @atlas/frontend/features/invoicing/components/Tab/FreightMatching/Panel/IngestForm
 */

import { RefreshCw, Layers, Zap } from "lucide-react";
import { SAMPLE_MAERSK_INVOICE, SAMPLE_DISCREPANCY_INVOICE } from "../types";

export interface FreightIngestFormProps {
  rawText: string;
  setRawText: (val: string) => void;
  carrierAddressId: string;
  setCarrierAddressId: (val: string) => void;
  shipmentReference: string;
  setShipmentReference: (val: string) => void;
  toleranceEur: number;
  setToleranceEur: (val: number) => void;
  isAnalyzing: boolean;
  onParseAndIngest: () => void;
}

export function FreightIngestForm({
  rawText,
  setRawText,
  carrierAddressId,
  setCarrierAddressId,
  shipmentReference,
  setShipmentReference,
  toleranceEur,
  setToleranceEur,
  isAnalyzing,
  onParseAndIngest,
}: FreightIngestFormProps) {
  return (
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
          onClick={onParseAndIngest}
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
  );
}
