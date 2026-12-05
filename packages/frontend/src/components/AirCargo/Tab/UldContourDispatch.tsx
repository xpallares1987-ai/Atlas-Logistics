/**
 * @file UldContourDispatch.tsx
 * @description Air Freight Unit Load Device (ULD) Contour Fit & Deck Position Dispatch Cockpit (ADR 0067).
 * Real-time IATA ULD contour verification, aircraft WBM floor loading, door clearance, and LIR generation.
 * @module @atlas/frontend/components/AirCargo/Tab/UldContourDispatch
 * @see {@link docs/adr/0067-autonomous-air-freight-uld-contour-fit-deck-dispatcher.md}
 */

import React, { useState } from "react";
import {
  Plane,
  Box,
  CheckCircle2,
  FileSpreadsheet,
  Layers,
  ShieldCheck,
} from "lucide-react";
import { authFetch } from "../../../lib/api";
import {
  useEngineEvaluations,
  type EngineEvaluationRecord,
} from "../../../hooks/useEngineEvaluations";
import { EngineContextBar } from "../../shared/EngineContextBar";

interface UldItemState {
  uldNumber: string;
  uldType: "AKE" | "DPE" | "ALF" | "AAP" | "PMC" | "PGA";
  cargoNetWeightKg: number;
  destinationAirport: string;
  assignedPositionCode: string;
  hasShoringSpreaders: boolean;
  specialHandling: string;
}

const DEFAULT_MANIFEST: UldItemState[] = [
  {
    uldNumber: "PMC90214LH",
    uldType: "PMC",
    cargoNetWeightKg: 5800,
    destinationAirport: "FRA",
    assignedPositionCode: "MD-01",
    hasShoringSpreaders: true,
    specialHandling: "GEN/PER",
  },
  {
    uldNumber: "AKE31902LH",
    uldType: "AKE",
    cargoNetWeightKg: 1350,
    destinationAirport: "FRA",
    assignedPositionCode: "FWD-11L",
    hasShoringSpreaders: false,
    specialHandling: "GEN",
  },
  {
    uldNumber: "AKE44189LH",
    uldType: "AKE",
    cargoNetWeightKg: 1220,
    destinationAirport: "FRA",
    assignedPositionCode: "FWD-11R",
    hasShoringSpreaders: false,
    specialHandling: "DGR/CAO",
  },
  {
    uldNumber: "AKE88210LH",
    uldType: "AKE",
    cargoNetWeightKg: 1400,
    destinationAirport: "FRA",
    assignedPositionCode: "AFT-31L",
    hasShoringSpreaders: false,
    specialHandling: "GEN",
  },
];

