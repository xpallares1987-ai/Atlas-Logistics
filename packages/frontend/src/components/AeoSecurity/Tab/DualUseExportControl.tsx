/**
 * @file DualUseExportControl.tsx
 * @description Dual-Use Goods & Military Export Control Licensing Cockpit (ADR 0070).
 * Real-time EU 2021/821 Annex I & ECCN screening, UGEA (EU001-EU008) license determination, and Catch-All military end-use hold gates.
 * @module @atlas/frontend/components/AeoSecurity/Tab/DualUseExportControl
 * @see {@link docs/adr/0070-autonomous-dual-use-goods-export-control-engine.md}
 */

import React, { useState } from "react";
import {
  ShieldAlert,
  ShieldCheck,
  Lock,
  AlertTriangle,
  Globe2,
  Box,
  PlusCircle,
} from "lucide-react";
import { authFetch } from "../../../lib/api";
import {
  useEngineEvaluations,
  type EngineEvaluationRecord,
} from "../../../hooks/useEngineEvaluations";
import { EngineContextBar } from "../../shared/EngineContextBar";

interface ExportItemRow {
  sku: string;
  description: string;
  eccnCode: string;
  valueEur: number;
  quantity: number;
  hasCryptoExemption: boolean;
}

const DEFAULT_ITEMS: ExportItemRow[] = [
  {
    sku: "SEC-VPN-9000",
    description: "Enterprise VPN Cryptographic Router",
    eccnCode: "5A002",
    valueEur: 18500,
    quantity: 5,
    hasCryptoExemption: false,
  },
  {
    sku: "NAV-FIBER-GYRO",
    description: "Tactical Inertial Navigation Gyroscope",
    eccnCode: "7A003",
    valueEur: 42000,
    quantity: 1,
    hasCryptoExemption: false,
  },
  {
    sku: "COMM-LAPTOP-X1",
    description: "Corporate Laptop with TPM Chip (Consumer Mass Market)",
    eccnCode: "5A002",
    valueEur: 2400,
    quantity: 2,
    hasCryptoExemption: true,
  },
];

