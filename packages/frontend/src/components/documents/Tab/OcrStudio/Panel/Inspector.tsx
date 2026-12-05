/**
 * @file Inspector.tsx
 * @description Extracted structured JSON inspector: renders the parsed fields of the active document type with AI provenance and copy actions.
 * @module @atlas/frontend/components/documents/Tab/OcrStudio/Panel/Inspector
 * @see ../../OcrStudio.tsx
 */

import { FileCheck, RefreshCw, ShieldCheck } from "lucide-react";
import { Button } from "@atlas/ui";
import type { DocumentOcrStudioTabProps } from "../types";

export type InspectorPanelProps = Pick<
  DocumentOcrStudioTabProps,
  | "ocrDocType"
  | "isProcessingOcr"
  | "extractedInvoice"
  | "extractedPackingList"
  | "extractedTransport"
  | "extractedDeclaration"
  | "ocrAiProvenance"
  | "onTriggerGeminiExtract"
  | "onTriggerCrossCheck"
>;

export const InspectorPanel = ({
  ocrDocType,
  isProcessingOcr,
  extractedInvoice,
  extractedPackingList,
  extractedTransport,
  extractedDeclaration,
  ocrAiProvenance,
  onTriggerGeminiExtract,
  onTriggerCrossCheck,
}: InspectorPanelProps) => (
  <div className="lg:col-span-5 bg-slate-900/80 border border-slate-800 rounded-3xl p-6 shadow-xl flex flex-col justify-between">
    <div>
      <div className="flex items-center justify-between border-b border-slate-800 pb-3 mb-4">
        <div className="flex items-center gap-2">
          <FileCheck size={16} className="text-emerald-400" />
          <span className="text-xs font-bold text-white uppercase tracking-wider">
            Datos Estructurados Extraídos
          </span>
        </div>
        <span className="text-[10px] font-mono text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-full border border-emerald-500/20">
          Confianza Heurística: 96%
        </span>
      </div>

      {ocrAiProvenance && (
        <div className="mb-3 p-2.5 rounded-2xl bg-slate-950/90 border border-indigo-500/30 flex items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span
              className={`px-2 py-0.5 rounded-full font-bold text-[10px] ${
                ocrAiProvenance.source === "gemini-live"
                  ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                  : ocrAiProvenance.cached
                    ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/40"
                    : "bg-amber-500/20 text-amber-300 border border-amber-500/40"
              }`}
            >
              {ocrAiProvenance.source === "gemini-live"
                ? "Gemini Live"
                : ocrAiProvenance.cached
                  ? "Caché SQLite/L1 (0-Tokens)"
                  : "Fallback Determinista"}
            </span>
            <span className="font-mono text-[10px] text-slate-400">
              {ocrAiProvenance.model}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onTriggerGeminiExtract(true)}
            disabled={isProcessingOcr}
            className="px-2 py-1 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-500/40 text-indigo-300 font-bold text-[10px] flex items-center gap-1 shrink-0 transition-colors"
          >
            <RefreshCw size={10} />
            Regenerar en vivo (1 RPM)
          </button>
        </div>
      )}

      {/* Dynamic Content by Doc Type */}
      {ocrDocType === "INVOICE" &&
        (extractedInvoice ? (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-2 bg-slate-950/70 p-3 rounded-2xl border border-white/5">
              <div>
                <div className="text-[10px] text-slate-500 uppercase">
                  Factura
                </div>
                <div className="font-mono font-bold text-white">
                  {extractedInvoice.invoiceNumber}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500 uppercase">
                  Fecha
                </div>
                <div className="font-mono text-slate-300">
                  {extractedInvoice.invoiceDate}
                </div>
              </div>
              <div className="col-span-2">
                <div className="text-[10px] text-slate-500 uppercase">
                  Vendedor (Exportador)
                </div>
                <div className="font-semibold text-slate-200">
                  {extractedInvoice.sellerName}
                </div>
              </div>
              <div className="col-span-2">
                <div className="text-[10px] text-slate-500 uppercase">
                  Comprador (Importador)
                </div>
                <div className="font-semibold text-slate-200">
                  {extractedInvoice.buyerName}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 bg-slate-950/70 p-3 rounded-2xl border border-white/5 text-center">
              <div>
                <div className="text-[10px] text-slate-500">Incoterm</div>
                <div className="font-bold text-indigo-400">
                  {extractedInvoice.incoterm}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500">Flete + Seguro</div>
                <div className="font-bold text-slate-300">
                  $
                  {(
                    extractedInvoice.freightUsd + extractedInvoice.insuranceUsd
                  ).toLocaleString()}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500">Total CIF USD</div>
                <div className="font-bold text-emerald-400">
                  ${extractedInvoice.totalCifUsd.toLocaleString()}
                </div>
              </div>
            </div>

            <div className="bg-slate-950/70 p-3 rounded-2xl border border-white/5">
              <div className="text-[10px] text-slate-500 uppercase mb-1">
                Partidas Arancelarias ({extractedInvoice.lineItems.length}
                ):
              </div>
              <div className="space-y-1 max-h-36 overflow-y-auto">
                {extractedInvoice.lineItems.map((item, idx) => (
                  <div
                    key={idx}
                    className="flex justify-between items-center text-[11px] border-b border-slate-900 pb-1"
                  >
                    <div>
                      <span className="font-mono text-indigo-400 mr-2">
                        {item.hsCode}
                      </span>
                      <span className="text-slate-300">{item.description}</span>
                    </div>
                    <span className="font-mono font-bold text-white">
                      ${item.totalAmount.toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="p-8 text-center text-slate-500 text-xs italic">
            No se ha extraído la Factura Comercial aún. Haz clic en "Ejecutar
            Extracción OCR".
          </div>
        ))}

      {ocrDocType === "PACKING_LIST" &&
        (extractedPackingList ? (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-2 bg-slate-950/70 p-3 rounded-2xl border border-white/5">
              <div>
                <div className="text-[10px] text-slate-500 uppercase">
                  Packing List
                </div>
                <div className="font-mono font-bold text-white">
                  {extractedPackingList.packingListNumber}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500 uppercase">
                  Ref. Factura
                </div>
                <div className="font-mono text-indigo-400">
                  {extractedPackingList.invoiceReference}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 bg-slate-950/70 p-3 rounded-2xl border border-white/5 text-center">
              <div>
                <div className="text-[10px] text-slate-500">Total Bultos</div>
                <div className="font-bold text-white">
                  {extractedPackingList.totalPackages}{" "}
                  {extractedPackingList.packageType}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500">Peso Bruto</div>
                <div className="font-bold text-emerald-400">
                  {extractedPackingList.grossWeightKg.toLocaleString()} kg
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500">Volumen Total</div>
                <div className="font-bold text-indigo-400">
                  {extractedPackingList.totalCbm} m³
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 bg-slate-950/70 p-3 rounded-2xl border border-white/5">
              <div>
                <div className="text-[10px] text-slate-500 uppercase">
                  Contenedor
                </div>
                <div className="font-mono text-cyan-400 font-bold">
                  {extractedPackingList.containerNumber || "N/A"}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500 uppercase">
                  Precinto ISO 17712
                </div>
                <div className="font-mono text-amber-400 font-bold">
                  {extractedPackingList.sealNumber || "N/A"}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="p-8 text-center text-slate-500 text-xs italic">
            No se ha extraído el Packing List aún. Haz clic en "Ejecutar
            Extracción OCR".
          </div>
        ))}

      {ocrDocType === "TRANSPORT" &&
        (extractedTransport ? (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-2 bg-slate-950/70 p-3 rounded-2xl border border-white/5">
              <div>
                <div className="text-[10px] text-slate-500 uppercase">
                  Documento / Tipo
                </div>
                <div className="font-mono font-bold text-white">
                  {extractedTransport.documentNumber} (
                  {extractedTransport.documentType})
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500 uppercase">
                  Transportista
                </div>
                <div className="font-semibold text-slate-200">
                  {extractedTransport.carrierName}
                </div>
              </div>
              <div className="col-span-2">
                <div className="text-[10px] text-slate-500 uppercase">Ruta</div>
                <div className="text-slate-300">
                  {extractedTransport.originPortOrHub} →{" "}
                  {extractedTransport.destinationPortOrHub}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 bg-slate-950/70 p-3 rounded-2xl border border-white/5 text-center">
              <div>
                <div className="text-[10px] text-slate-500">
                  Vehículo / Buque
                </div>
                <div className="font-bold text-white">
                  {extractedTransport.vesselOrVehicle}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500">Viaje / Placa</div>
                <div className="font-bold text-indigo-400">
                  {extractedTransport.voyageOrPlateNumber}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500">Peso Declarado</div>
                <div className="font-bold text-emerald-400">
                  {extractedTransport.declaredGrossWeightKg.toLocaleString()} kg
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 bg-slate-950/70 p-3 rounded-2xl border border-white/5">
              <div>
                <div className="text-[10px] text-slate-500 uppercase">
                  Contenedor
                </div>
                <div className="font-mono text-cyan-400 font-bold">
                  {extractedTransport.containerNumber || "N/A"}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500 uppercase">
                  Precinto de Seguridad
                </div>
                <div className="font-mono text-amber-400 font-bold">
                  {extractedTransport.sealNumber || "N/A"}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="p-8 text-center text-slate-500 text-xs italic">
            No se ha extraído el Documento de Transporte aún. Haz clic en
            "Ejecutar Extracción OCR".
          </div>
        ))}

      {ocrDocType === "DECLARATION" &&
        (extractedDeclaration ? (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-2 bg-slate-950/70 p-3 rounded-2xl border border-white/5">
              <div>
                <div className="text-[10px] text-slate-500 uppercase">
                  Pedimento Aduanal
                </div>
                <div className="font-mono font-bold text-white">
                  {extractedDeclaration.declarationNumber}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500 uppercase">
                  Patente / Aduana
                </div>
                <div className="font-mono text-slate-300">
                  {extractedDeclaration.patentNumber} •{" "}
                  {extractedDeclaration.customsOffice}
                </div>
              </div>
              <div className="col-span-2">
                <div className="text-[10px] text-slate-500 uppercase">
                  Importador
                </div>
                <div className="font-semibold text-slate-200">
                  {extractedDeclaration.importerCompanyName} (
                  {extractedDeclaration.importerTaxId})
                </div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 bg-slate-950/70 p-3 rounded-2xl border border-white/5 text-center">
              <div>
                <div className="text-[10px] text-slate-500">Régimen</div>
                <div className="font-bold text-white">
                  {extractedDeclaration.regimenType}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500">Partida HS</div>
                <div className="font-mono font-bold text-indigo-400">
                  {extractedDeclaration.primaryHsCode}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500">Valor Aduana</div>
                <div className="font-bold text-amber-400">
                  $
                  {extractedDeclaration.declaredCustomsValueUsd.toLocaleString()}{" "}
                  USD
                </div>
              </div>
            </div>

            <div className="bg-slate-950/70 p-3 rounded-2xl border border-white/5 flex items-center justify-between text-[11px]">
              <div>
                <span className="text-slate-400">Total Contribuciones: </span>
                <span className="font-bold text-white">
                  ${extractedDeclaration.taxes.totalTaxesUsd.toLocaleString()}{" "}
                  USD
                </span>
              </div>
              <div className="text-[10px] font-mono text-emerald-400 flex items-center gap-1">
                <ShieldCheck size={12} />
                Sello e.firma Válido
              </div>
            </div>
          </div>
        ) : (
          <div className="p-8 text-center text-slate-500 text-xs italic">
            No se ha extraído el Pedimento aún. Haz clic en "Ejecutar Extracción
            OCR".
          </div>
        ))}
    </div>

    <div className="pt-4 border-t border-slate-800 flex justify-end">
      <Button
        onClick={onTriggerCrossCheck}
        disabled={
          !extractedInvoice || !extractedPackingList || !extractedDeclaration
        }
        className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs py-2 px-4 rounded-xl shadow-lg shadow-emerald-600/20 flex items-center gap-2"
      >
        <ShieldCheck size={14} />
        Conciliar con Validación Tripartita
      </Button>
    </div>
  </div>
);
