"use client";

import { lazy, Suspense, useState, useMemo } from "react";
import {
  Box,
  AlertTriangle,
  Truck,
  ArrowRight,
  CheckCircle2,
  Trash2,
  Plus,
  Sparkles,
  FileText,
} from "lucide-react";

const Lcl3DVisualizer = lazy(() =>
  import("./Lcl3DVisualizer").then((m) => ({ default: m.Lcl3DVisualizer })),
);
import {
  type PackedItem,
  type ContainerSpec,
  type CargoType,
  type LclCargoItem,
  type MasterContainer,
  CONTAINER_SPECS,
  CARGO_TYPES,
  INITIAL_POOL,
  calculateContainerPacking,
} from "./utils/lcl-packing";

export type {
  PackedItem,
  ContainerSpec,
  CargoType,
  LclCargoItem,
  MasterContainer,
};
export { CONTAINER_SPECS, CARGO_TYPES, INITIAL_POOL };

export interface LclConsolidationEngineProps {
  cargoPool: LclCargoItem[];
  masterContainers: MasterContainer[];
  activeContainerId: string;
  selectedPoolIds: Set<string>;
  toggleSelection: (id: string) => void;
  assignSelected: () => void;
  removeAssigned: (cargoId: string) => void;
  createNewContainer: () => void;
  setActiveContainerId: (id: string) => void;
  autoOptimize?: (cargoIds: string[]) => void;
}

