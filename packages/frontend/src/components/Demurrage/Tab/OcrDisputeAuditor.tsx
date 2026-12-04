/**
 * @file OcrDisputeAuditor.tsx
 * @description Interactive industrial cockpit for Carrier Demurrage & Detention Invoice OCR Extraction,
 * Terminal Gate Telemetry Cross-Referencing, Overcharge Detection (OSRA-22), and Automated Dispute Generation.
 * @module @atlas/frontend/components/Demurrage/Tab
 * @see {@link docs/adr/0053-carrier-demurrage-and-detention-invoice-ocr-and-discrepancy-auditor.md}
 */

import { useState } from "react";
import {
  FileText,
  AlertTriangle,
  Scale,
  Copy,
  Check,
  RefreshCw,
  Search,
  Sparkles,
} from "lucide-react";
import { authFetch } from "../../../lib/api";
import {
  useEngineEvaluations,
  type EngineEvaluationRecord,
} from "../../../hooks/useEngineEvaluations";
import { EngineContextBar } from "../../shared/EngineContextBar";

interface TariffRateTier {
  fromDay: number;
  toDay?: number;
  dailyRate: number;
  currency: string;
}

interface ParsedContainerCharge {
  containerNumber: string;
  containerType: string;
  chargeType: string;
  freeTimeStartDate?: string;
  freeTimeEndDate?: string;
  freeTimeDaysAllowed: number;
  billedStartDate: string;
  billedEndDate: string;
  totalBilledDays: number;
  rateTiers: TariffRateTier[];
  totalBilledAmount: number;
  currency: string;
}

interface ParsedDndInvoice {
  carrierName: string;
  carrierScac: string;
  invoiceNumber: string;
  invoiceDate: string;
  invoiceDueDate?: string;
  billOfLadingNumber?: string;
  portOfDischarge?: string;
  currency: string;
  containers: ParsedContainerCharge[];
  totalInvoiceAmount: number;
}

interface AuditDiscrepancyLine {
  containerNumber: string;
  discrepancyCode: string;
  dateInterval: { from: string; to: string };
  disputedDays: number;
  dailyRate: number;
  disputedAmount: number;
  currency: string;
  legalBasis: string;
  evidenceDescription: string;
}

interface DemurrageAuditResult {
  invoiceNumber: string;
  carrierName: string;
  carrierScac: string;
  invoiceDate: string;
  totalContainersAudited: number;
  totalBilledAmount: number;
  totalLegitimateAmount: number;
  totalDisputedAmount: number;
  currency: string;
  allDiscrepancies: AuditDiscrepancyLine[];
  overallVerdict:
    "APPROVED_CLEAN" | "DISPUTE_RECOMMENDED" | "STATUTORY_VOID_REJECT_ENTIRELY";
  statutoryVoidReason?: string;
  summaryRemarks: string;
}

interface DisputePackage {
  disputeReference: string;
  generatedAt: string;
  disputedTotalAmount: number;
  currency: string;
  disputeLetterMarkdown: string;
  evidenceSummaryList: string[];
  fmcStatutoryCitations: string[];
}

const SAMPLE_INVOICE_TEXT = `MEDITERRANEAN SHIPPING COMPANY (USA) INC.
INVOICE NUMBER: MSC-DND-2026-98104
INVOICE DATE: 2026-11-20
DUE DATE: 2026-12-20
B/L NUMBER: MSCU991827361
PORT OF DISCHARGE: USLAX (LOS ANGELES)

CONTAINER CHARGES ITEMIZATION:
Container: MSCU7819201 (40HC)
Type: DEMURRAGE
Billed Period: 2026-11-06 to 2026-11-14 (9 Days)
Tariff Applied:
Days 1-5: $150.00 / day
Days 6+: $250.00 / day
Total Amount: $1,750.00 USD

Container: MSCU8821934 (40HC)
Type: DEMURRAGE
Billed Period: 2026-11-07 to 2026-11-15 (9 Days)
Total Amount: $1,750.00 USD`;

