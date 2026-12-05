/**
 * @file OcrStudio.tsx
 * @description Document OCR Studio tab: shipment selector, raw text ingestion
 * workbench and the snapshot, inspector and tripartite reconciliation panels in
 * ./OcrStudio/Panel/.
 * @module @atlas/frontend/components/documents/Tab/OcrStudio
 * @see ./OcrStudio/types.ts
 */

import React from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Scan, Database, Upload, RefreshCw, Sparkles } from "lucide-react";
import { Button } from "@atlas/ui";
import { containerVariants, itemVariants } from "./OcrStudio/motion";
import { InspectorPanel } from "./OcrStudio/Panel/Inspector";
import { ReconciliationPanel } from "./OcrStudio/Panel/Reconciliation";
import { SnapshotsPanel } from "./OcrStudio/Panel/Snapshots";
import type { DocumentOcrStudioTabProps } from "./OcrStudio/types";

export type { DocumentOcrStudioTabProps } from "./OcrStudio/types";

export const DocumentOcrStudioTab: React.FC<DocumentOcrStudioTabProps> = ({
  ocrDocType,
  onOcrDocTypeChange,
  ocrRawText,
  onOcrRawTextChange,
  isProcessingOcr,
  extractedInvoice,
  extractedPackingList,
  extractedTransport,
  extractedDeclaration,
  crossCheckResult,
  ocrNotification,
  onClearNotification,
  ocrAttachment,
  ocrAiProvenance,
  shipmentsList,
  selectedShipmentId,
  onSelectedShipmentIdChange,
  onAuditShipmentDocuments,
  onLoadPreset,
  onOcrFileSelect,
  ocrFileInputRef,
  onTriggerGeminiExtract,
  onTriggerLocalExtract,
  onTriggerCrossCheck,
  onResetAll,
  copyToClipboard,
}) => {
  return (
    <motion.div
      variants={containerVariants}
      initial="hidden"
      animate="show"
      className="flex flex-col gap-6"
    >
      {/* Notification Toast */}
      <AnimatePresence>
        {ocrNotification && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            className="bg-indigo-900/80 border border-indigo-500/50 text-indigo-200 text-xs px-4 py-3 rounded-2xl flex items-center justify-between shadow-xl"
          >
            <div className="flex items-center gap-2">
              <Sparkles size={16} className="text-indigo-400 shrink-0" />
              <span className="font-semibold">{ocrNotification}</span>
            </div>
            <button
              onClick={onClearNotification}
              className="text-indigo-300 hover:text-white text-xs font-bold"
            >
              ✕
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Hero Header */}
      <motion.div
        variants={itemVariants}
        className="bg-slate-900/80 border border-slate-800 rounded-3xl p-6 shadow-xl flex flex-col md:flex-row justify-between items-start md:items-center gap-4"
      >
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="p-2 rounded-xl bg-indigo-500/20 text-indigo-400">
              <Scan size={20} />
            </span>
            <span className="text-xs font-bold uppercase tracking-wider text-indigo-400">
              Motor Heurístico OCR de Comercio Exterior & Validación Tripartita
            </span>
          </div>
          <h2 className="text-xl font-black text-white">
            Ingestión Inteligente 4-en-1 & Conciliación Aduanera
          </h2>
          <p className="text-xs text-slate-400 mt-0.5 max-w-3xl">
            Digitalización y extracción de Factura Comercial, Packing List,
            Documento de Transporte (B/L, e-CMR) y Pedimento SAT / DUA con
            reconciliación inmediata de valor en aduana (CIF), tolerancias de
            peso bruto e integridad de precintos ISO 17712.
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="flex items-center gap-2 bg-slate-950/80 border border-slate-800 rounded-2xl px-3 py-1.5">
            <Database className="w-4 h-4 text-emerald-400" />
            <span className="text-xs text-slate-400 font-bold hidden sm:inline">
              Expedición:
            </span>
            <select
              aria-label="Seleccionar Expedición para Auditoría Cruzada"
              className="bg-transparent border-0 text-xs font-mono text-slate-200 focus:outline-none cursor-pointer py-1"
              value={selectedShipmentId}
              onChange={(e) => {
                const id = e.target.value;
                onSelectedShipmentIdChange(id);
                onAuditShipmentDocuments(id);
              }}
            >
              <option
                value="sh_demo_01"
                className="bg-slate-900 text-slate-200"
              >
                BK-2026-67116 (Valencia ↔ New York • MSC ISABELLA)
              </option>
              {shipmentsList.map((s) => (
                <option
                  key={s.id}
                  value={s.id}
                  className="bg-slate-900 text-slate-200"
                >
                  {s.referenceNumber || s.bookingId || s.id} (
                  {s.originPort || "CNSHA"} → {s.destinationPort || "ESVLC"})
                </option>
              ))}
            </select>
            <Button
              onClick={() => onAuditShipmentDocuments(selectedShipmentId)}
              disabled={isProcessingOcr}
              className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs py-1.5 px-3 rounded-xl ml-1"
            >
              {isProcessingOcr ? "Auditando..." : "Auditar Expedición"}
            </Button>
          </div>
          <Button
            onClick={onResetAll}
            variant="ghost"
            className="text-xs text-slate-400 hover:text-white"
          >
            Reiniciar
          </Button>
        </div>
      </motion.div>

      {/* 4-Document Snapshot Cards */}
      <SnapshotsPanel
        ocrDocType={ocrDocType}
        onOcrDocTypeChange={onOcrDocTypeChange}
        extractedInvoice={extractedInvoice}
        extractedPackingList={extractedPackingList}
        extractedTransport={extractedTransport}
        extractedDeclaration={extractedDeclaration}
        onLoadPreset={onLoadPreset}
      />

      {/* OCR Ingestion Workbench */}
      <motion.div
        variants={itemVariants}
        className="grid grid-cols-1 lg:grid-cols-12 gap-6"
      >
        {/* Left: Raw Text Ingestion & Actions (7 Cols) */}
        <div className="lg:col-span-7 bg-slate-900/80 border border-slate-800 rounded-3xl p-6 shadow-xl flex flex-col justify-between gap-4">
          <div>
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 mb-4">
              <div className="flex items-center gap-1.5 bg-slate-950 p-1 rounded-2xl border border-slate-800">
                <button
                  onClick={() => {
                    onOcrDocTypeChange("INVOICE");
                    onLoadPreset("INVOICE");
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                    ocrDocType === "INVOICE"
                      ? "bg-indigo-600 text-white shadow-md shadow-indigo-600/30"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  Factura
                </button>
                <button
                  onClick={() => {
                    onOcrDocTypeChange("PACKING_LIST");
                    onLoadPreset("PACKING_LIST");
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                    ocrDocType === "PACKING_LIST"
                      ? "bg-indigo-600 text-white shadow-md shadow-indigo-600/30"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  Packing List
                </button>
                <button
                  onClick={() => {
                    onOcrDocTypeChange("TRANSPORT");
                    onLoadPreset("TRANSPORT");
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                    ocrDocType === "TRANSPORT"
                      ? "bg-indigo-600 text-white shadow-md shadow-indigo-600/30"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  Transporte (B/L)
                </button>
                <button
                  onClick={() => {
                    onOcrDocTypeChange("DECLARATION");
                    onLoadPreset("DECLARATION");
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                    ocrDocType === "DECLARATION"
                      ? "bg-indigo-600 text-white shadow-md shadow-indigo-600/30"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  Pedimento
                </button>
              </div>

              <div className="flex items-center gap-2">
                <input
                  id="doc-ocr-file-input"
                  name="ocrFileInput"
                  aria-label="Cargar Archivo OCR"
                  type="file"
                  ref={ocrFileInputRef}
                  onChange={onOcrFileSelect}
                  className="hidden"
                  accept=".txt,.json,.csv,.pdf,.png,.jpg,.jpeg"
                />
                <Button
                  onClick={() => ocrFileInputRef.current?.click()}
                  variant="ghost"
                  className="text-xs text-slate-400 hover:text-white flex items-center gap-1.5 px-2.5 py-1.5"
                >
                  <Upload size={13} />
                  Subir PDF / Imagen / TXT
                </Button>
                {ocrAttachment && (
                  <span className="text-[10px] font-mono bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 px-2 py-1 rounded-lg">
                    📎 {ocrAttachment.fileName}
                  </span>
                )}
                <Button
                  onClick={() => onLoadPreset(ocrDocType)}
                  variant="ghost"
                  className="text-xs text-slate-400 hover:text-white flex items-center gap-1.5 px-2.5 py-1.5"
                >
                  <RefreshCw size={13} />
                  Reset Preset
                </Button>
              </div>
            </div>

            <div className="relative">
              <textarea
                id="doc-ocr-raw-text"
                name="ocrRawText"
                aria-label="Texto desestructurado del documento aduanero"
                value={ocrRawText}
                onChange={(e) => onOcrRawTextChange(e.target.value)}
                placeholder="Pegue aquí el texto desestructurado del documento aduanero o arrastre un archivo..."
                rows={12}
                className="w-full bg-slate-950/90 border border-slate-800 text-slate-200 font-mono text-xs rounded-2xl p-4 focus:outline-none focus:border-indigo-500/60 leading-relaxed shadow-inner"
              />
              <div className="absolute bottom-3 right-4 text-[10px] text-slate-500 font-mono">
                {ocrRawText.length} caracteres
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-2">
            <Button
              onClick={() => onTriggerGeminiExtract(false)}
              disabled={isProcessingOcr}
              className="flex-1 bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500 text-white font-bold py-3 rounded-2xl shadow-lg shadow-indigo-600/30 flex items-center justify-center gap-2 text-xs"
            >
              <Sparkles size={15} />
              {isProcessingOcr
                ? "Procesando Gemini Multimodal..."
                : "Extraer con Gemini IA Multimodal (PDF/Imagen/Texto)"}
            </Button>
            <Button
              onClick={onTriggerLocalExtract}
              disabled={isProcessingOcr || !ocrRawText.trim()}
              variant="ghost"
              className="border border-slate-700 bg-slate-950/60 hover:bg-slate-800 text-slate-200 font-semibold py-3 px-4 rounded-2xl flex items-center justify-center gap-1.5 text-xs"
            >
              <Scan size={14} />
              OCR Local Rápido
            </Button>
          </div>
        </div>

        {/* Right: Extracted Structured JSON Inspector (5 Cols) */}
        <InspectorPanel
          ocrDocType={ocrDocType}
          isProcessingOcr={isProcessingOcr}
          extractedInvoice={extractedInvoice}
          extractedPackingList={extractedPackingList}
          extractedTransport={extractedTransport}
          extractedDeclaration={extractedDeclaration}
          ocrAiProvenance={ocrAiProvenance}
          onTriggerGeminiExtract={onTriggerGeminiExtract}
          onTriggerCrossCheck={onTriggerCrossCheck}
        />
      </motion.div>

      {/* Tripartite Reconciliation & Clearance Matrix */}
      <ReconciliationPanel
        extractedInvoice={extractedInvoice}
        extractedPackingList={extractedPackingList}
        extractedDeclaration={extractedDeclaration}
        crossCheckResult={crossCheckResult}
        selectedShipmentId={selectedShipmentId}
        onAuditShipmentDocuments={onAuditShipmentDocuments}
        onTriggerCrossCheck={onTriggerCrossCheck}
        copyToClipboard={copyToClipboard}
      />
    </motion.div>
  );
};