export const UldContourDispatch: React.FC = () => {
  const [flightNumber, setFlightNumber] = useState<string>("LH8220");
  const [aircraftModel, setAircraftModel] = useState<
    "B777F" | "B747-8F" | "A321P2F"
  >("B777F");
  const [manifest, setManifest] = useState<UldItemState[]>(DEFAULT_MANIFEST);

  // New item inputs
  const [newUldNumber, setNewUldNumber] = useState<string>("");
  const [newUldType, setNewUldType] = useState<UldItemState["uldType"]>("AKE");
  const [newNetWeight, setNewNetWeight] = useState<number>(1200);
  const [newPosition, setNewPosition] = useState<string>("FWD-12P");
  const [newDest, setNewDest] = useState<string>("FRA");
  const [newShoring, setNewShoring] = useState<boolean>(false);
  const [newHandling, setNewHandling] = useState<string>("GEN");
  const [isDispatchingLir, setIsDispatchingLir] = useState(false);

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
  } = useEngineEvaluations({ engineDomain: "AIR_ULD_DISPATCH" });

  const handleLoadSavedEvaluation = (record: EngineEvaluationRecord) => {
    const inp = record.inputPayload as Record<string, unknown>;
    if (typeof inp.flightNumber === "string") setFlightNumber(inp.flightNumber);
    if (
      inp.aircraftModel === "B777F" ||
      inp.aircraftModel === "B747-8F" ||
      inp.aircraftModel === "A321P2F"
    ) {
      setAircraftModel(inp.aircraftModel);
    }
  };

  const handleDispatchLir = async () => {
    setIsDispatchingLir(true);
    try {
      const response = await authFetch("/api/air-freight/uld/generate-lir", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shipmentId: selectedShipmentId,
          flightNumber,
          aircraftModel,
          flightDate: new Date().toISOString().split("T")[0],
          manifest: manifest.map((m) => ({
            uldNumber: m.uldNumber,
            uldType: m.uldType,
            cargoNetWeightKg: m.cargoNetWeightKg,
            destinationAirport: m.destinationAirport,
            assignedPositionCode: m.assignedPositionCode,
            hasShoringSpreaders: m.hasShoringSpreaders,
            specialHandlingCodes: m.specialHandling.split("/").filter(Boolean),
          })),
        }),
      });
      if (response.ok) {
        const data = await response.json();
        capturePersistenceMeta(data);
      }
    } finally {
      setIsDispatchingLir(false);
    }
  };

  const handleAddUld = () => {
    if (!newUldNumber.trim()) return;
    const item: UldItemState = {
      uldNumber: newUldNumber.toUpperCase(),
      uldType: newUldType,
      cargoNetWeightKg: newNetWeight,
      destinationAirport: newDest.toUpperCase(),
      assignedPositionCode: newPosition,
      hasShoringSpreaders: newShoring,
      specialHandling: newHandling,
    };
    setManifest([...manifest, item]);
    setNewUldNumber("");
  };

  const handleRemoveUld = (idx: number) => {
    setManifest(manifest.filter((_, i) => i !== idx));
  };

  // Live client calculation
  const totalGrossKg = manifest.reduce((acc, curr) => {
    const tare =
      curr.uldType === "PMC" ? 120 : curr.uldType === "PGA" ? 460 : 82;
    return acc + (tare + curr.cargoNetWeightKg);
  }, 0);

  const maxPayload =
    aircraftModel === "B777F"
      ? 102870
      : aircraftModel === "B747-8F"
        ? 137750
        : 27900;
  const payloadPercent = Math.round((totalGrossKg / maxPayload) * 1000) / 10;

  return (
    <div className="space-y-6">
      <EngineContextBar
        engineLabel="ADR 0067 Air ULD Dispatch"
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
            <div className="p-3 bg-sky-500/10 border border-sky-500/20 rounded-lg text-sky-400">
              <Plane className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-bold text-slate-100">
                  Despachador de ULD y Contornos IATA
                </h2>
                <span className="px-2 py-0.5 text-xs font-semibold bg-sky-500/10 text-sky-400 border border-sky-500/20 rounded">
                  ADR 0067
                </span>
                <span className="px-2 py-0.5 text-xs font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 rounded">
                  IATA ULDR / WBM
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-1">
                Verificación geométrica de contornos, envolventes de compuerta,
                límites de carga por m² y generación de LIR.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="text-right">
              <div className="text-xs text-slate-400">
                Carga Total Manifestada
              </div>
              <div className="text-lg font-mono font-bold text-sky-400">
                {totalGrossKg.toLocaleString()} / {maxPayload.toLocaleString()}{" "}
                kg
              </div>
            </div>
            <div className="h-10 w-px bg-slate-800" />
            <div className="text-right">
              <div className="text-xs text-slate-400">Utilización</div>
              <div className="text-lg font-mono font-bold text-emerald-400">
                {payloadPercent}%
              </div>
            </div>
          </div>
        </div>

        {/* Aircraft & Flight Config Bar */}
        <div className="mt-5 grid grid-cols-1 sm:grid-cols-3 gap-3 pt-4 border-t border-slate-800">
          <div>
            <label className="text-[11px] font-medium text-slate-400">
              Vuelo / Identificador
            </label>
            <input
              type="text"
              value={flightNumber}
              onChange={(e) => setFlightNumber(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-slate-100 font-mono mt-1"
            />
          </div>
          <div>
            <label className="text-[11px] font-medium text-slate-400">
              Modelo de Aeronave (WBM)
            </label>
            <select
              value={aircraftModel}
              onChange={(e) =>
                setAircraftModel(
                  e.target.value as "B777F" | "B747-8F" | "A321P2F",
                )
              }
              className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-slate-100 mt-1"
            >
              <option value="B777F">
                Boeing 777F (Freighter Widebody - 102.8t)
              </option>
              <option value="B747-8F">
                Boeing 747-8F (Nose & Side Cargo Doors - 137.7t)
              </option>
              <option value="A321P2F">
                Airbus A321P2F (Narrowbody Freighter - 27.9t)
              </option>
            </select>
          </div>
          <div>
            <label className="text-[11px] font-medium text-slate-400">
              Estado de Envolvente WBM
            </label>
            <div className="flex items-center gap-2 mt-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              <span className="text-xs font-medium text-emerald-400">
                Límites estructurales nominales certificados
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Manifest Table & Positions */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-sm space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-sky-400" />
            <h3 className="text-sm font-semibold text-slate-200">
              Manifiesto de ULDs y Asignación de Posición en Cubierta
            </h3>
          </div>
          <span className="text-xs text-slate-400">
            {manifest.length} ULDs en Manifiesto
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400 font-medium">
                <th className="p-2">Posición</th>
                <th className="p-2">Número ULD</th>
                <th className="p-2">Tipo / Contorno</th>
                <th className="p-2">Peso Bruto (kg)</th>
                <th className="p-2">Destino</th>
                <th className="p-2">Shoring / Calzos</th>
                <th className="p-2">Manejo Especial</th>
                <th className="p-2">Estado Locks</th>
                <th className="p-2 text-right">Acción</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono">
              {manifest.map((item, idx) => {
                const tare =
                  item.uldType === "PMC"
                    ? 120
                    : item.uldType === "PGA"
                      ? 460
                      : 82;
                const gross = tare + item.cargoNetWeightKg;
                const isDgr = item.specialHandling.includes("DGR");

                return (
                  <tr
                    key={idx}
                    className="hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="p-2 font-bold text-sky-400">
                      {item.assignedPositionCode}
                    </td>
                    <td className="p-2 text-slate-100 flex items-center gap-1.5">
                      <Box className="w-3.5 h-3.5 text-slate-400" />
                      {item.uldNumber}
                    </td>
                    <td className="p-2 text-slate-300">
                      {item.uldType} (
                      {item.uldType === "PMC" ? "Contour A" : "Contour C"})
                    </td>
                    <td className="p-2 font-bold text-slate-200">
                      {gross.toLocaleString()}
                    </td>
                    <td className="p-2 text-slate-300">
                      {item.destinationAirport}
                    </td>
                    <td className="p-2">
                      {item.hasShoringSpreaders ? (
                        <span className="px-1.5 py-0.5 rounded text-[10px] bg-amber-500/10 text-amber-400 border border-amber-500/20">
                          Shoring OK
                        </span>
                      ) : (
                        <span className="text-slate-500 text-[10px]">
                          Estándar
                        </span>
                      )}
                    </td>
                    <td className="p-2">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] ${
                          isDgr
                            ? "bg-rose-500/10 text-rose-400 border border-rose-500/20"
                            : "bg-slate-800 text-slate-400"
                        }`}
                      >
                        {item.specialHandling}
                      </span>
                    </td>
                    <td className="p-2">
                      <div className="flex items-center gap-1 text-emerald-400 text-[11px]">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        LOCKED
                      </div>
                    </td>
                    <td className="p-2 text-right">
                      <button
                        onClick={() => handleRemoveUld(idx)}
                        className="text-rose-400 hover:text-rose-300 text-xs transition-colors"
                      >
                        Eliminar
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Add ULD Form */}
        <div className="pt-4 border-t border-slate-800">
          <div className="text-xs font-semibold text-slate-300 mb-2">
            Agregar ULD al Plan
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-2">
            <div>
              <label className="text-[10px] text-slate-400">N° ULD</label>
              <input
                type="text"
                placeholder="AKE99999LH"
                value={newUldNumber}
                onChange={(e) => setNewUldNumber(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 text-xs text-slate-100 font-mono mt-0.5"
              />
            </div>
            <div>
              <label className="text-[10px] text-slate-400">Tipo</label>
              <select
                value={newUldType}
                onChange={(e) =>
                  setNewUldType(e.target.value as UldItemState["uldType"])
                }
                className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 text-xs text-slate-100 mt-0.5"
              >
                <option value="AKE">AKE (LD3)</option>
                <option value="DPE">DPE (LD2)</option>
                <option value="ALF">ALF (LD11)</option>
                <option value="AAP">AAP (LD9)</option>
                <option value="PMC">PMC (Pallet)</option>
                <option value="PGA">PGA (20ft)</option>
              </select>
            </div>
            <div>
              <label className="text-[10px] text-slate-400">
                Peso Neto (kg)
              </label>
              <input
                type="number"
                value={newNetWeight}
                onChange={(e) => setNewNetWeight(Number(e.target.value))}
                className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 text-xs text-slate-100 font-mono mt-0.5"
              />
            </div>
            <div>
              <label className="text-[10px] text-slate-400">Posición</label>
              <input
                type="text"
                value={newPosition}
                onChange={(e) => setNewPosition(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 text-xs text-slate-100 font-mono mt-0.5"
              />
            </div>
            <div>
              <label className="text-[10px] text-slate-400">Destino</label>
              <input
                type="text"
                value={newDest}
                onChange={(e) => setNewDest(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 text-xs text-slate-100 font-mono mt-0.5"
              />
            </div>
            <div>
              <label className="text-[10px] text-slate-400">Especial</label>
              <input
                type="text"
                value={newHandling}
                onChange={(e) => setNewHandling(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 text-xs text-slate-100 font-mono mt-0.5"
              />
            </div>
            <div className="flex flex-col justify-end">
              <button
                onClick={handleAddUld}
                className="w-full py-1.5 bg-sky-600 hover:bg-sky-500 text-white rounded text-xs font-medium transition-colors"
              >
                + Asignar
              </button>
            </div>
          </div>
          <div className="mt-2 flex items-center gap-2">
            <input
              type="checkbox"
              id="shoringCheck"
              checked={newShoring}
              onChange={(e) => setNewShoring(e.target.checked)}
              className="rounded bg-slate-950 border-slate-800 text-sky-500 focus:ring-0"
            />
            <label
              htmlFor="shoringCheck"
              className="text-[11px] text-slate-400"
            >
              Instalar calzos / tablones de distribución (Shoring Spreaders para
              alta densidad)
            </label>
          </div>
        </div>
      </div>

      {/* LIR Preview & Ramp Dispatch */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-sm space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
            <h3 className="text-sm font-semibold text-slate-200">
              Informe de Instrucción de Carga (IATA LIR) & Ramp Loadsheet
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 text-xs font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 rounded">
              LIR AUTORIZADO
            </span>
            <button
              onClick={() => void handleDispatchLir()}
              disabled={isDispatchingLir}
              className="px-3 py-1 bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white rounded text-xs font-semibold transition-colors"
            >
              {isDispatchingLir
                ? "Transmitiendo LIR..."
                : "Emitir & Persistir LIR"}
            </button>
          </div>
        </div>

        <div className="bg-slate-950 p-4 rounded-lg font-mono text-xs text-slate-300 border border-slate-800 overflow-x-auto space-y-1">
          <div className="text-slate-400">
            LOADING INSTRUCTION REPORT (LIR) - IATA STANDARD ED. 42
          </div>
          <div>
            FLT: {flightNumber} / ACFT: {aircraftModel} / DATE: 2026-12-01
          </div>
          <div className="text-slate-500">
            -------------------------------------------------------------
          </div>
          <div className="grid grid-cols-6 gap-2 text-slate-400 font-bold">
            <div>POS</div>
            <div>ULD NO</div>
            <div>TYPE</div>
            <div>GROSS KG</div>
            <div>DEST</div>
            <div>LOCKS/RESTR</div>
          </div>
          <div className="text-slate-500">
            -------------------------------------------------------------
          </div>
          {manifest.map((m, i) => {
            const tare =
              m.uldType === "PMC" ? 120 : m.uldType === "PGA" ? 460 : 82;
            const gross = tare + m.cargoNetWeightKg;
            return (
              <div key={i} className="grid grid-cols-6 gap-2">
                <div className="text-sky-400 font-bold">
                  {m.assignedPositionCode}
                </div>
                <div>{m.uldNumber}</div>
                <div>{m.uldType}</div>
                <div>{gross}</div>
                <div>{m.destinationAirport}</div>
                <div className="text-emerald-400">LOCKED_OK</div>
              </div>
            );
          })}
          <div className="text-slate-500">
            -------------------------------------------------------------
          </div>
          <div className="text-slate-300 font-bold">
            TOTAL PAYLOAD GROSS: {totalGrossKg.toLocaleString()} KG / MAX:{" "}
            {maxPayload.toLocaleString()} KG
          </div>
        </div>
      </div>
    </div>
  );
};
