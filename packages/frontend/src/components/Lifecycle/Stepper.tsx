/**
 * @file Stepper.tsx
 * @description Unified ADR 0082 operational lifecycle progress bar (`Quote -> Booking -> Shipment -> Customs`)
 * backed by live `GET /api/shipments/:id/lifecycle` and automatically refreshed via SSE invalidation.
 * @module @atlas/frontend/components/Lifecycle/Stepper
 * @see {@link docs/adr/0082-unified-operational-cohesion-event-backbone.md}
 */

import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  FileSpreadsheet,
  Package,
  ShieldCheck,
  Ship,
} from "lucide-react";
import { authFetch } from "../../lib/api";

// ============================================================================
// TYPES
// ============================================================================

export type LifecycleStageState =
  "COMPLETED" | "ACTIVE" | "PENDING" | "BLOCKED";

export interface LifecycleStageItem {
  key: "quote" | "booking" | "shipment" | "customs";
  state: LifecycleStageState;
  statusLabel: string;
  entityId: string | null;
  reference: string | null;
}

export interface ShipmentLifecycleResponse {
  shipmentId: string;
  trackingNumber: string | null;
  companyId: string;
  stages: LifecycleStageItem[];
  accruals?: Array<{
    id: string;
    amount: number;
    currency: string;
    description: string | null;
  }>;
  poLineItems?: Array<{ id: string; poId: string; skuCode: string }>;
}

export interface LifecycleStepperProps {
  shipmentId: string | null | undefined;
  compact?: boolean;
}

// ============================================================================
// COMPONENT
// ============================================================================

export function LifecycleStepper({
  shipmentId,
  compact = false,
}: LifecycleStepperProps) {
  const navigate = useNavigate();
  const { t } = useTranslation();

  const { data, isLoading } = useQuery<ShipmentLifecycleResponse | null>({
    queryKey: ["shipment-lifecycle", shipmentId],
    enabled: Boolean(shipmentId),
    staleTime: 15_000,
    queryFn: async () => {
      if (!shipmentId) return null;
      const res = await authFetch(`/api/shipments/${shipmentId}/lifecycle`);
      if (!res.ok) return null;
      return (await res.json()) as ShipmentLifecycleResponse;
    },
  });

  if (!shipmentId) return null;

  if (isLoading && !data) {
    return (
      <div
        className="rounded-xl border border-slate-800 bg-slate-900/70 px-4 py-3 text-xs text-slate-400"
        aria-busy="true"
      >
        {t("lifecycle.loading", {
          defaultValue: "Loading operational lifecycle chain...",
        })}
      </div>
    );
  }

  if (!data || !Array.isArray(data.stages)) return null;

  const stageRoute = (stage: LifecycleStageItem): string => {
    switch (stage.key) {
      case "quote":
        return "/pricing";
      case "booking":
        return "/bookings";
      case "shipment":
        return `/shipment-360?id=${data.shipmentId}`;
      case "customs":
        return `/customs?shipmentId=${data.shipmentId}`;
      default:
        return `/invoices?shipmentId=${data.shipmentId}`;
    }
  };

  const stageLabel = (key: LifecycleStageItem["key"]): string => {
    switch (key) {
      case "quote":
        return t("lifecycle.stages.quote", { defaultValue: "Quote" });
      case "booking":
        return t("lifecycle.stages.booking", { defaultValue: "Booking" });
      case "shipment":
        return t("lifecycle.stages.shipment", { defaultValue: "Shipment" });
      case "customs":
        return t("lifecycle.stages.customs", { defaultValue: "Customs" });
      default:
        return t("lifecycle.stages.invoicing", { defaultValue: "Invoicing" });
    }
  };

  const StageIcon = (key: LifecycleStageItem["key"]) => {
    switch (key) {
      case "quote":
        return FileSpreadsheet;
      case "booking":
        return Package;
      case "shipment":
        return Ship;
      case "customs":
        return ShieldCheck;
      default:
        return FileSpreadsheet;
    }
  };

  const badgeClasses = (state: LifecycleStageState): string => {
    switch (state) {
      case "COMPLETED":
        return "border-emerald-500/40 bg-emerald-500/10 text-emerald-300";
      case "ACTIVE":
        return "border-indigo-500/40 bg-indigo-500/10 text-indigo-200";
      case "BLOCKED":
        return "border-rose-500/40 bg-rose-500/15 text-rose-300";
      case "PENDING":
      default:
        return "border-slate-700 bg-slate-900/80 text-slate-400";
    }
  };

  const accrualTotal = (data.accruals || []).reduce(
    (sum, item) => sum + Number(item.amount || 0),
    0,
  );
  const accrualCurrency = data.accruals?.[0]?.currency || "USD";

  return (
    <nav
      aria-label={t("lifecycle.ariaLabel", {
        defaultValue: "Operational lifecycle progression",
      })}
      className={`rounded-xl border border-slate-800 bg-slate-900/85 ${
        compact ? "p-3" : "p-4"
      } space-y-2.5`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
          {t("lifecycle.title", {
            defaultValue: "End-to-End Lifecycle Chain",
          })}
        </span>
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          {data.poLineItems && data.poLineItems.length > 0 && (
            <button
              type="button"
              onClick={() => navigate("/purchase-orders")}
              className="px-2 py-0.5 rounded-md border border-sky-500/30 bg-sky-500/10 text-sky-300 hover:bg-sky-500/20 transition-colors"
            >
              {t("lifecycle.poLinked", {
                count: data.poLineItems.length,
                defaultValue: `${data.poLineItems.length} PO line(s) linked`,
              })}
            </button>
          )}
          {accrualTotal > 0 && (
            <span className="px-2 py-0.5 rounded-md border border-amber-500/30 bg-amber-500/10 text-amber-200 font-mono">
              {t("lifecycle.accrual", { defaultValue: "Accrual" })}:{" "}
              {accrualCurrency} {accrualTotal.toLocaleString()}
            </span>
          )}
        </div>
      </div>

      <ol className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
        {data.stages.map((stage, idx) => {
          const Icon = StageIcon(stage.key);
          const StatusIcon =
            stage.state === "COMPLETED"
              ? CheckCircle2
              : stage.state === "BLOCKED"
                ? AlertTriangle
                : Clock;

          return (
            <li key={stage.key} className="flex items-center gap-1.5 min-w-0">
              <button
                type="button"
                onClick={() => navigate(stageRoute(stage))}
                className={`flex-1 min-w-0 text-left rounded-lg border px-3 py-2 transition-colors hover:brightness-110 focus:outline-none focus:ring-2 focus:ring-indigo-400 ${badgeClasses(stage.state)}`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold truncate">
                    <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    {stageLabel(stage.key)}
                  </span>
                  <StatusIcon
                    className="w-3.5 h-3.5 shrink-0"
                    aria-hidden="true"
                  />
                </div>
                <div className="mt-1 flex items-center justify-between gap-1 text-[11px] opacity-90">
                  <span className="font-mono truncate">
                    {stage.reference || "—"}
                  </span>
                  <span className="uppercase text-[10px] font-semibold shrink-0">
                    {stage.statusLabel}
                  </span>
                </div>
              </button>
              {idx < data.stages.length - 1 && (
                <ArrowRight
                  className="hidden lg:block w-3.5 h-3.5 text-slate-600 shrink-0"
                  aria-hidden="true"
                />
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
