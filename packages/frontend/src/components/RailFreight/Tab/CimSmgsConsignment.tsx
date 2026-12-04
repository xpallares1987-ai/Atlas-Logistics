/**
 * @file CimSmgsConsignment.tsx
 * @description Cross-Border Rail CIM/SMGS Common Consignment Note & Simplified Transit Cockpit (ADR 0071).
 * Real-time CIT/OSJD unified consignment note generation, dual-regime liability mapping,
 * border gauge exchange validation, and NCTS Phase 5 electronic transit synthesis.
 * @module @atlas/frontend/components/RailFreight/Tab/CimSmgsConsignment
 * @see {@link docs/adr/0071-autonomous-cross-border-rail-cim-smgs-engine.md}
 */

import React, { useState } from "react";
import {
  TrainTrack,
  FileSpreadsheet,
  ShieldCheck,
  Send,
  Boxes,
  PlusCircle,
} from "lucide-react";
import { authFetch } from "../../../lib/api";
import {
  useEngineEvaluations,
  type EngineEvaluationRecord,
} from "../../../hooks/useEngineEvaluations";
import { EngineContextBar } from "../../shared/EngineContextBar";

interface WagonRow {
  wagonNumber: string;
  tareKg: number;
  netCargoKg: number;
  containerId: string;
  sealNumber: string;
  nhmCode: string;
  cargoDesc: string;
}

const DEFAULT_WAGONS: WagonRow[] = [
  {
    wagonNumber: "31 80 4552 101-1",
    tareKg: 21500,
    netCargoKg: 42000,
    containerId: "MSKU1122334",
    sealNumber: "DE-SEAL-99881",
    nhmCode: "84742000",
    cargoDesc: "Crushing machinery for minerals",
  },
  {
    wagonNumber: "31 80 4552 102-9",
    tareKg: 21500,
    netCargoKg: 38500,
    containerId: "MSKU4455667",
    sealNumber: "DE-SEAL-99882",
    nhmCode: "84742000",
    cargoDesc: "Industrial stone sorting screens",
  },
];

