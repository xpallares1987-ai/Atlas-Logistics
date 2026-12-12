/**
 * @file CarrierTelemetry.tsx
 * @description ADR 0084 Unified Carrier Telemetry, Autonomous ETA-Slip & Demurrage Free-Time
 * Clock Panel for Shipment 360° (`GET /api/shipments/:id/carrier-telemetry`).
 * Displays live DCSA 3.0, EDI 315/214, and AIS carrier events, ETA-slip warning state,
 * and active container D&D free-time clocks with Zero-Leak compliance.
 * @module @atlas/frontend/components/Lifecycle/Panel/CarrierTelemetry
 * @see {@link docs/adr/0084-carrier-tracking-edi-dcsa-webhooks-and-eta-slip-cohesion.md}
 */

import {
  AlertTriangle,
  Anchor,
  CheckCircle2,
  Clock,
  Container,
  Radio,
} from "lucide-react";
import { useApiQuery } from "../../../hooks/useApiQuery";

// ============================================================================
// TYPES
// ============================================================================

export interface CarrierTelemetryEventItem {
  id: string;
  source: "DCSA" | "EDI" | "AIS";
  eventCode: string;
  summary: string;
  location: string | null;
  containerNumber: string | null;
  vesselName: string | null;
  eventTimestamp: string;
  isDisruption: boolean;
}

export interface CarrierContainerClockItem {
  containerNumber: string;
  demurrageStarted: boolean;
  demurrageCompleted: boolean;
  demurrageDwellDays: number;
  demurrageFreeDays: number;
  demurrageBillableDays: number;
  detentionStarted: boolean;
  detentionCompleted: boolean;
  detentionDwellDays: number;
  detentionFreeDays: number;
  detentionBillableDays: number;
  estimatedDemurrageFee?: number;
  estimatedDetentionFee?: number;
  currency?: string;
}

export interface ShipmentCarrierTelemetryResponse {
  shipmentId: string;
  trackingNumber: string | null;
  status: string;
  origin: string | null;
  destination: string | null;
  vesselName: string | null;
  voyageNumber: string | null;
  currentCoordinates: { lat: number; lng: number } | null;
  scheduledArrivalIso: string | null;
  latestEtaIso: string | null;
  latestEtaSlipHours: number;
  hasActiveEtaSlip: boolean;
  events: CarrierTelemetryEventItem[];
  containerClocks: CarrierContainerClockItem[];
  alerts: Array<{
    id: string;
    category: string;
    severity: string;
    status: string;
    message: string;
    isBlocking?: boolean;
    recordedAt: string;
  }>;
}

export interface CarrierTelemetryPanelProps {
  shipmentId: string | null;
}

function sourceBadgeClasses(source: "DCSA" | "EDI" | "AIS"): string {
  if (source === "DCSA") {
    return "bg-indigo-900 text-indigo-100 border-indigo-500/50";
  }
  if (source === "EDI") {
    return "bg-cyan-900 text-cyan-100 border-cyan-500/50";
  }
  return "bg-emerald-900 text-emerald-100 border-emerald-500/50";
}

// ============================================================================
// COMPONENT
// ============================================================================

