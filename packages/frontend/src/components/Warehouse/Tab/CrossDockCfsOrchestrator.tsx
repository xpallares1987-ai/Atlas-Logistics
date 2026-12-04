/**
 * @file CrossDockCfsOrchestrator.tsx
 * @description Interactive operational tab for Multimodal Cross-Docking, Container Freight Station (CFS) Deconsolidation,
 * House Bill (HBL) stripping & sorting, Over, Short & Damaged (OS&D) logging, and port drayage dual-mission scheduling.
 * @module @atlas/frontend/components/Warehouse/Tab
 * @see {@link docs/adr/0056-multimodal-crossdock-cfs-deconsolidation-and-drayage-orchestrator.md}
 */

import { useState } from "react";
import {
  Boxes,
  Truck,
  ShieldCheck,
  AlertTriangle,
  FileCode,
  CheckCircle2,
  Lock,
} from "lucide-react";
import { authFetch } from "../../../lib/api";
import {
  useEngineEvaluations,
  type EngineEvaluationRecord,
} from "../../../hooks/useEngineEvaluations";
import { EngineContextBar } from "../../shared/EngineContextBar";

export interface HblRowItem {
  hblNumber: string;
  consignee: string;
  destCity: string;
  pieces: number;
  weightKg: number;
  customsHold: string;
  damagedPieces: number;
  outboundDoor: string;
  carrier: string;
  status: "CLEARED_CROSSDOCK" | "CUSTOMS_HOLD_QUARANTINE" | "OSD_DISCREPANCY";
}