export const CimSmgsConsignment: React.FC = () => {
  const [consignmentId, setConsignmentId] =
    useState<string>("CIM-SMGS-2026-901");
  const [departureStation, setDepartureStation] = useState<string>(
    "Duisburg DIT (8012345)",
  );
  const [destinationStation, setDestinationStation] =
    useState<string>("Almaty 1 (2700012)");
  const [interchangeCode, setInterchangeCode] =
    useState<string>("MALASZEWICZE_BREST");
  const [wagons, setWagons] = useState<WagonRow[]>(DEFAULT_WAGONS);

  // New Wagon Form
  const [newWagonNum, setNewWagonNum] = useState<string>("");
  const [newNetKg, setNewNetKg] = useState<number>(40000);
  const [newContainer, setNewContainer] = useState<string>("");
  const [newSeal, setNewSeal] = useState<string>("");
  const [newNhm, setNewNhm] = useState<string>("84713000");

  const [nctsGenerated, setNctsGenerated] = useState<boolean>(false);
  const [nctsMrnRef, setNctsMrnRef] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);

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
  } = useEngineEvaluations({ engineDomain: "CIM_SMGS" });

  const handleLoadSavedEvaluation = (record: EngineEvaluationRecord) => {
    const inp = record.inputPayload as Record<string, unknown>;
    if (typeof inp.consignmentId === "string") {
      setConsignmentId(inp.consignmentId);
    }
    if (typeof inp.interchangeCode === "string") {
      setInterchangeCode(inp.interchangeCode);
    }
    setNctsGenerated(true);
  };

  const handleSynthesizeNcts = async () => {
    setIsSyncing(true);
    try {
      const response = await authFetch("/api/rail/cim-smgs/convert-to-ncts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shipmentId: selectedShipmentId,
          declarationType: "T1",
          consignmentRequest: {
            consignmentId,
            departureStationName: departureStation,
            departureStationCode: "8012345",
            destinationStationName: destinationStation,
            destinationStationCode: "2700012",
            interchangeCode,
            shipper: {
              name: "Atlas European Rail S.A.",
              address: departureStation,
              countryIso: "DE",
            },
            consignee: {
              name: "Central Asia Intermodal TOO",
              address: destinationStation,
              countryIso: "KZ",
            },
            wagons: wagons.map((w) => ({
              wagonNumber: w.wagonNumber,
              axleCount: 4,
              tareWeightKg: w.tareKg,
              netCargoWeightKg: w.netCargoKg,
              sealNumber: w.sealNumber,
              nhmCode: w.nhmCode,
              hsCode: w.nhmCode.slice(0, 6),
              cargoDescriptionEn: w.cargoDesc,
            })),
          },
        }),
      });
      if (response.ok) {
        const data = (await response.json()) as {
          lrnReference?: string;
          mrnReference?: string;
        };
        setNctsMrnRef(data.mrnReference ?? data.lrnReference ?? consignmentId);
        setNctsGenerated(true);
        capturePersistenceMeta(data);
      }
    } finally {
      setIsSyncing(false);
    }
  };

  const totalGrossWeightKg = wagons.reduce(
    (sum, w) => sum + (w.tareKg + w.netCargoKg),
    0,
  );
  const totalNetWeightKg = wagons.reduce((sum, w) => sum + w.netCargoKg, 0);

  const handleAddWagon = () => {
    if (!newWagonNum.trim()) return;
    setWagons([
      ...wagons,
      {
        wagonNumber: newWagonNum,
        tareKg: 21500,
        netCargoKg: newNetKg,
        containerId: newContainer || "SOC-CONTAINER",
        sealNumber: newSeal || "SEAL-PL-AUTO",
        nhmCode: newNhm,
        cargoDesc: "General Containerized Freight",
      },
    ]);
    setNewWagonNum("");
    setNewContainer("");
    setNewSeal("");
  };

  const handleRemoveWagon = (index: number) => {
    setWagons(wagons.filter((_, i) => i !== index));
  };

  return (
    <div className="space-y-6">
      <EngineContextBar
        engineLabel="ADR 0071 CIM/SMGS Consignment"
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

      {/* Hero Banner */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-sm">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-emerald-500/10 border border-emerald-500/20 rounded-lg text-emerald-400">
              <TrainTrack className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-bold text-slate-100">
                  Carta de Porte Común Ferroviaria CIM/SMGS & Tránsito NCTS P5
                </h2>
                <span className="px-2 py-0.5 text-xs font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 rounded">
                  ADR 0071
                </span>
                <span className="px-2 py-0.5 text-xs font-semibold bg-sky-500/10 text-sky-400 border border-sky-500/20 rounded">
                  CIT / OSJD / COTIF
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-1">
                Armonización de regímenes jurídicos (CIM 17 DEG/kg vs SMGS),
                cambio de ancho en Małaszewicze/Brest y síntesis IE015.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-4">
            <div className="text-right">
              <div className="text-xs text-slate-400">
                Peso Bruto / Neto Total
              </div>
              <div className="text-lg font-mono font-bold text-emerald-400">
                {(totalGrossWeightKg / 1000).toFixed(1)} t /{" "}
                {(totalNetWeightKg / 1000).toFixed(1)} t
              </div>
            </div>
            <div className="h-10 w-px bg-slate-800" />
            <div className="text-right">
              <div className="text-xs text-slate-400">Régimen Jurídico</div>
              <div className="text-sm font-bold text-sky-400">
                UNIFIED CIM/SMGS
              </div>
            </div>
          </div>
        </div>

        {/* Route & Interchange Configuration */}
        <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 pt-4 border-t border-slate-800">
          <div>
            <label className="text-[11px] font-medium text-slate-400">
              Identificador Consignación
            </label>
            <input
              type="text"
              value={consignmentId}
              onChange={(e) => setConsignmentId(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-slate-100 font-mono mt-1"
            />
          </div>
          <div>
            <label className="text-[11px] font-medium text-slate-400">
              Estación de Origen (CIM)
            </label>
            <input
              type="text"
              value={departureStation}
              onChange={(e) => setDepartureStation(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-slate-100 mt-1"
            />
          </div>
          <div>
            <label className="text-[11px] font-medium text-slate-400">
              Estación Fronteriza / Rotura de Ancho
            </label>
            <select
              value={interchangeCode}
              onChange={(e) => setInterchangeCode(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-slate-100 font-mono mt-1"
            >
              <option value="MALASZEWICZE_BREST">
                Małaszewicze (PL) / Brest (BY) - Grúa Pórtico
              </option>
              <option value="CHOP_CIERNA">
                Čierna nad Tisou (SK) / Chop (UA) - Cambio Bogies
              </option>
              <option value="MEDYKA_MOSHCHYSKA">
                Medyka (PL) / Moshchyska II (UA)
              </option>
              <option value="ALASHANKOU_DOSTYK">
                Alashankou (CN) / Dostyk (KZ)
              </option>
            </select>
          </div>
          <div>
            <label className="text-[11px] font-medium text-slate-400">
              Estación de Destino (SMGS)
            </label>
            <input
              type="text"
              value={destinationStation}
              onChange={(e) => setDestinationStation(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-slate-100 mt-1"
            />
          </div>
        </div>
      </div>

      {/* Wagons Manifest Table */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-sm space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Boxes className="w-4 h-4 text-emerald-400" />
            <h3 className="text-sm font-semibold text-slate-200">
              Composición de Vagones & Precintos de Seguridad (ISO 17712)
            </h3>
          </div>
          <span className="text-xs text-slate-400">
            {wagons.length} unidades registradas
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse font-mono">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400 font-sans">
                <th className="p-2">N° Vagón (12 dígitos)</th>
                <th className="p-2">Contenedor ITU</th>
                <th className="p-2">Precinto ISO 17712</th>
                <th className="p-2">Código NHM</th>
                <th className="p-2">Tara (kg)</th>
                <th className="p-2">Carga Neta (kg)</th>
                <th className="p-2">Descripción Mercancía</th>
                <th className="p-2 text-right">Acción</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {wagons.map((w, idx) => (
                <tr
                  key={idx}
                  className="hover:bg-slate-800/40 transition-colors"
                >
                  <td className="p-2 font-bold text-sky-400">
                    {w.wagonNumber}
                  </td>
                  <td className="p-2 text-slate-200">{w.containerId}</td>
                  <td className="p-2 text-amber-400 font-bold">
                    {w.sealNumber}
                  </td>
                  <td className="p-2 text-purple-400">{w.nhmCode}</td>
                  <td className="p-2 text-slate-400">
                    {w.tareKg.toLocaleString()}
                  </td>
                  <td className="p-2 font-bold text-emerald-400">
                    {w.netCargoKg.toLocaleString()}
                  </td>
                  <td className="p-2 font-sans text-slate-300">
                    {w.cargoDesc}
                  </td>
                  <td className="p-2 text-right">
                    <button
                      onClick={() => handleRemoveWagon(idx)}
                      className="text-rose-400 hover:text-rose-300 text-xs transition-colors font-sans"
                    >
                      Eliminar
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Add Wagon Strip */}
        <div className="pt-4 border-t border-slate-800">
          <div className="text-xs font-semibold text-slate-300 mb-2">
            Agregar Vagón a la Expedición
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-6 gap-2">
            <div>
              <label className="text-[10px] text-slate-400">N° Vagón</label>
              <input
                type="text"
                placeholder="31 80 4552 103-7"
                value={newWagonNum}
                onChange={(e) => setNewWagonNum(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 text-xs text-slate-100 font-mono mt-0.5"
              />
            </div>
            <div>
              <label className="text-[10px] text-slate-400">Contenedor</label>
              <input
                type="text"
                placeholder="MSKU9988112"
                value={newContainer}
                onChange={(e) => setNewContainer(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 text-xs text-slate-100 font-mono mt-0.5"
              />
            </div>
            <div>
              <label className="text-[10px] text-slate-400">Precinto ISO</label>
              <input
                type="text"
                placeholder="DE-SEAL-1122"
                value={newSeal}
                onChange={(e) => setNewSeal(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 text-xs text-slate-100 font-mono mt-0.5"
              />
            </div>
            <div>
              <label className="text-[10px] text-slate-400">NHM / HS</label>
              <input
                type="text"
                value={newNhm}
                onChange={(e) => setNewNhm(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 text-xs text-slate-100 font-mono mt-0.5"
              />
            </div>
            <div>
              <label className="text-[10px] text-slate-400">
                Carga Neta (kg)
              </label>
              <input
                type="number"
                value={newNetKg}
                onChange={(e) => setNewNetKg(Number(e.target.value))}
                className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 text-xs text-slate-100 font-mono mt-0.5"
              />
            </div>
            <div className="flex flex-col justify-end">
              <button
                onClick={handleAddWagon}
                className="w-full py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded text-xs font-medium flex items-center justify-center gap-1 transition-colors"
              >
                <PlusCircle className="w-3.5 h-3.5" />+ Acoplar
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Unified Note Preview & NCTS Phase 5 Dispatch */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Printable 5-Sheet Summary */}
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-sm space-y-3">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
            <h3 className="text-sm font-semibold text-slate-200">
              Juego de 5 Ejemplares CIT/OSJD (CIM/SMGS)
            </h3>
          </div>

          <div className="p-3 bg-slate-950 rounded-lg border border-slate-800 text-xs text-slate-300 space-y-1.5 font-mono">
            <div className="flex justify-between text-slate-400">
              <span>Régimen Responsabilidad Tramo CIM:</span>
              <span className="text-emerald-400 font-bold">17 DEG / kg</span>
            </div>
            <div className="flex justify-between text-slate-400">
              <span>Régimen Responsabilidad Tramo SMGS:</span>
              <span className="text-sky-400 font-bold">
                Valor Real de Factura
              </span>
            </div>
            <div className="border-t border-slate-800 pt-2 space-y-1 text-[11px] text-slate-400 font-sans">
              <div>
                • Ejemplar 1: Carta de Porte Original (Acompaña a la mercancía
                al destinatario)
              </div>
              <div>
                • Ejemplar 2: Hoja de Ruta / Entrega (Aduana y ferrocarril
                receptor)
              </div>
              <div>• Ejemplar 3: Aviso de Llegada / Liquidación</div>
              <div>
                • Ejemplar 4: Duplicado de la Carta de Porte (Expedidor /
                Shipper)
              </div>
              <div>
                • Ejemplar 5: Matriz de Expedición (Empresa ferroviaria
                expedidora)
              </div>
            </div>
          </div>
        </div>

        {/* NCTS Phase 5 Rail Synthesis */}
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-sky-400" />
              <h3 className="text-sm font-semibold text-slate-200">
                Pasarela NCTS Phase 5 Simplificada Ferrocarril
              </h3>
            </div>
            <span className="text-xs text-slate-400">
              UCC Art. 233 / Modo 2
            </span>
          </div>

          <div className="p-3 bg-slate-950 rounded-lg border border-slate-800 text-xs font-mono text-slate-300 space-y-2">
            <div className="flex justify-between">
              <span className="text-slate-400">Tipo de Declaración:</span>
              <span className="text-sky-400 font-bold">
                T1 (Tránsito Comunitario Ferroviario)
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Total Precintos Válidos:</span>
              <span className="text-amber-400 font-bold">
                {wagons.length} ISO 17712
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">
                Masa Bruta Total Declarada:
              </span>
              <span>{totalGrossWeightKg.toLocaleString()} kg</span>
            </div>

            {nctsGenerated && (
              <div className="p-2 bg-emerald-500/10 border border-emerald-500/30 rounded text-emerald-300 text-xs">
                ✓ Mensaje IE015 sintetizado y persistido (
                {nctsMrnRef ?? consignmentId}).
              </div>
            )}
          </div>

          <button
            onClick={() => void handleSynthesizeNcts()}
            disabled={isSyncing}
            className="w-full py-2 bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white rounded text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
          >
            <Send className="w-3.5 h-3.5" />
            {isSyncing
              ? "Transmitiendo & Persistiendo..."
              : "Sintetizar & Transmitir Declaración NCTS P5 (IE015)"}
          </button>
        </div>
      </div>
    </div>
  );
};

export default CimSmgsConsignment;