export function CarrierTelemetryPanel({
  shipmentId,
}: CarrierTelemetryPanelProps) {
  const { data: telemetry, isLoading } =
    useApiQuery<ShipmentCarrierTelemetryResponse>(
      ["shipment-carrier-telemetry", shipmentId || "none"],
      `/shipments/${encodeURIComponent(shipmentId || "")}/carrier-telemetry`,
      { enabled: Boolean(shipmentId), retry: false },
    );

  if (!shipmentId || isLoading || !telemetry) {
    return null;
  }

  const hasSlip = telemetry.hasActiveEtaSlip;
  const criticalSlip = telemetry.latestEtaSlipHours >= 48;

  return (
    <section
      data-testid="shipment-carrier-telemetry-panel"
      aria-label="Carrier Telemetry, ETA Slip, and Demurrage Clocks"
      className="rounded-2xl border border-slate-700/80 bg-slate-900/95 p-5 shadow-lg space-y-4"
    >
      {/* Header + ETA-Slip Status Badge */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-xl bg-cyan-950 border border-cyan-500/40 text-cyan-200">
            <Radio className="w-4 h-4" aria-hidden="true" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-white">
              Carrier Telemetry &amp; Autonomous ETA-Slip Feed
            </h3>
            <p className="text-xs text-slate-300">
              Unified DCSA 3.0, EDI 315/214, and AIS vessel milestones with live
              Demurrage &amp; Detention free-time clocks
            </p>
          </div>
        </div>

        <span
          data-testid="carrier-eta-slip-badge"
          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold ${
            hasSlip
              ? criticalSlip
                ? "bg-rose-700 text-white"
                : "bg-amber-800 text-white"
              : "bg-emerald-700 text-white"
          }`}
        >
          {hasSlip ? (
            <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
          ) : (
            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
          )}
          {hasSlip
            ? `ETA Slip (+${telemetry.latestEtaSlipHours}h)`
            : "On Schedule"}
        </span>
      </div>

      {/* Container Demurrage & Detention Free-Time Clocks */}
      {telemetry.containerClocks.length > 0 && (
        <div className="space-y-2">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
            Active Container Demurrage &amp; Detention Clocks
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {telemetry.containerClocks.map((clock) => (
              <div
                key={clock.containerNumber}
                data-testid="carrier-container-clock"
                className="rounded-xl border border-slate-700/80 bg-slate-950/90 p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="flex items-center gap-2">
                  <Container
                    className="w-4 h-4 text-cyan-300 shrink-0"
                    aria-hidden="true"
                  />
                  <div>
                    <p className="font-mono font-bold text-white">
                      {clock.containerNumber}
                    </p>
                    <p className="text-[11px] text-slate-300">
                      Demurrage:{" "}
                      {clock.demurrageStarted
                        ? `${clock.demurrageDwellDays}d dwell / ${clock.demurrageFreeDays}d free`
                        : "Clock not started"}
                    </p>
                  </div>
                </div>

                <div className="text-right">
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-semibold ${
                      clock.demurrageBillableDays > 0
                        ? "bg-rose-900 text-rose-100 border border-rose-500/50"
                        : clock.demurrageStarted
                          ? "bg-amber-900 text-amber-100 border border-amber-500/50"
                          : "bg-slate-800 text-slate-200 border border-slate-600"
                    }`}
                  >
                    <Clock className="w-3 h-3" aria-hidden="true" />
                    {clock.demurrageBillableDays > 0
                      ? `${clock.demurrageBillableDays}d billable`
                      : clock.demurrageStarted
                        ? "Clock Active"
                        : "Idle"}
                  </span>
                  {typeof clock.estimatedDemurrageFee === "number" &&
                    clock.estimatedDemurrageFee > 0 && (
                      <p className="mt-1 font-mono text-[11px] text-rose-300">
                        Est. {clock.currency || "USD"}{" "}
                        {clock.estimatedDemurrageFee.toFixed(2)}
                      </p>
                    )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Chronological DCSA / EDI / AIS Event Stream */}
      <div className="space-y-2">
        <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-300">
          <span>Carrier Milestone Stream ({telemetry.events.length})</span>
          {telemetry.latestEtaIso && (
            <span className="font-mono text-slate-200">
              Latest ETA:{" "}
              {new Date(telemetry.latestEtaIso).toLocaleDateString()}
            </span>
          )}
        </div>

        {telemetry.events.length === 0 ? (
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-3 text-xs text-slate-300 flex items-center gap-2">
            <Anchor className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
            No external DCSA, EDI 315/214, or AIS carrier milestones ingested
            yet for this shipment.
          </div>
        ) : (
          <ul
            data-testid="carrier-telemetry-events"
            className="divide-y divide-slate-800 rounded-xl border border-slate-700/80 bg-slate-950/80 overflow-hidden"
          >
            {telemetry.events.slice(0, 8).map((ev) => (
              <li
                key={`${ev.source}-${ev.id}`}
                className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`px-2 py-0.5 rounded border text-[10px] font-bold font-mono ${sourceBadgeClasses(ev.source)}`}
                  >
                    {ev.source}
                  </span>
                  <span className="font-mono font-semibold text-white">
                    {ev.eventCode}
                  </span>
                  <span className="text-slate-200">{ev.summary}</span>
                  {ev.containerNumber && (
                    <span className="font-mono text-[11px] text-cyan-200">
                      [{ev.containerNumber}]
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 text-[11px] text-slate-300 font-mono">
                  {ev.location && <span>{ev.location}</span>}
                  <span>
                    {new Date(ev.eventTimestamp).toLocaleString("en-US", {
                      month: "short",
                      day: "2-digit",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