export function LclConsolidationEngine({
  cargoPool,
  masterContainers,
  activeContainerId,
  selectedPoolIds,
  toggleSelection,
  assignSelected,
  removeAssigned,
  createNewContainer,
  setActiveContainerId,
  autoOptimize,
}: LclConsolidationEngineProps) {
  const [viewMode, setViewMode] = useState<"3d" | "top" | "side">("3d");
  const [isOptimizing, setIsOptimizing] = useState(false);

  const activeContainer = masterContainers.find(
    (c) => c.id === activeContainerId,
  );
  const activeSpec = activeContainer
    ? CONTAINER_SPECS.find((s) => s.id === activeContainer.specId)!
    : CONTAINER_SPECS[0];

  // Derive assigned and unassigned items
  const allAssignedIds = new Set(
    masterContainers.flatMap((c) => c.assignedCargoIds),
  );
  const unassignedPool = cargoPool.filter((c) => !allAssignedIds.has(c.id));
  const activeAssignedItems = cargoPool.filter((c) =>
    activeContainer?.assignedCargoIds.includes(c.id),
  );

  // Handlers are passed in via props

  // Packing Logic for the active container
  const packingResult = useMemo(
    () => calculateContainerPacking(activeAssignedItems, activeSpec),
    [activeAssignedItems, activeSpec],
  );

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "1.5rem",
        width: "100%",
        color: "#f1f5f9",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <div>
          <h2 style={{ fontSize: "1.5rem", fontWeight: "bold" }}>
            LCL Consolidation Engine
          </h2>
          <p style={{ color: "var(--text-secondary, #94a3b8)" }}>
            Cross-dock staging & Master Container packing
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[320px_1fr] gap-6 items-start">
        {/* LEFT PANEL: Unassigned Pool */}
        <div
          className="card"
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "1rem",
            height: "600px",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <h3 style={{ fontSize: "1.1rem", fontWeight: "600" }}>
              Cross-Dock Pool
            </h3>
            <span
              style={{
                background: "var(--accent-soft)",
                color: "var(--accent, #818cf8)",
                padding: "0.2rem 0.6rem",
                borderRadius: "99px",
                fontSize: "0.8rem",
                fontWeight: "bold",
              }}
            >
              {unassignedPool.length} Items
            </span>
          </div>

          <div
            style={{
              overflowY: "auto",
              flex: 1,
              display: "flex",
              flexDirection: "column",
              gap: "0.5rem",
              paddingRight: "0.5rem",
            }}
          >
            {unassignedPool.map((item) => {
              const type = CARGO_TYPES[item.typeId];
              const isSelected = selectedPoolIds.has(item.id);
              return (
                <button
                  type="button"
                  key={item.id}
                  onClick={() => toggleSelection(item.id)}
                  style={{
                    width: "100%",
                    textAlign: "left",
                    padding: "0.75rem",
                    borderRadius: "8px",
                    border: `1px solid ${isSelected ? "var(--accent, #818cf8)" : "var(--border)"}`,
                    background: isSelected
                      ? "var(--accent-soft)"
                      : "var(--bg-tertiary)",
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    gap: "0.75rem",
                    transition: "all 0.2s",
                  }}
                >
                  <div
                    style={{
                      width: "12px",
                      height: "12px",
                      borderRadius: "50%",
                      background: type.color,
                    }}
                  />
                  <div
                    style={{
                      flex: 1,
                      display: "flex",
                      flexDirection: "column",
                    }}
                  >
                    <span style={{ fontWeight: "600", fontSize: "0.9rem" }}>
                      {item.clientName}
                    </span>
                    <span
                      style={{
                        fontSize: "0.75rem",
                        color: "var(--text-secondary, #94a3b8)",
                      }}
                    >
                      {type.name} • {type.weight}T
                    </span>
                  </div>
                  {isSelected && (
                    <CheckCircle2 size={16} className="text-accent" />
                  )}
                </button>
              );
            })}
            {unassignedPool.length === 0 && (
              <div
                style={{
                  textAlign: "center",
                  padding: "2rem",
                  color: "var(--text-secondary, #94a3b8)",
                  fontSize: "0.9rem",
                }}
              >
                No cargo left in pool.
              </div>
            )}
          </div>

          <div style={{ display: "flex", gap: "0.5rem", width: "100%" }}>
            <button
              className="btn btn-primary"
              disabled={
                selectedPoolIds.size === 0 || !activeContainerId || isOptimizing
              }
              onClick={assignSelected}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "0.5rem",
                flex: 1,
              }}
            >
              Mover ({selectedPoolIds.size}) <ArrowRight size={16} />
            </button>
            <button
              onClick={async () => {
                if (
                  !autoOptimize ||
                  unassignedPool.length === 0 ||
                  !activeContainer
                )
                  return;
                setIsOptimizing(true);
                try {
                  const res = await fetch("/api/operations/lcl/optimize", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      unassignedPool,
                      containerSpec: activeSpec,
                    }),
                  });
                  if (!res.ok) throw new Error("Optimization failed");
                  const data = await res.json();
                  if (
                    data.recommendedCargoIds &&
                    data.recommendedCargoIds.length > 0
                  ) {
                    autoOptimize(data.recommendedCargoIds);
                  }
                } catch (e) {
                  console.error(e);
                  // Fallback mock optimization
                  autoOptimize(
                    unassignedPool
                      .slice(0, Math.min(3, unassignedPool.length))
                      .map((c) => c.id),
                  );
                } finally {
                  setIsOptimizing(false);
                }
              }}
              disabled={
                !activeContainerId ||
                unassignedPool.length === 0 ||
                isOptimizing
              }
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "0.5rem",
                padding: "0.75rem",
                background: "linear-gradient(135deg, #6366f1, #a855f7)",
                color: "white",
                border: "none",
                borderRadius: "8px",
                fontWeight: "bold",
                cursor:
                  isOptimizing || unassignedPool.length === 0
                    ? "not-allowed"
                    : "pointer",
                opacity: isOptimizing || unassignedPool.length === 0 ? 0.5 : 1,
              }}
              title="Bin-Packing IA (Gemini)"
            >
              <Sparkles
                size={16}
                className={isOptimizing ? "animate-pulse" : ""}
              />
            </button>
          </div>
        </div>

        {/* RIGHT PANEL: Master Containers */}
        <div
          style={{ display: "flex", flexDirection: "column", gap: "1.5rem" }}
        >
          {/* Container Tabs */}
          <div
            style={{
              display: "flex",
              gap: "0.5rem",
              overflowX: "auto",
              paddingBottom: "0.5rem",
            }}
          >
            {masterContainers.map((c) => (
              <button
                key={c.id}
                onClick={() => setActiveContainerId(c.id)}
                style={{
                  padding: "0.75rem 1.25rem",
                  borderRadius: "8px",
                  background:
                    activeContainerId === c.id
                      ? "var(--accent, #818cf8)"
                      : "var(--bg-secondary)",
                  color:
                    activeContainerId === c.id ? "#fff" : "var(--text-primary, #f1f5f9)",
                  border: `1px solid ${activeContainerId === c.id ? "var(--accent, #818cf8)" : "var(--border)"}`,
                  fontWeight: "600",
                  display: "flex",
                  alignItems: "center",
                  gap: "0.5rem",
                  whiteSpace: "nowrap",
                  cursor: "pointer",
                }}
              >
                <Truck size={16} />
                {c.route} ({c.specId})
              </button>
            ))}
            <button
              onClick={createNewContainer}
              style={{
                padding: "0.75rem",
                borderRadius: "8px",
                background: "transparent",
                color: "var(--text-secondary, #94a3b8)",
                border: "1px dashed var(--border)",
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                gap: "0.5rem",
              }}
            >
              <Plus size={16} /> Nuevo Master
            </button>
          </div>

          {activeContainer && (
            <div className="card" style={{ marginBottom: 0 }}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "flex-start",
                  marginBottom: "1.5rem",
                }}
              >
                <div>
                  <h3
                    style={{
                      fontSize: "1.25rem",
                      fontWeight: "bold",
                      display: "flex",
                      alignItems: "center",
                      gap: "0.5rem",
                    }}
                  >
                    <Box className="text-accent" /> {activeContainer.route}
                  </h3>
                  <p
                    style={{
                      color: "var(--text-secondary, #94a3b8)",
                      fontSize: "0.9rem",
                      marginTop: "0.2rem",
                    }}
                  >
                    {activeSpec.name} ({activeSpec.volume}m³ /{" "}
                    {activeSpec.maxWeight}T max)
                  </p>
                </div>
                <div className="tabs" style={{ padding: "0.2rem" }}>
                  <button
                    className={`tab-btn ${viewMode === "3d" ? "active" : ""}`}
                    onClick={() => setViewMode("3d")}
                  >
                    3D
                  </button>
                  <button
                    className={`tab-btn ${viewMode === "top" ? "active" : ""}`}
                    onClick={() => setViewMode("top")}
                  >
                    Top
                  </button>
                </div>
              </div>

              {/* Action Buttons */}
              <div
                style={{ display: "flex", gap: "1rem", marginBottom: "1.5rem" }}
              >
                <button
                  className="btn btn-secondary"
                  disabled={activeAssignedItems.length === 0}
                  onClick={async () => {
                    const payload = {
                      specId: activeSpec.name,
                      route: activeContainer.route,
                      totalWeight: packingResult.totalWeight,
                      cargoItems: activeAssignedItems.map((item) => ({
                        id: item.id,
                        label: CARGO_TYPES[item.typeId]?.name || item.typeId,
                        clientId: item.clientId,
                        clientName: item.clientName,
                        typeId: CARGO_TYPES[item.typeId]?.name || item.typeId,
                        weight: CARGO_TYPES[item.typeId]?.weight || 500,
                      })),
                    };
                    const res = await fetch(
                      `/api/operations/lcl/manifest/${activeContainer.id}`,
                      {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify(payload),
                      },
                    );
                    if (res.ok) {
                      const blob = await res.blob();
                      const url = window.URL.createObjectURL(blob);
                      const a = document.createElement("a");
                      a.href = url;
                      a.download = `LCL_Manifest_${activeContainer.id}.pdf`;
                      document.body.appendChild(a);
                      a.click();
                      a.remove();
                    }
                  }}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "0.5rem",
                    padding: "0.5rem 1rem",
                    borderRadius: "8px",
                    background: "var(--bg-secondary)",
                    border: "1px solid var(--border)",
                    color: "var(--text-primary, #f1f5f9)",
                    cursor:
                      activeAssignedItems.length === 0
                        ? "not-allowed"
                        : "pointer",
                    opacity: activeAssignedItems.length === 0 ? 0.5 : 1,
                  }}
                >
                  <FileText size={16} /> Generate Manifest
                </button>
              </div>

              {/* 3D Visualizer */}
              <div
                style={{
                  width: "100%",
                  height: "350px",
                  background: "var(--bg-tertiary)",
                  borderRadius: "12px",
                  border: "1px solid var(--border)",
                  overflow: "hidden",
                  position: "relative",
                }}
              >
                {viewMode === "3d" ? (
                  <Suspense
                    fallback={
                      <div className="flex items-center justify-center h-full text-slate-400 text-sm">
                        Loading 3D LCL Visualizer...
                      </div>
                    }
                  >
                    <Lcl3DVisualizer
                      containerSpec={activeSpec}
                      packedItems={packingResult.items}
                    />
                  </Suspense>
                ) : (
                  <div className="flex items-center justify-center h-full text-slate-400 font-bold uppercase tracking-widest">
                    Top-Down View Not Implemented
                  </div>
                )}

                {packingResult.leftOut > 0 && (
                  <div
                    style={{
                      position: "absolute",
                      top: "10px",
                      right: "10px",
                      background: "rgba(239,68,68,0.9)",
                      color: "#fff",
                      padding: "0.5rem 1rem",
                      borderRadius: "8px",
                      fontSize: "0.8rem",
                      fontWeight: "bold",
                      display: "flex",
                      alignItems: "center",
                      gap: "0.5rem",
                    }}
                  >
                    <AlertTriangle size={16} />
                    {packingResult.leftOut} bultos no caben
                  </div>
                )}
              </div>

              {/* KPIs */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mt-6">
                <div
                  style={{
                    padding: "1rem",
                    background: "var(--bg-tertiary)",
                    borderRadius: "8px",
                    border: "1px solid var(--border)",
                  }}
                >
                  <span
                    style={{
                      fontSize: "0.8rem",
                      color: "var(--text-secondary, #94a3b8)",
                    }}
                  >
                    Uso Volumen
                  </span>
                  <div
                    style={{
                      fontSize: "1.5rem",
                      fontWeight: "bold",
                      color: "var(--accent, #818cf8)",
                      marginTop: "0.2rem",
                    }}
                  >
                    {packingResult.volUtilPercent.toFixed(1)}%
                  </div>
                </div>
                <div
                  style={{
                    padding: "1rem",
                    background: "var(--bg-tertiary)",
                    borderRadius: "8px",
                    border: "1px solid var(--border)",
                  }}
                >
                  <span
                    style={{
                      fontSize: "0.8rem",
                      color: "var(--text-secondary, #94a3b8)",
                    }}
                  >
                    Uso Peso
                  </span>
                  <div
                    style={{
                      fontSize: "1.5rem",
                      fontWeight: "bold",
                      color:
                        packingResult.weightUtilPercent > 95
                          ? "#ef4444"
                          : "#10b981",
                      marginTop: "0.2rem",
                    }}
                  >
                    {packingResult.weightUtilPercent.toFixed(1)}%
                  </div>
                </div>
                <div
                  style={{
                    padding: "1rem",
                    background: "var(--bg-tertiary)",
                    borderRadius: "8px",
                    border: "1px solid var(--border)",
                  }}
                >
                  <span
                    style={{
                      fontSize: "0.8rem",
                      color: "var(--text-secondary, #94a3b8)",
                    }}
                  >
                    Bultos Estibados
                  </span>
                  <div
                    style={{
                      fontSize: "1.5rem",
                      fontWeight: "bold",
                      marginTop: "0.2rem",
                    }}
                  >
                    {packingResult.itemsPacked}
                  </div>
                </div>
                <div
                  style={{
                    padding: "1rem",
                    background: "var(--bg-tertiary)",
                    borderRadius: "8px",
                    border: "1px solid var(--border)",
                  }}
                >
                  <span
                    style={{
                      fontSize: "0.8rem",
                      color: "var(--text-secondary, #94a3b8)",
                    }}
                  >
                    Balance COG
                  </span>
                  <div
                    style={{
                      fontSize: "1.1rem",
                      fontWeight: "bold",
                      color: packingResult.isCenterHeavy
                        ? "#f59e0b"
                        : "#10b981",
                      marginTop: "0.4rem",
                    }}
                  >
                    {packingResult.isCenterHeavy ? "Inestable" : "Estable"}
                  </div>
                </div>
              </div>

              {/* Assigned Items List */}
              {activeAssignedItems.length > 0 && (
                <div style={{ marginTop: "1.5rem" }}>
                  <h4
                    style={{
                      fontSize: "0.9rem",
                      fontWeight: "bold",
                      color: "var(--text-secondary, #94a3b8)",
                      marginBottom: "0.75rem",
                    }}
                  >
                    Carga Asignada ({activeAssignedItems.length})
                  </h4>
                  <div
                    style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}
                  >
                    {activeAssignedItems.map((item) => (
                      <div
                        key={item.id}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: "0.5rem",
                          padding: "0.4rem 0.75rem",
                          background: "var(--bg-tertiary)",
                          border: "1px solid var(--border)",
                          borderRadius: "99px",
                          fontSize: "0.8rem",
                        }}
                      >
                        <div
                          style={{
                            width: "8px",
                            height: "8px",
                            borderRadius: "50%",
                            background: CARGO_TYPES[item.typeId].color,
                          }}
                        />
                        {item.clientName}
                        <button
                          onClick={() => removeAssigned(item.id)}
                          style={{
                            color: "var(--text-secondary, #94a3b8)",
                            cursor: "pointer",
                            background: "none",
                            border: "none",
                            display: "flex",
                          }}
                        >
                          <Trash2 size={14} className="hover:text-danger" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