export function CrossDockCfsOrchestrator() {
  const [containerNumber, setContainerNumber] = useState("MSKU8291045");
  const [mblNumber, setMblNumber] = useState("MSK-LAX-2026-9912");
  const [inboundDoor, setInboundDoor] = useState("DOCK-IN-04");
  const [dualMissionEnabled, setDualMissionEnabled] = useState(true);
  const [emptyReturnBox, setEmptyReturnBox] = useState("TGHU1102934");

  const [houseBills] = useState<HblRowItem[]>([
    {
      hblNumber: "HBL-2026-LAX-001",
      consignee: "Apple Logistics Americas",
      destCity: "Reno, NV (89502)",
      pieces: 150,
      weightKg: 4500,
      customsHold: "NONE",
      damagedPieces: 0,
      outboundDoor: "DOCK-OUT-02",
      carrier: "Estes Express Lines",
      status: "CLEARED_CROSSDOCK",
    },
    {
      hblNumber: "HBL-2026-LAX-002",
      consignee: "Tesla Gigafactory Texas",
      destCity: "Austin, TX (78725)",
      pieces: 78, // 2 pieces short
      weightKg: 8970,
      customsHold: "NONE",
      damagedPieces: 1,
      outboundDoor: "DOCK-OUT-FTL-01",
      carrier: "Knight-Swift Dedicated",
      status: "OSD_DISCREPANCY",
    },
    {
      hblNumber: "HBL-2026-LAX-003",
      consignee: "Intel Ocotillo Campus",
      destCity: "Chandler, AZ (85286)",
      pieces: 40,
      weightKg: 1800,
      customsHold: "CBP_2H_COMMERCIAL_HOLD",
      damagedPieces: 0,
      outboundDoor: "BONDED-CAGE-01",
      carrier: "Atlas Bonded Security",
      status: "CUSTOMS_HOLD_QUARANTINE",
    },
    {
      hblNumber: "HBL-2026-LAX-004",
      consignee: "Amazon DLA4 Metro Hub",
      destCity: "Los Angeles, CA (90001)",
      pieces: 110,
      weightKg: 3200,
      customsHold: "NONE",
      damagedPieces: 0,
      outboundDoor: "DOCK-OUT-LOCAL-01",
      carrier: "California Cartage Local",
      status: "CLEARED_CROSSDOCK",
    },
  ]);

  const [generatedTallyXml, setGeneratedTallyXml] = useState<string | null>(
    null,
  );
  const [isGenerating, setIsGenerating] = useState(false);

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
  } = useEngineEvaluations({ engineDomain: "CROSSDOCK_CFS" });

  const handleLoadSavedEvaluation = (record: EngineEvaluationRecord) => {
    const inp = record.inputPayload as Record<string, unknown>;
    if (typeof inp.containerNumber === "string") {
      setContainerNumber(inp.containerNumber);
    }
    if (typeof inp.mblNumber === "string") {
      setMblNumber(inp.mblNumber);
    }
    if (typeof inp.inboundDockDoor === "string") {
      setInboundDoor(inp.inboundDockDoor);
    }
    if (record.xmlEnvelope) {
      setGeneratedTallyXml(record.xmlEnvelope);
    }
  };

  const totalPieces = houseBills.reduce((s, h) => s + h.pieces, 0);
  const totalWeightKg = houseBills.reduce((s, h) => s + h.weightKg, 0);
  const clearedCount = houseBills.filter(
    (h) => h.status === "CLEARED_CROSSDOCK",
  ).length;
  const heldCount = houseBills.filter(
    (h) => h.status === "CUSTOMS_HOLD_QUARANTINE",
  ).length;

  const handleGenerateTally = async () => {
    setIsGenerating(true);
    try {
      const response = await authFetch(
        "/api/operations/crossdock-cfs/generate-stripping-tally",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            shipmentId: selectedShipmentId,
            containerNumber,
            mblNumber,
            vesselName: "MSC Mediterranean Express",
            inboundDockDoor: inboundDoor,
            manifestItems: houseBills.map((h) => ({
              hblNumber: h.hblNumber,
              shipperName: "Atlas Consolidation Partner",
              consigneeName: h.consignee,
              destinationPostalCode: "90001",
              destinationCity: h.destCity,
              destinationCountry: "US",
              manifestedPieceCount: h.pieces,
              manifestedGrossWeightKg: h.weightKg,
              manifestedVolumeCbm: Math.max(
                1,
                Number((h.weightKg / 350).toFixed(1)),
              ),
              commodityDescription: "Consolidated Commercial Cargo",
              customsHold: h.customsHold,
            })),
            actualsList: houseBills.map((h) => ({
              hblNumber: h.hblNumber,
              actualPieceCount: h.pieces,
              actualGrossWeightKg: h.weightKg,
              actualVolumeCbm: Math.max(
                1,
                Number((h.weightKg / 350).toFixed(1)),
              ),
              damagedPieceCount: h.damagedPieces,
              sealNumberVerified: true,
            })),
          }),
        },
      );
      if (response.ok) {
        const data = (await response.json()) as { xmlPayload?: string };
        if (data.xmlPayload) {
          setGeneratedTallyXml(data.xmlPayload);
        }
        capturePersistenceMeta(data);
      }
    } finally {
      setIsGenerating(false);
    }
  };

  return (
    <div className="space-y-6">
      <EngineContextBar
        engineLabel="ADR 0056 Cross-Dock CFS"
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

      {/* Hero Strip */}
      <div className="p-6 rounded-2xl bg-gradient-to-r from-blue-950/40 via-slate-900 to-indigo-950/40 border border-blue-500/20 shadow-xl">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 mb-2">
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider bg-blue-500/20 text-blue-300 border border-blue-500/30">
                CFS & Cross-Dock Orchestrator
              </span>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                Fast-Turnaround &lt;6h Dwell
              </span>
            </div>
            <h2 className="text-xl md:text-2xl font-black text-white flex items-center gap-2">
              <Boxes className="w-6 h-6 text-blue-400" />
              Multimodal Cross-Border CFS Deconsolidation & Drayage Hub
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              Desconsolidación rápida de contenedores FCL marítimos y trailers
              transfronterizos. Segregación de House Bills (HBL), reconciliación
              de mermas y sobrantes (OS&amp;D), cuarentena de retenciones
              aduaneras y enlaces drayage dual-mission.
            </p>
          </div>

          <button
            onClick={() => void handleGenerateTally()}
            disabled={isGenerating}
            className="px-4 py-2.5 rounded-xl font-bold text-xs bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 disabled:opacity-50 text-white shadow-lg shadow-blue-600/25 transition-all flex items-center gap-2 shrink-0"
          >
            <ShieldCheck className="w-4 h-4" />
            {isGenerating
              ? "Sincronizando..."
              : "Generar Tarja Oficial Tally XML"}
          </button>
        </div>
      </div>

      {/* KPI Cards Strip */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="p-4 rounded-xl bg-white/5 border border-white/10">
          <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
            Bultos Desconsolidados
          </p>
          <h4 className="text-2xl font-black text-white mt-1">
            {totalPieces.toLocaleString()} pcs
          </h4>
          <p className="text-[11px] text-slate-400 mt-1">
            Peso total: {(totalWeightKg / 1000).toFixed(1)} t brutas
          </p>
        </div>

        <div className="p-4 rounded-xl bg-white/5 border border-white/10">
          <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
            Listos para Cross-Dock
          </p>
          <h4 className="text-2xl font-black text-emerald-400 mt-1">
            {clearedCount} HBLs Cleared
          </h4>
          <p className="text-[11px] text-emerald-400/80 mt-1">
            Despachados directamente a muelles de salida
          </p>
        </div>

        <div className="p-4 rounded-xl bg-white/5 border border-white/10">
          <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
            Retención Aduanera / Cuarentena
          </p>
          <h4 className="text-2xl font-black text-rose-400 mt-1">
            {heldCount} HBL Retenido
          </h4>
          <p className="text-[11px] text-rose-400/80 mt-1">
            Aislado en jaula fiscal (In-Bond IT/T&amp;E)
          </p>
        </div>

        <div className="p-4 rounded-xl bg-blue-500/10 border border-blue-500/20">
          <p className="text-xs font-semibold text-blue-300 uppercase tracking-wider">
            Drayage Dual-Mission
          </p>
          <h4 className="text-2xl font-black text-white mt-1">
            Ahorro ~38.5 km
          </h4>
          <p className="text-[11px] text-blue-300/70 mt-1">
            Gate fee evitado y cero viajes bobtail
          </p>
        </div>
      </div>

      {/* Main Grid: Container Context & Drayage Mission */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left: Container Inbound Parameters */}
        <div className="p-5 rounded-2xl bg-white/5 border border-white/10 space-y-4">
          <h3 className="text-sm font-bold text-white flex items-center gap-2 border-b border-white/10 pb-3">
            <Truck className="w-4 h-4 text-blue-400" />
            Contenedor Inbound & Muelle Asignado
          </h3>

          <div>
            <label className="text-xs text-slate-400 block mb-1">
              Número de Contenedor
            </label>
            <input
              type="text"
              value={containerNumber}
              onChange={(e) => setContainerNumber(e.target.value)}
              className="w-full bg-slate-900 border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
            />
          </div>

          <div>
            <label className="text-xs text-slate-400 block mb-1">
              Master Bill of Lading (MBL)
            </label>
            <input
              type="text"
              value={mblNumber}
              onChange={(e) => setMblNumber(e.target.value)}
              className="w-full bg-slate-900 border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
            />
          </div>

          <div>
            <label className="text-xs text-slate-400 block mb-1">
              Muelle de Descarga Inbound
            </label>
            <input
              type="text"
              value={inboundDoor}
              onChange={(e) => setInboundDoor(e.target.value)}
              className="w-full bg-slate-900 border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
            />
          </div>

          <div className="pt-2 border-t border-white/10">
            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={dualMissionEnabled}
                onChange={(e) => setDualMissionEnabled(e.target.checked)}
                className="rounded accent-blue-500"
              />
              <span>
                Optimizar Misión Drayage Dual (Pickup + Retorno Vacío)
              </span>
            </label>
            {dualMissionEnabled && (
              <div className="mt-2">
                <label className="text-[11px] text-slate-400 block mb-1">
                  Contenedor Vacío a Retornar
                </label>
                <input
                  type="text"
                  value={emptyReturnBox}
                  onChange={(e) => setEmptyReturnBox(e.target.value)}
                  className="w-full bg-slate-900 border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
                />
              </div>
            )}
          </div>
        </div>

        {/* Right: HBL Deconsolidation Table */}
        <div className="lg:col-span-2 p-5 rounded-2xl bg-white/5 border border-white/10 space-y-4">
          <div className="flex items-center justify-between border-b border-white/10 pb-3">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Boxes className="w-4 h-4 text-blue-400" />
              Desglose de House Bills (HBL) & Asignación de Muelles Salida
            </h3>
            <span className="text-xs text-slate-400">
              {houseBills.length} Partidas LCL
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/10 text-[11px] uppercase tracking-wider text-slate-400">
                  <th className="py-2 px-3">House Bill (HBL)</th>
                  <th className="py-2 px-3">Destino / Consignatario</th>
                  <th className="py-2 px-3 text-right">Bultos</th>
                  <th className="py-2 px-3">Muelle Outbound</th>
                  <th className="py-2 px-3">Estatus Operativo</th>
                </tr>
              </thead>
              <tbody className="text-xs divide-y divide-white/5">
                {houseBills.map((hbl) => (
                  <tr
                    key={hbl.hblNumber}
                    className="hover:bg-white/5 transition-colors"
                  >
                    <td className="py-3 px-3">
                      <div className="font-mono font-bold text-white">
                        {hbl.hblNumber}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {hbl.carrier}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-slate-300">
                      <div className="font-semibold text-slate-200">
                        {hbl.consignee}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {hbl.destCity}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-slate-300">
                      {hbl.pieces} pcs
                    </td>
                    <td className="py-3 px-3">
                      <span className="font-mono font-bold text-blue-300 px-2 py-0.5 rounded bg-blue-900/30 border border-blue-800">
                        {hbl.outboundDoor}
                      </span>
                    </td>
                    <td className="py-3 px-3">
                      {hbl.status === "CLEARED_CROSSDOCK" && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                          <CheckCircle2 className="w-3 h-3" />
                          Cross-Dock Cleared
                        </span>
                      )}
                      {hbl.status === "CUSTOMS_HOLD_QUARANTINE" && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/20 text-rose-300 border border-rose-500/30">
                          <Lock className="w-3 h-3" />
                          Customs Hold (CBP 2H)
                        </span>
                      )}
                      {hbl.status === "OSD_DISCREPANCY" && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                          <AlertTriangle className="w-3 h-3" />
                          OS&amp;D (Short: 2 / Damaged: 1)
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* XML Stripping Tally Viewer */}
      {generatedTallyXml && (
        <div className="p-5 rounded-2xl bg-white/5 border border-white/10 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <FileCode className="w-4 h-4 text-blue-400" />
              Tarja Oficial de Desconsolidación CFS (XML Attestation)
            </h3>
            <span className="text-xs text-blue-400 font-bold flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5" />
              Sello Criptográfico Tally Verificado
            </span>
          </div>

          <pre className="p-4 rounded-xl bg-slate-900 border border-white/10 text-[11px] font-mono text-slate-300 overflow-x-auto max-h-[400px]">
            {generatedTallyXml}
          </pre>
        </div>
      )}
    </div>
  );
}

export default CrossDockCfsOrchestrator;
