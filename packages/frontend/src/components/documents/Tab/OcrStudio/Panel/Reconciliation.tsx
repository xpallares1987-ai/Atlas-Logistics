/**
 * @file Reconciliation.tsx
 * @description Tripartite reconciliation and clearance matrix: overall status banner, tolerance cross-check discrepancies and regulatory footnote.
 * @module @atlas/frontend/components/documents/Tab/OcrStudio/Panel/Reconciliation
 * @see ../../OcrStudio.tsx
 */

import { motion } from "framer-motion";
import {
  Scan,
  Database,
  RefreshCw,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  Copy,
  ShieldAlert,
} from "lucide-react";
import { Button } from "@atlas/ui";
import { itemVariants } from "../motion";
import type { DocumentOcrStudioTabProps } from "../types";

export type ReconciliationPanelProps = Pick<
  DocumentOcrStudioTabProps,
  | "extractedInvoice"
  | "extractedPackingList"
  | "extractedDeclaration"
  | "crossCheckResult"
  | "selectedShipmentId"
  | "onAuditShipmentDocuments"
  | "onTriggerCrossCheck"
  | "copyToClipboard"
>;

export const ReconciliationPanel = ({
  extractedInvoice,
  extractedPackingList,
  extractedDeclaration,
  crossCheckResult,
  selectedShipmentId,
  onAuditShipmentDocuments,
  onTriggerCrossCheck,
  copyToClipboard,
}: ReconciliationPanelProps) => (
  <motion.div
    variants={itemVariants}
    className="bg-slate-900/80 border border-slate-800 rounded-3xl p-6 shadow-xl flex flex-col gap-6"
  >
    <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-slate-800 pb-4">
      <div>
        <div className="flex items-center gap-2">
          <ShieldCheck size={22} className="text-indigo-400" />
          <h3 className="text-base font-bold text-white">
            Matriz de Conciliación Cruzada Tripartita
          </h3>
        </div>
        <p className="text-xs text-slate-400 mt-0.5">
          Verificación algorítmica de consistencia entre Factura Comercial,
          Packing List, Documento de Transporte y Pedimento SAT / DUA.
        </p>
      </div>

      <Button
        onClick={onTriggerCrossCheck}
        disabled={
          !extractedInvoice || !extractedPackingList || !extractedDeclaration
        }
        className="bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs py-2.5 px-5 rounded-2xl shadow-lg shadow-indigo-600/30 flex items-center gap-2"
      >
        <RefreshCw size={14} />
        Ejecutar Validación Tripartita
      </Button>
    </div>

    {crossCheckResult ? (
      <div className="flex flex-col gap-6">
        {/* Overall Status Banner */}
        <div
          className={`p-5 rounded-3xl border flex flex-col md:flex-row items-start md:items-center justify-between gap-4 ${
            crossCheckResult.overallStatus === "MATCH_CLEARED"
              ? "bg-emerald-950/40 border-emerald-500/40 shadow-lg shadow-emerald-500/5"
              : crossCheckResult.overallStatus === "DISCREPANCY_WARNING"
                ? "bg-amber-950/40 border-amber-500/40 shadow-lg shadow-amber-500/5"
                : "bg-rose-950/40 border-rose-500/40 shadow-lg shadow-rose-500/5"
          }`}
        >
          <div className="flex items-center gap-3.5">
            <span
              className={`p-3 rounded-2xl ${
                crossCheckResult.overallStatus === "MATCH_CLEARED"
                  ? "bg-emerald-500/20 text-emerald-400"
                  : crossCheckResult.overallStatus === "DISCREPANCY_WARNING"
                    ? "bg-amber-500/20 text-amber-400"
                    : "bg-rose-500/20 text-rose-400"
              }`}
            >
              {crossCheckResult.overallStatus === "MATCH_CLEARED" ? (
                <CheckCircle2 size={28} />
              ) : (
                <AlertTriangle size={28} />
              )}
            </span>
            <div>
              <div className="flex items-center gap-2">
                <h4 className="text-sm font-extrabold text-white">
                  {crossCheckResult.overallStatus === "MATCH_CLEARED"
                    ? "DESPACHO ADUANERO AUTORIZADO - CONCILIACIÓN 100% LIMPIA"
                    : crossCheckResult.overallStatus === "DISCREPANCY_WARNING"
                      ? "ALERTA DOCUMENTAL - DISCREPANCIAS MENORES DETECTADAS"
                      : "DISCREPANCIA CRÍTICA - RIESGO DE EMBARGO PRECAUTORIO / RECTIFICACIÓN"}
                </h4>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[10px] font-black tracking-wide ${
                    crossCheckResult.overallStatus === "MATCH_CLEARED"
                      ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"
                      : crossCheckResult.overallStatus === "DISCREPANCY_WARNING"
                        ? "bg-amber-500/20 text-amber-400 border border-amber-500/30"
                        : "bg-rose-500/20 text-rose-400 border border-rose-500/30"
                  }`}
                >
                  SCORE: {crossCheckResult.complianceScore}%
                </span>
              </div>
              <p className="text-xs text-slate-300 mt-1 max-w-2xl">
                {crossCheckResult.summaryMessage}
              </p>
            </div>
          </div>

          {crossCheckResult.releaseCertificateId && (
            <div className="bg-slate-950/80 border border-emerald-500/30 p-3.5 rounded-2xl flex flex-col items-start gap-1 shrink-0">
              <span className="text-[10px] font-bold text-emerald-400 uppercase tracking-wider flex items-center gap-1">
                <ShieldCheck size={12} />
                Certificado Pre-Despacho Emitido
              </span>
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs font-bold text-white">
                  {crossCheckResult.releaseCertificateId}
                </span>
                <button
                  onClick={() =>
                    copyToClipboard(crossCheckResult.releaseCertificateId!)
                  }
                  className="text-slate-400 hover:text-white p-1"
                  title="Copiar Certificado"
                >
                  <Copy size={13} />
                </button>
              </div>
              <span className="text-[9px] text-slate-500 font-mono">
                Evaluado:{" "}
                {new Date(crossCheckResult.evaluatedAt).toLocaleTimeString()}
              </span>
            </div>
          )}
        </div>

        {/* Discrepancies & Tolerance Cross-Check Matrix */}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400 uppercase font-bold text-[10px] tracking-wider">
                <th className="py-3 px-3">Parámetro de Control</th>
                <th className="py-3 px-3">Factura Comercial</th>
                <th className="py-3 px-3">Packing List</th>
                <th className="py-3 px-3">Doc. Transporte</th>
                <th className="py-3 px-3">Pedimento / DUA</th>
                <th className="py-3 px-3">Severidad & Diagnóstico</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono text-[11px]">
              {crossCheckResult.checks.map((check, idx) => (
                <tr
                  key={idx}
                  className="hover:bg-slate-950/30 transition-colors"
                >
                  <td className="py-3.5 px-3 font-sans font-bold text-white">
                    {check.parameter}
                  </td>
                  <td className="py-3.5 px-3 text-slate-300">
                    {check.invoiceValue !== undefined
                      ? String(check.invoiceValue)
                      : "—"}
                  </td>
                  <td className="py-3.5 px-3 text-slate-300">
                    {check.packingListValue !== undefined
                      ? String(check.packingListValue)
                      : "—"}
                  </td>
                  <td className="py-3.5 px-3 text-slate-300">
                    {check.transportValue !== undefined
                      ? String(check.transportValue)
                      : "—"}
                  </td>
                  <td className="py-3.5 px-3 text-slate-300">
                    {check.declarationValue !== undefined
                      ? String(check.declarationValue)
                      : "—"}
                  </td>
                  <td className="py-3.5 px-3 font-sans">
                    <div className="flex items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                          check.isMatch
                            ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"
                            : check.severity === "WARNING"
                              ? "bg-amber-500/20 text-amber-400 border border-amber-500/30"
                              : "bg-rose-500/20 text-rose-400 border border-rose-500/30"
                        }`}
                      >
                        {check.isMatch ? "MATCH" : check.severity}
                      </span>
                      <span className="text-[11px] text-slate-400">
                        {check.message}
                      </span>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Regulatory Footnote Box */}
        <div className="p-4 rounded-2xl bg-slate-950/60 border border-white/5 flex items-start gap-3 text-xs text-slate-400">
          <ShieldAlert size={18} className="text-indigo-400 shrink-0 mt-0.5" />
          <div>
            <span className="font-bold text-slate-200">
              Gobernanza Aduanera Automatizada:{" "}
            </span>
            La conciliación cruzada tripartita valida el cumplimiento del Art.
            89 de la Ley Aduanera (rectificación de pedimentos), directivas de
            valoración OMA/GATT y concordancia física con el manifiesto IATA/IMO
            antes del arribo al recinto fiscalizado.
          </div>
        </div>
      </div>
    ) : (
      <div className="p-12 text-center flex flex-col items-center justify-center gap-3">
        <div className="p-4 rounded-3xl bg-slate-950 border border-slate-800 text-slate-500">
          <Scan size={36} />
        </div>
        <h4 className="text-sm font-bold text-slate-300">
          Esperando extracción de los 4 documentos para validar
        </h4>
        <p className="text-xs text-slate-500 max-w-md">
          Para emitir el Certificado Pre-Despacho se requiere auditar la Factura
          Comercial, Packing List / VGM y Pedimento / DUA. Selecciona una
          expedición de la base de datos arriba para auditar su expediente
          oficial o arrastra archivos PDF externos.
        </p>
        <Button
          onClick={() => onAuditShipmentDocuments(selectedShipmentId)}
          className="mt-2 bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs py-2.5 px-6 rounded-2xl shadow-lg shadow-indigo-600/30 flex items-center gap-2"
        >
          <Database size={14} />
          Auditar Expediente de {selectedShipmentId}
        </Button>
      </div>
    )}
  </motion.div>
);