export function OcrDisputeAuditor() {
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
  } = useEngineEvaluations({ engineDomain: "DEMURRAGE_OCR" });

  const [ocrText, setOcrText] = useState(SAMPLE_INVOICE_TEXT);
  const [isParsing, setIsParsing] = useState(false);
  const [parsedInvoice, setParsedInvoice] = useState<ParsedDndInvoice | null>(
    null,
  );

  // Terminal telemetry state
  const [availabilityDate, setAvailabilityDate] = useState("2026-11-09");
  const [gateClosureStart, setGateClosureStart] = useState("2026-11-11");
  const [gateClosureEnd, setGateClosureEnd] = useState("2026-11-12");
  const [gateClosureReason, setGateClosureReason] = useState(
    "Terminal Gate Outage & Dual-Transaction Mandate",
  );

  const [isAuditing, setIsAuditing] = useState(false);
  const [auditResult, setAuditResult] = useState<DemurrageAuditResult | null>(
    null,
  );

  const [isGeneratingDispute, setIsGeneratingDispute] = useState(false);
  const [disputePackage, setDisputePackage] = useState<DisputePackage | null>(
    null,
  );
  const [copiedLetter, setCopiedLetter] = useState(false);

  // Parse raw OCR text
  const handleParseOcr = async () => {
    setIsParsing(true);
    try {
      const res = await authFetch("/api/demurrage/ocr-auditor/parse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shipmentId: selectedShipmentId,
          rawText: ocrText,
        }),
      });
      if (!res.ok)
        throw new Error("OCR parsing failed with status " + res.status);
      const data: ParsedDndInvoice = await res.json();
      setParsedInvoice(data);
      capturePersistenceMeta(data);
    } catch (err: unknown) {
      console.error("OCR parse error:", err);
    } finally {
      setIsParsing(false);
    }
  };

  // Run audit against terminal telemetry
  const handleAuditDiscrepancies = async () => {
    if (!parsedInvoice) return;
    setIsAuditing(true);
    try {
      // Build telemetry map for all containers in the invoice
      const telemetryMap: Record<string, unknown> = {};
      for (const c of parsedInvoice.containers) {
        telemetryMap[c.containerNumber] = {
          containerNumber: c.containerNumber,
          physicalAvailabilityDate: availabilityDate,
          terminalOutages: [
            {
              startDate: gateClosureStart,
              endDate: gateClosureEnd,
              reason: gateClosureReason,
            },
          ],
        };
      }

      const res = await authFetch("/api/demurrage/ocr-auditor/audit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shipmentId: selectedShipmentId,
          invoice: parsedInvoice,
          telemetryMap,
        }),
      });

      if (!res.ok)
        throw new Error("Demurrage audit failed with status " + res.status);
      const data: DemurrageAuditResult = await res.json();
      setAuditResult(data);
      capturePersistenceMeta(data);
    } catch (err: unknown) {
      console.error("Audit error:", err);
    } finally {
      setIsAuditing(false);
    }
  };

  // Generate formal dispute notice
  const handleGenerateDispute = async () => {
    if (!auditResult) return;
    setIsGeneratingDispute(true);
    try {
      const res = await authFetch(
        "/api/demurrage/ocr-auditor/generate-dispute",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            shipmentId: selectedShipmentId,
            auditResult,
            merchant: {
              companyName: "Atlas Logistics Iberia S.L.",
              officerName: "Maritime Operations Lead",
              officerTitle: "Head of Maritime Operations",
              email: "operations@atlaslogistics.com",
            },
          }),
        },
      );

      if (!res.ok)
        throw new Error("Dispute generation failed with status " + res.status);
      const data: DisputePackage = await res.json();
      setDisputePackage(data);
      capturePersistenceMeta(data);
    } catch (err: unknown) {
      console.error("Dispute error:", err);
    } finally {
      setIsGeneratingDispute(false);
    }
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedLetter(true);
    setTimeout(() => setCopiedLetter(false), 2000);
  };

  const handleLoadSavedEvaluation = (record: EngineEvaluationRecord) => {
    if (record.engineAction === "parse") {
      setParsedInvoice(record.resultPayload as unknown as ParsedDndInvoice);
    } else if (record.engineAction === "audit") {
      setAuditResult(record.resultPayload as unknown as DemurrageAuditResult);
    } else if (record.engineAction === "generate-dispute") {
      setDisputePackage(record.resultPayload as unknown as DisputePackage);
    }
  };

  return (
    <div className="space-y-6 text-slate-100 p-4 md:p-6 bg-slate-900/60 border border-slate-800 rounded-3xl backdrop-blur-xl">
      <EngineContextBar
        engineLabel="ADR 0053 Demurrage OCR Auditor"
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

      {/* Header Banner */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pb-4 border-b border-slate-800">
        <div>
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded text-[10px] font-bold tracking-wider uppercase bg-amber-500/20 text-amber-400 border border-amber-500/30">
              ADR 0053 Carrier D&D OCR Auditor
            </span>
            <span className="px-2 py-0.5 rounded text-[10px] font-bold tracking-wider uppercase bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
              OSRA-22 / 46 CFR Part 541
            </span>
          </div>
          <h2 className="text-xl font-black text-white mt-1 flex items-center gap-2">
            <Search className="w-5 h-5 text-amber-400" />
            Auditor OCR de Facturas de Demurrage & Telemetría Terminal
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Extracción automática de facturas PDF marítimas, cotejo con eventos
            de puerta y cálculo de sobrecostes ilegítimos.
          </p>
        </div>
      </div>

      {/* Grid: 2 Columns */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: OCR Input & Telemetry Config */}
        <div className="lg:col-span-6 space-y-4">
          {/* Step 1: Raw OCR Ingestion */}
          <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-white flex items-center gap-2">
                <FileText className="w-4 h-4 text-amber-400" /> Paso 1: Ingesta
                de Factura OCR / Texto Sin Estructurar
              </span>
              <button
                onClick={() => setOcrText(SAMPLE_INVOICE_TEXT)}
                className="text-[11px] text-amber-400 hover:text-amber-300 underline"
              >
                Cargar Muestra Real MSC
              </button>
            </div>

            <textarea
              rows={6}
              value={ocrText}
              onChange={(e) => setOcrText(e.target.value)}
              className="w-full bg-slate-900 border border-slate-700 rounded-xl p-3 text-xs font-mono text-slate-200 focus:outline-none focus:border-amber-500"
              placeholder="Pegue aquí el texto extraído del PDF de la naviera..."
            />

            <button
              onClick={handleParseOcr}
              disabled={isParsing || !ocrText}
              className="w-full py-2 bg-amber-600 hover:bg-amber-500 font-bold text-white text-xs rounded-xl shadow-lg shadow-amber-600/30 flex items-center justify-center gap-2 transition-all active:scale-98"
            >
              {isParsing ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4" />
              )}
              Extraer y Normalizar Factura OCR
            </button>
          </div>

          {/* Step 2: Terminal Gate Telemetry Configuration */}
          <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-4 space-y-3">
            <span className="text-xs font-bold text-white flex items-center gap-2">
              <Scale className="w-4 h-4 text-emerald-400" /> Paso 2: Telemetría
              de Terminal & Milestones Operativos
            </span>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-slate-400 mb-1">
                  Fecha Disponibilidad Física Real
                </label>
                <input
                  type="date"
                  value={availabilityDate}
                  onChange={(e) => setAvailabilityDate(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white font-mono"
                />
              </div>

              <div>
                <label className="block text-slate-400 mb-1">
                  Motivo Cierre / Parada Reloj
                </label>
                <input
                  type="text"
                  value={gateClosureReason}
                  onChange={(e) => setGateClosureReason(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white"
                />
              </div>

              <div>
                <label className="block text-slate-400 mb-1">
                  Inicio Cierre Puerta Terminal
                </label>
                <input
                  type="date"
                  value={gateClosureStart}
                  onChange={(e) => setGateClosureStart(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white font-mono"
                />
              </div>

              <div>
                <label className="block text-slate-400 mb-1">
                  Fin Cierre Puerta Terminal
                </label>
                <input
                  type="date"
                  value={gateClosureEnd}
                  onChange={(e) => setGateClosureEnd(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white font-mono"
                />
              </div>
            </div>

            <button
              onClick={handleAuditDiscrepancies}
              disabled={isAuditing || !parsedInvoice}
              className="w-full py-2 bg-emerald-600 hover:bg-emerald-500 font-bold text-white text-xs rounded-xl shadow-lg shadow-emerald-600/30 flex items-center justify-center gap-2 transition-all active:scale-98 disabled:opacity-50"
            >
              {isAuditing ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <Scale className="w-4 h-4" />
              )}
              Auditar Discrepancias contra Telemetría
            </button>
          </div>
        </div>

        {/* Right Column: Parsed Invoice & Audit Results */}
        <div className="lg:col-span-6 space-y-4">
          {/* Parsed Invoice Preview */}
          {parsedInvoice && (
            <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                <div>
                  <span className="text-[10px] text-amber-400 font-bold uppercase tracking-wider block">
                    Factura Detectada
                  </span>
                  <span className="text-sm font-black text-white">
                    {parsedInvoice.carrierName} ({parsedInvoice.carrierScac})
                  </span>
                </div>
                <div className="text-right">
                  <span className="text-[10px] text-slate-400 block font-mono">
                    Nº {parsedInvoice.invoiceNumber}
                  </span>
                  <span className="text-sm font-bold text-emerald-400 font-mono">
                    {parsedInvoice.totalInvoiceAmount.toLocaleString()}{" "}
                    {parsedInvoice.currency}
                  </span>
                </div>
              </div>

              <div className="text-xs space-y-1">
                <span className="text-[10px] text-slate-400 uppercase font-semibold block">
                  Contenedores Facturados ({parsedInvoice.containers.length}):
                </span>
                {parsedInvoice.containers.map((c) => (
                  <div
                    key={c.containerNumber}
                    className="flex items-center justify-between p-2 rounded-lg bg-slate-900 border border-slate-800 text-[11px]"
                  >
                    <span className="font-mono font-bold text-white">
                      {c.containerNumber} ({c.containerType})
                    </span>
                    <span className="text-slate-400 font-mono">
                      {c.billedStartDate} al {c.billedEndDate} (
                      {c.totalBilledDays} días)
                    </span>
                    <span className="font-mono text-amber-300 font-bold">
                      {c.totalBilledAmount.toLocaleString()} {c.currency}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Audit Results Card */}
          {auditResult && (
            <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-4 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                <div>
                  <span className="text-[10px] text-emerald-400 font-bold uppercase tracking-wider block">
                    Veredicto Auditoría
                  </span>
                  <span className="text-sm font-black text-white">
                    {auditResult.overallVerdict.replace(/_/g, " ")}
                  </span>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                    auditResult.overallVerdict === "APPROVED_CLEAN"
                      ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                      : "bg-rose-500/20 text-rose-300 border border-rose-500/30"
                  }`}
                >
                  {auditResult.allDiscrepancies.length} Discrepancias
                </span>
              </div>

              {/* Financial KPI Summary */}
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="p-2.5 bg-slate-900 rounded-xl border border-slate-800">
                  <span className="text-[10px] text-slate-400 uppercase font-semibold block">
                    Total Facturado
                  </span>
                  <span className="text-sm font-black text-white font-mono">
                    {auditResult.totalBilledAmount.toLocaleString()} $
                  </span>
                </div>
                <div className="p-2.5 bg-emerald-950/30 rounded-xl border border-emerald-800/40">
                  <span className="text-[10px] text-emerald-400 uppercase font-semibold block">
                    Importe Legítimo
                  </span>
                  <span className="text-sm font-black text-emerald-300 font-mono">
                    {auditResult.totalLegitimateAmount.toLocaleString()} $
                  </span>
                </div>
                <div className="p-2.5 bg-rose-950/30 rounded-xl border border-rose-800/40">
                  <span className="text-[10px] text-rose-400 uppercase font-semibold block">
                    Sobrecoste Ilegítimo
                  </span>
                  <span className="text-sm font-black text-rose-300 font-mono">
                    {auditResult.totalDisputedAmount.toLocaleString()} $
                  </span>
                </div>
              </div>

              {/* Discrepancies Table */}
              <div className="space-y-1.5 text-xs">
                <span className="text-[10px] text-slate-400 uppercase font-semibold block">
                  Detalle de Discrepancias Detectadas:
                </span>
                <div className="max-h-48 overflow-y-auto space-y-1 pr-1">
                  {auditResult.allDiscrepancies.map((d, i) => (
                    <div
                      key={i}
                      className="p-2 bg-slate-900 border border-slate-800 rounded-lg text-[11px] space-y-0.5"
                    >
                      <div className="flex items-center justify-between font-mono">
                        <span className="font-bold text-amber-300">
                          {d.containerNumber} - {d.discrepancyCode}
                        </span>
                        <span className="text-rose-400 font-bold">
                          -{d.disputedAmount.toLocaleString()} {d.currency}
                        </span>
                      </div>
                      <p className="text-slate-400 text-[10px]">
                        {d.evidenceDescription}
                      </p>
                      <span className="text-[10px] text-indigo-400 font-mono block">
                        {d.legalBasis}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <button
                onClick={handleGenerateDispute}
                disabled={
                  isGeneratingDispute || auditResult.totalDisputedAmount <= 0
                }
                className="w-full py-2 bg-rose-600 hover:bg-rose-500 font-bold text-white text-xs rounded-xl shadow-lg shadow-rose-600/30 flex items-center justify-center gap-2 transition-all active:scale-98 disabled:opacity-50"
              >
                {isGeneratingDispute ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <AlertTriangle className="w-4 h-4" />
                )}
                Generar Reclamación y Notificación de Disputa
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Generated Dispute Package & Demand Letter */}
      {disputePackage && (
        <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <div>
              <span className="text-[10px] text-amber-400 font-bold uppercase tracking-wider block">
                Escrito Oficial de Disputa
              </span>
              <span className="text-sm font-black text-white font-mono">
                {disputePackage.disputeReference}
              </span>
            </div>
            <button
              onClick={() =>
                copyToClipboard(disputePackage.disputeLetterMarkdown)
              }
              className="flex items-center gap-1.5 px-3 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs rounded-lg transition-all"
            >
              {copiedLetter ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              {copiedLetter ? "Copiado!" : "Copiar Escrito"}
            </button>
          </div>

          <pre className="p-4 bg-slate-900 rounded-xl border border-slate-800 text-slate-300 font-mono text-xs overflow-x-auto max-h-72 leading-relaxed">
            {disputePackage.disputeLetterMarkdown}
          </pre>
        </div>
      )}
    </div>
  );
}

export default OcrDisputeAuditor;
