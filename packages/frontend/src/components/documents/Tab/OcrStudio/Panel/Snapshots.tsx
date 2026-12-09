/**
 * @file Snapshots.tsx
 * @description Four-document snapshot cards (commercial invoice, packing list, transport document, customs declaration) that switch the active OCR document type.
 * @module @atlas/frontend/components/documents/Tab/OcrStudio/Panel/Snapshots
 * @see ../../OcrStudio.tsx
 */

import { motion } from "framer-motion";
import { FileText, Layers, Ship, FileCheck } from "lucide-react";
import { itemVariants } from "../motion";
import type { DocumentOcrStudioTabProps } from "../types";

export type SnapshotsPanelProps = Pick<
  DocumentOcrStudioTabProps,
  | "ocrDocType"
  | "onOcrDocTypeChange"
  | "extractedInvoice"
  | "extractedPackingList"
  | "extractedTransport"
  | "extractedDeclaration"
  | "onLoadPreset"
>;

export const SnapshotsPanel = ({
  ocrDocType,
  onOcrDocTypeChange,
  extractedInvoice,
  extractedPackingList,
  extractedTransport,
  extractedDeclaration,
  onLoadPreset,
}: SnapshotsPanelProps) => (
  <motion.div
    variants={itemVariants}
    className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
  >
    {/* Card 1: Factura Comercial */}
    <div
      role="button"
      tabIndex={0}
      onClick={() => {
        onOcrDocTypeChange("INVOICE");
        onLoadPreset("INVOICE");
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOcrDocTypeChange("INVOICE");
          onLoadPreset("INVOICE");
        }
      }}
      className={`p-4 rounded-2xl border transition-all cursor-pointer ${
        ocrDocType === "INVOICE"
          ? "bg-slate-900 border-indigo-500/60 shadow-lg shadow-indigo-500/10 ring-1 ring-indigo-500/40"
          : "bg-slate-900/60 border-slate-800 hover:border-slate-700"
      }`}
    >
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-2">
          <FileText size={16} className="text-blue-400" />
          <span className="text-xs font-bold text-white">
            Factura Comercial
          </span>
        </div>
        <span
          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
            extractedInvoice
              ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"
              : "bg-slate-800 text-slate-400"
          }`}
        >
          {extractedInvoice ? "Extraído" : "Pendiente"}
        </span>
      </div>
      {extractedInvoice ? (
        <div className="text-[11px] text-slate-300 space-y-0.5">
          <div className="font-mono text-white font-bold">
            {extractedInvoice.invoiceNumber}
          </div>
          <div>
            CIF:{" "}
            <span className="text-emerald-400 font-bold">
              ${extractedInvoice.totalCifUsd.toLocaleString()}
            </span>{" "}
            {extractedInvoice.currency}
          </div>
          <div className="text-[10px] text-slate-400">
            Incoterm: {extractedInvoice.incoterm} •{" "}
            {extractedInvoice.lineItems.length} partidas
          </div>
        </div>
      ) : (
        <p className="text-[11px] text-slate-500 italic">
          Haz clic para cargar y extraer factura comercial.
        </p>
      )}
    </div>

    {/* Card 2: Packing List */}
    <div
      role="button"
      tabIndex={0}
      onClick={() => {
        onOcrDocTypeChange("PACKING_LIST");
        onLoadPreset("PACKING_LIST");
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOcrDocTypeChange("PACKING_LIST");
          onLoadPreset("PACKING_LIST");
        }
      }}
      className={`p-4 rounded-2xl border transition-all cursor-pointer ${
        ocrDocType === "PACKING_LIST"
          ? "bg-slate-900 border-indigo-500/60 shadow-lg shadow-indigo-500/10 ring-1 ring-indigo-500/40"
          : "bg-slate-900/60 border-slate-800 hover:border-slate-700"
      }`}
    >
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-2">
          <Layers size={16} className="text-indigo-400" />
          <span className="text-xs font-bold text-white">Packing List</span>
        </div>
        <span
          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
            extractedPackingList
              ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"
              : "bg-slate-800 text-slate-400"
          }`}
        >
          {extractedPackingList ? "Extraído" : "Pendiente"}
        </span>
      </div>
      {extractedPackingList ? (
        <div className="text-[11px] text-slate-300 space-y-0.5">
          <div className="font-mono text-white font-bold">
            {extractedPackingList.packingListNumber}
          </div>
          <div>
            Bultos:{" "}
            <span className="text-white font-bold">
              {extractedPackingList.totalPackages}
            </span>{" "}
            {extractedPackingList.packageType}
          </div>
          <div className="text-[10px] text-slate-400">
            Bruto: {extractedPackingList.grossWeightKg.toLocaleString()} kg •{" "}
            {extractedPackingList.totalCbm} m³
          </div>
        </div>
      ) : (
        <p className="text-[11px] text-slate-500 italic">
          Haz clic para cargar y extraer lista de empaque.
        </p>
      )}
    </div>

    {/* Card 3: Documento de Transporte */}
    <div
      role="button"
      tabIndex={0}
      onClick={() => {
        onOcrDocTypeChange("TRANSPORT");
        onLoadPreset("TRANSPORT");
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOcrDocTypeChange("TRANSPORT");
          onLoadPreset("TRANSPORT");
        }
      }}
      className={`p-4 rounded-2xl border transition-all cursor-pointer ${
        ocrDocType === "TRANSPORT"
          ? "bg-slate-900 border-indigo-500/60 shadow-lg shadow-indigo-500/10 ring-1 ring-indigo-500/40"
          : "bg-slate-900/60 border-slate-800 hover:border-slate-700"
      }`}
    >
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-2">
          <Ship size={16} className="text-cyan-400" />
          <span className="text-xs font-bold text-white">
            Doc. Transporte (B/L)
          </span>
        </div>
        <span
          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
            extractedTransport
              ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"
              : "bg-slate-800 text-slate-400"
          }`}
        >
          {extractedTransport ? "Extraído" : "Pendiente"}
        </span>
      </div>
      {extractedTransport ? (
        <div className="text-[11px] text-slate-300 space-y-0.5">
          <div className="font-mono text-white font-bold">
            {extractedTransport.documentNumber}
          </div>
          <div>
            Transportista:{" "}
            <span className="text-white font-semibold">
              {extractedTransport.carrierName}
            </span>
          </div>
          <div className="text-[10px] text-slate-400">
            Bruto: {extractedTransport.declaredGrossWeightKg.toLocaleString()}{" "}
            kg • Precinto: {extractedTransport.sealNumber || "N/A"}
          </div>
        </div>
      ) : (
        <p className="text-[11px] text-slate-500 italic">
          Haz clic para cargar y extraer B/L o e-CMR.
        </p>
      )}
    </div>

    {/* Card 4: Pedimento / DUA */}
    <div
      role="button"
      tabIndex={0}
      onClick={() => {
        onOcrDocTypeChange("DECLARATION");
        onLoadPreset("DECLARATION");
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOcrDocTypeChange("DECLARATION");
          onLoadPreset("DECLARATION");
        }
      }}
      className={`p-4 rounded-2xl border transition-all cursor-pointer ${
        ocrDocType === "DECLARATION"
          ? "bg-slate-900 border-indigo-500/60 shadow-lg shadow-indigo-500/10 ring-1 ring-indigo-500/40"
          : "bg-slate-900/60 border-slate-800 hover:border-slate-700"
      }`}
    >
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-2">
          <FileCheck size={16} className="text-amber-400" />
          <span className="text-xs font-bold text-white">
            Pedimento SAT / DUA
          </span>
        </div>
        <span
          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
            extractedDeclaration
              ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"
              : "bg-slate-800 text-slate-400"
          }`}
        >
          {extractedDeclaration ? "Extraído" : "Pendiente"}
        </span>
      </div>
      {extractedDeclaration ? (
        <div className="text-[11px] text-slate-300 space-y-0.5">
          <div className="font-mono text-white font-bold">
            {extractedDeclaration.declarationNumber}
          </div>
          <div>
            Valor Aduana:{" "}
            <span className="text-amber-400 font-bold">
              ${extractedDeclaration.declaredCustomsValueUsd.toLocaleString()}
            </span>{" "}
            USD
          </div>
          <div className="text-[10px] text-slate-400">
            Partida: {extractedDeclaration.primaryHsCode} •{" "}
            {extractedDeclaration.regimenType}
          </div>
        </div>
      ) : (
        <p className="text-[11px] text-slate-500 italic">
          Haz clic para cargar y extraer pedimento oficial.
        </p>
      )}
    </div>
  </motion.div>
);