export const DualUseExportControl: React.FC = () => {
  const [items, setItems] = useState<ExportItemRow[]>(DEFAULT_ITEMS);
  const [destinationCountry, setDestinationCountry] = useState<string>("US");
  const [consigneeName, setConsigneeName] = useState<string>(
    "Pacific Aero Systems LLC",
  );
  const [isMilitaryEndUser, setIsMilitaryEndUser] = useState<boolean>(false);
  const [statedEndUse, setStatedEndUse] = useState<string>(
    "Civil commercial aviation maintenance",
  );
  const [licenseRef, setLicenseRef] = useState<string>("");

  // New Item Inputs
  const [newSku, setNewSku] = useState<string>("");
  const [newDesc, setNewDesc] = useState<string>("");
  const [newEccn, setNewEccn] = useState<string>("3A001");
  const [newValue, setNewValue] = useState<number>(5000);
  const [newCryptoExempt, setNewCryptoExempt] = useState<boolean>(false);
  const [isAuditing, setIsAuditing] = useState<boolean>(false);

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
  } = useEngineEvaluations({ engineDomain: "DUAL_USE_CONTROL" });

  const handleLoadSavedEvaluation = (record: EngineEvaluationRecord) => {
    const inp = record.inputPayload as Record<string, unknown>;
    const endUser = inp.endUser as Record<string, unknown> | undefined;
    if (endUser && typeof endUser.destinationCountryIso === "string") {
      setDestinationCountry(endUser.destinationCountryIso);
    }
    if (endUser && typeof endUser.consigneeName === "string") {
      setConsigneeName(endUser.consigneeName);
    }
    if (endUser && typeof endUser.statedEndUse === "string") {
      setStatedEndUse(endUser.statedEndUse);
    }
  };

  const handleRunBackendAudit = async () => {
    setIsAuditing(true);
    try {
      const response = await authFetch(
        "/api/customs/dual-use/audit-consignment",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            shipmentId: selectedShipmentId,
            consignmentId: `${selectedShipmentId || "CONS"}-${destinationCountry}`,
            items: items.map((item) => ({
              itemSku: item.sku,
              description: item.description,
              hsCode: "8542.31.00",
              eccnCode: item.eccnCode,
              hasCryptoMassMarketExemption: item.hasCryptoExemption,
              valueEur: item.valueEur,
              quantity: item.quantity,
            })),
            endUser: {
              consigneeName,
              destinationCountryIso: destinationCountry,
              isMilitaryOrDefenseEndUser: isMilitaryEndUser,
              statedEndUse,
              existingLicenseReference: licenseRef.trim() || undefined,
            },
          }),
        },
      );
      if (response.ok) {
        const data = await response.json();
        capturePersistenceMeta(data);
      }
    } finally {
      setIsAuditing(false);
    }
  };

  // UGEA Allied Jurisdictions (EU001)
  const isUgeaAllied = [
    "US",
    "CA",
    "JP",
    "AU",
    "NZ",
    "NO",
    "CH",
    "GB",
  ].includes(destinationCountry.toUpperCase());
  // Arms embargo jurisdictions
  const isEmbargoed = ["RU", "BY", "KP", "IR", "SY"].includes(
    destinationCountry.toUpperCase(),
  );

  // Evaluated status
  const isBlocked = isEmbargoed && (items.length > 0 || isMilitaryEndUser);
  const hasControlledItems = items.some(
    (i) => i.eccnCode && !(i.eccnCode === "5A002" && i.hasCryptoExemption),
  );
  const hasCatchAll =
    isMilitaryEndUser || statedEndUse.toLowerCase().includes("military");

  let overallGateStatus: "CLEARED" | "HELD_FOR_LICENSE" | "BLOCKED_SANCTION" =
    "CLEARED";
  if (isBlocked) {
    overallGateStatus = "BLOCKED_SANCTION";
  } else if (
    (hasControlledItems || hasCatchAll) &&
    !licenseRef.trim() &&
    !isUgeaAllied
  ) {
    overallGateStatus = "HELD_FOR_LICENSE";
  }

  const handleAddItem = () => {
    if (!newSku.trim()) return;
    setItems([
      ...items,
      {
        sku: newSku.toUpperCase(),
        description: newDesc || "Customs line item",
        eccnCode: newEccn,
        valueEur: newValue,
        quantity: 1,
        hasCryptoExemption: newCryptoExempt,
      },
    ]);
    setNewSku("");
    setNewDesc("");
  };

  const handleRemoveItem = (index: number) => {
    setItems(items.filter((_, i) => i !== index));
  };

  return (
    <div className="space-y-6">
      <EngineContextBar
        engineLabel="ADR 0070 Dual-Use Control"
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
            <div className="p-3 bg-purple-500/10 border border-purple-500/20 rounded-lg text-purple-400">
              <ShieldAlert className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-bold text-slate-100">
                  Control de Exportación de Tecnologías de Doble Uso & Material
                  de Defensa
                </h2>
                <span className="px-2 py-0.5 text-xs font-semibold bg-purple-500/10 text-purple-400 border border-purple-500/20 rounded">
                  ADR 0070
                </span>
                <span className="px-2 py-0.5 text-xs font-semibold bg-sky-500/10 text-sky-400 border border-sky-500/20 rounded">
                  Reg. (UE) 2021/821 / EAR CCL
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-1">
                Clasificación de códigos ECCN/Anexo I, cláusula Catch-All de uso
                militar, autorizaciones UGEA (EU001) y retención en aduana.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={() => void handleRunBackendAudit()}
              disabled={isAuditing || items.length === 0}
              className="px-3 py-1.5 bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white rounded-lg text-xs font-semibold transition-colors"
            >
              {isAuditing ? "Auditando..." : "Registrar Cribado Dual-Use"}
            </button>
            <div className="text-right">
              <div className="text-xs text-slate-400">Estado de Despacho</div>
              <div className="mt-1">
                {overallGateStatus === "BLOCKED_SANCTION" ? (
                  <span className="flex items-center gap-1.5 px-3 py-1 bg-rose-500/20 text-rose-300 border border-rose-500/30 rounded-lg text-xs font-bold">
                    <Lock className="w-3.5 h-3.5" /> BLOQUEO (EMBARGO DE ARMAS)
                  </span>
                ) : overallGateStatus === "HELD_FOR_LICENSE" ? (
                  <span className="flex items-center gap-1.5 px-3 py-1 bg-amber-500/20 text-amber-300 border border-amber-500/30 rounded-lg text-xs font-bold">
                    <AlertTriangle className="w-3.5 h-3.5" /> RETENCIÓN
                    (LICENCIA INDIVIDUAL REQUERIDA)
                  </span>
                ) : (
                  <span className="flex items-center gap-1.5 px-3 py-1 bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 rounded-lg text-xs font-bold">
                    <ShieldCheck className="w-3.5 h-3.5" /> AUTORIZADO PARA
                    EXPORTACIÓN
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* End-User & Destination Screening Bar */}
        <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 pt-4 border-t border-slate-800">
          <div>
            <label className="text-[11px] font-medium text-slate-400">
              País Destino (ISO)
            </label>
            <input
              type="text"
              value={destinationCountry}
              onChange={(e) =>
                setDestinationCountry(e.target.value.toUpperCase())
              }
              className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-slate-100 font-mono mt-1"
            />
          </div>
          <div>
            <label className="text-[11px] font-medium text-slate-400">
              Consignatario / Destinatario
            </label>
            <input
              type="text"
              value={consigneeName}
              onChange={(e) => setConsigneeName(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-slate-100 mt-1"
            />
          </div>
          <div>
            <label className="text-[11px] font-medium text-slate-400">
              Uso Final Declarado
            </label>
            <input
              type="text"
              value={statedEndUse}
              onChange={(e) => setStatedEndUse(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-xs text-slate-100 mt-1"
            />
          </div>
          <div>
            <label className="text-[11px] font-medium text-slate-400">
              Régimen Aplicable
            </label>
            <div className="text-xs font-mono text-slate-300 mt-2 flex items-center gap-1">
              <Globe2 className="w-3.5 h-3.5 text-sky-400" />
              {isEmbargoed
                ? "Embargo Total de Armas"
                : isUgeaAllied
                  ? "UGEA EU001 (Aliados)"
                  : "Licencia Individual Nacional"}
            </div>
          </div>
        </div>

        <div className="mt-3 flex items-center justify-between text-xs pt-3 border-t border-slate-800/60">
          <div className="flex items-center gap-2">
            <input
              type="checkbox"
              id="militaryCheck"
              checked={isMilitaryEndUser}
              onChange={(e) => setIsMilitaryEndUser(e.target.checked)}
              className="rounded bg-slate-950 border-slate-800 text-purple-600 focus:ring-0"
            />
            <label htmlFor="militaryCheck" className="text-slate-300">
              El destinatario final es una entidad militar, fuerzas armadas o
              complejo de defensa (Catch-All Art. 4)
            </label>
          </div>
          <div>
            <span className="text-slate-400 mr-2">N° Licencia Existente:</span>
            <input
              type="text"
              placeholder="e.g. JIMDDU-2026-8812"
              value={licenseRef}
              onChange={(e) => setLicenseRef(e.target.value)}
              className="bg-slate-950 border border-slate-800 rounded px-2 py-1 text-xs text-slate-200 font-mono"
            />
          </div>
        </div>
      </div>

      {/* Manifest Items Table */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-sm space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Box className="w-4 h-4 text-purple-400" />
            <h3 className="text-sm font-semibold text-slate-200">
              Partidas Arancelarias & Clasificación ECCN / Anexo I
            </h3>
          </div>
          <span className="text-xs text-slate-400">
            {items.length} partidas evaluadas
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse font-mono">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400 font-sans">
                <th className="p-2">SKU</th>
                <th className="p-2">Descripción Técnica</th>
                <th className="p-2">Código ECCN / Anexo I</th>
                <th className="p-2">Exención Nota 3 Cripto</th>
                <th className="p-2">Valor (€)</th>
                <th className="p-2">Vía de Licencia Requerida</th>
                <th className="p-2 text-right">Acción</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {items.map((item, idx) => {
                const isExempt =
                  item.eccnCode === "5A002" && item.hasCryptoExemption;
                const isControlled = Boolean(item.eccnCode) && !isExempt;

                return (
                  <tr
                    key={idx}
                    className="hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="p-2 font-bold text-purple-400">
                      {item.sku}
                    </td>
                    <td className="p-2 text-slate-200 font-sans">
                      {item.description}
                    </td>
                    <td className="p-2 font-bold text-sky-400">
                      {item.eccnCode ? item.eccnCode : "EAR99 (No controlada)"}
                    </td>
                    <td className="p-2">
                      {item.hasCryptoExemption ? (
                        <span className="px-1.5 py-0.5 rounded text-[10px] bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                          Exenta (Nota 3)
                        </span>
                      ) : (
                        <span className="text-slate-500 text-[10px]">No</span>
                      )}
                    </td>
                    <td className="p-2 text-slate-300">
                      €{item.valueEur.toLocaleString()}
                    </td>
                    <td className="p-2 font-sans">
                      {isBlocked ? (
                        <span className="text-rose-400 font-bold">
                          Prohibida (Embargo)
                        </span>
                      ) : !isControlled && !isMilitaryEndUser ? (
                        <span className="text-slate-400">
                          NLR (Sin Licencia)
                        </span>
                      ) : isUgeaAllied && !isMilitaryEndUser ? (
                        <span className="text-emerald-400 font-bold">
                          UGEA EU001 (Vía General)
                        </span>
                      ) : licenseRef ? (
                        <span className="text-sky-400 font-bold">
                          Amparada por Licencia
                        </span>
                      ) : (
                        <span className="text-amber-400 font-bold">
                          Licencia Individual (Retención)
                        </span>
                      )}
                    </td>
                    <td className="p-2 text-right">
                      <button
                        onClick={() => handleRemoveItem(idx)}
                        className="text-rose-400 hover:text-rose-300 text-xs transition-colors"
                      >
                        Quitar
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Add Item Form */}
        <div className="pt-4 border-t border-slate-800">
          <div className="text-xs font-semibold text-slate-300 mb-2">
            Agregar Partida al Examen de Doble Uso
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-6 gap-2">
            <div>
              <label className="text-[10px] text-slate-400">SKU / Ref</label>
              <input
                type="text"
                placeholder="MOD-ACCEL-01"
                value={newSku}
                onChange={(e) => setNewSku(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 text-xs text-slate-100 font-mono mt-0.5"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="text-[10px] text-slate-400">
                Descripción Técnica
              </label>
              <input
                type="text"
                placeholder="Acelerómetro triaxial para navegación"
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 text-xs text-slate-100 mt-0.5"
              />
            </div>
            <div>
              <label className="text-[10px] text-slate-400">
                Código ECCN / Anexo I
              </label>
              <select
                value={newEccn}
                onChange={(e) => setNewEccn(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 text-xs text-slate-100 mt-0.5"
              >
                <option value="5A002">5A002 (Criptografía)</option>
                <option value="7A003">7A003 (Sistemas Inerciales)</option>
                <option value="3A001">3A001 (Circuitos Integrados)</option>
                <option value="9A012">9A012 (Drones / UAV)</option>
                <option value="1C010">1C010 (Fibras de Carbono)</option>
                <option value="2B001">2B001 (Máquinas Herramienta)</option>
                <option value="">EAR99 (No Enumerada)</option>
              </select>
            </div>
            <div>
              <label className="text-[10px] text-slate-400">Valor (€)</label>
              <input
                type="number"
                value={newValue}
                onChange={(e) => setNewValue(Number(e.target.value))}
                className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 text-xs text-slate-100 font-mono mt-0.5"
              />
            </div>
            <div className="flex flex-col justify-end">
              <button
                onClick={handleAddItem}
                className="w-full py-1.5 bg-purple-600 hover:bg-purple-500 text-white rounded text-xs font-medium flex items-center justify-center gap-1 transition-colors"
              >
                <PlusCircle className="w-3.5 h-3.5" />
                Examinar
              </button>
            </div>
          </div>
          <div className="mt-2 flex items-center gap-2">
            <input
              type="checkbox"
              id="newCryptoExempt"
              checked={newCryptoExempt}
              onChange={(e) => setNewCryptoExempt(e.target.checked)}
              className="rounded bg-slate-950 border-slate-800 text-purple-600 focus:ring-0"
            />
            <label
              htmlFor="newCryptoExempt"
              className="text-[11px] text-slate-400"
            >
              Aplica Exención Nota 3 Criptografía (Consumo Masivo / Mass Market
              Hardware o Software comercial)
            </label>
          </div>
        </div>
      </div>
    </div>
  );
};

export default DualUseExportControl;
