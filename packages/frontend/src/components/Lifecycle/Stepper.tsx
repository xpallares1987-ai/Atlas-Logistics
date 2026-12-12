/**
 * @file Stepper.tsx
 * @description Unified ADR 0082 operational lifecycle progress bar
 * (`Quote -> Booking -> Shipment -> Customs -> Invoicing`) backed by live
 * `GET /api/shipments/:id/lifecycle`, role-gated Record POD action, profitability summary,
 * and Draft AR Invoice deep-link banner (ADR 0082 Waves 2 & 4).
 * @module @atlas/frontend/components/Lifecycle/Stepper
 * @see {@link docs/adr/0082-unified-operational-cohesion-event-backbone.md}
 */

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  ExternalLink,
  FileSpreadsheet,
  Lock,
  Package,
  Receipt,
  ShieldCheck,
  Ship,
  TrendingUp,
} from "lucide-react";
import { authFetch } from "../../lib/api";
import { useAuth } from "../../contexts/AuthContext";
import { RecordPodModal } from "./Modal/RecordPod";

// ============================================================================
// TYPES & RBAC HELPERS
// ============================================================================

export type LifecycleStageState =
  "COMPLETED" | "ACTIVE" | "PENDING" | "BLOCKED";

export interface LifecycleStageItem {
  key: "quote" | "booking" | "shipment" | "customs" | "invoicing";
  state: LifecycleStageState;
  statusLabel: string;
  entityId: string | null;
  reference: string | null;
}

export interface LifecycleInvoiceSummary {
  id: string;
  invoiceNumber: string;
  type: string;
  status: string;
  amount: number;
  amountCents?: number;
  taxAmountCents?: number;
  currency: string;
  dueDate?: string | null;
  paidDate?: string | null;
}

export interface LifecycleProfitabilitySummary {
  revenueTotal: number;
  costTotal: number;
  marginTotal: number;
  marginPercent?: number;
  currency: string;
}

export interface LifecycleFinancialClosure {
  currency: string;
  totalBilledCents: number;
  totalBilled: number;
  totalCostCents: number;
  totalCost: number;
  marginCents: number;
  margin: number;
  marginPercent: number;
  draftInvoiceId: string | null;
  draftInvoiceNumber: string | null;
  isFinanciallyClosed: boolean;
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
  invoices?: LifecycleInvoiceSummary[];
  profitability?: LifecycleProfitabilitySummary | null;
  financialClosure?: LifecycleFinancialClosure | null;
  canRecordPod?: boolean;
  blockingExceptionsCount?: number;
}

export interface LifecycleStepperProps {
  shipmentId: string | null | undefined;
  compact?: boolean;
  onPodRecorded?: () => void;
}

const POD_OPERATOR_ROLES = new Set([
  "ADMIN",
  "SYSTEM_ADMIN",
  "SUPER_ADMIN",
  "OPERATIONS",
  "OPERATOR",
  "ROLE_OCEAN_OPERATOR",
  "ROLE_AIR_DISPATCHER",
  "ROLE_DRAYAGE_CONTROLLER",
]);

const ACCOUNTING_ROLES = new Set([
  "ADMIN",
  "SYSTEM_ADMIN",
  "SUPER_ADMIN",
  "ACCOUNTING",
  "FINANCE",
  "CONTROLLING",
  "TREASURY",
  "ROLE_FINANCIAL_CONTROLLER",
]);

// ============================================================================
// COMPONENT
// ============================================================================

export function LifecycleStepper({
  shipmentId,
  compact = false,
  onPodRecorded,
}: LifecycleStepperProps) {
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { user } = useAuth();
  const [podModalOpen, setPodModalOpen] = useState(false);

  const normalizedRole = (user?.role || "").trim().toUpperCase();
  const canOperatePod = POD_OPERATOR_ROLES.has(normalizedRole);
  const canIssueInvoice = ACCOUNTING_ROLES.has(normalizedRole);

  const { data, isLoading, refetch } =
    useQuery<ShipmentLifecycleResponse | null>({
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
      case "invoicing":
        return stage.entityId
          ? `/invoices?invoiceId=${encodeURIComponent(stage.entityId)}`
          : `/invoices?shipmentId=${encodeURIComponent(data.shipmentId)}`;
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
      case "invoicing":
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
      case "invoicing":
        return Receipt;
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
  const accrualCurrency =
    data.financialClosure?.currency ||
    data.profitability?.currency ||
    data.accruals?.[0]?.currency ||
    "USD";

  const shipmentStage = data.stages.find((s) => s.key === "shipment");
  const isDelivered =
    shipmentStage?.statusLabel?.toUpperCase() === "DELIVERED" ||
    shipmentStage?.state === "COMPLETED";

  const draftInvoice =
    (data.invoices || []).find(
      (inv) =>
        inv.type === "AR" &&
        (inv.status || "").trim().toUpperCase() === "DRAFT",
    ) ||
    (data.financialClosure?.draftInvoiceId
      ? {
          id: data.financialClosure.draftInvoiceId,
          invoiceNumber:
            data.financialClosure.draftInvoiceNumber ||
            data.financialClosure.draftInvoiceId,
          type: "AR",
          status: "Draft",
          amount: data.financialClosure.totalBilled,
          currency: data.financialClosure.currency,
        }
      : null);

  const primaryArInvoice =
    draftInvoice ||
    (data.invoices || []).find((inv) => inv.type === "AR") ||
    null;

  const showPodButton = !compact && !isDelivered && canOperatePod;
  const gridColsClass =
    data.stages.length >= 5
      ? "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2"
      : "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2";

  const marginValue =
    data.financialClosure?.margin ?? data.profitability?.marginTotal;
  const billedValue =
    data.financialClosure?.totalBilled ?? data.profitability?.revenueTotal;

  return (
    <>
      <nav
        aria-label={t("lifecycle.ariaLabel", {
          defaultValue: "Operational lifecycle progression",
        })}
        data-testid="lifecycle-stepper"
        className={`rounded-xl border border-slate-800 bg-slate-900/85 ${
          compact ? "p-3" : "p-4"
        } space-y-3`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
              {t("lifecycle.title", {
                defaultValue: "End-to-End Lifecycle Chain",
              })}
            </span>
            {data.financialClosure?.isFinanciallyClosed && (
              <span className="text-[10px] px-2 py-0.5 rounded-md font-bold uppercase border border-emerald-500/40 bg-emerald-500/15 text-emerald-200">
                Financially Closed
              </span>
            )}
          </div>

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

            {typeof billedValue === "number" &&
              typeof marginValue === "number" &&
              (billedValue > 0 || accrualTotal > 0) && (
                <span
                  data-testid="lifecycle-profitability-badge"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-emerald-500/30 bg-emerald-500/10 text-emerald-200 font-mono"
                >
                  <TrendingUp className="w-3 h-3" aria-hidden="true" />
                  Billed: {accrualCurrency} {billedValue.toLocaleString()} •
                  Margin: {accrualCurrency} {marginValue.toLocaleString()}
                </span>
              )}

            {showPodButton && (
              <button
                type="button"
                data-testid="open-record-pod-btn"
                onClick={() => setPodModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-semibold bg-emerald-700 hover:bg-emerald-600 text-white shadow-sm transition-colors"
              >
                <ClipboardCheck className="w-3.5 h-3.5" aria-hidden="true" />
                Record POD
              </button>
            )}
          </div>
        </div>

        <ol className={gridColsClass}>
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
                  data-testid={`lifecycle-stage-${stage.key}`}
                  onClick={() => navigate(stageRoute(stage))}
                  className={`flex-1 min-w-0 text-left rounded-lg border px-3 py-2 transition-colors hover:brightness-110 focus:outline-none focus:ring-2 focus:ring-indigo-400 ${badgeClasses(stage.state)}`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold truncate">
                      <Icon
                        className="w-3.5 h-3.5 shrink-0"
                        aria-hidden="true"
                      />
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

        {/* Draft AR Invoice Handoff Banner (ADR 0082 Wave 4) */}
        {!compact && primaryArInvoice && (
          <div
            data-testid="shipment-ar-invoice-banner"
            className={`rounded-xl border px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs ${
              draftInvoice
                ? "border-indigo-500/40 bg-indigo-950/40 text-indigo-100"
                : "border-emerald-500/30 bg-emerald-950/30 text-emerald-100"
            }`}
          >
            <div className="flex items-center gap-2.5">
              <Receipt
                className={`w-4 h-4 shrink-0 ${
                  draftInvoice ? "text-indigo-300" : "text-emerald-300"
                }`}
                aria-hidden="true"
              />
              <div>
                <span className="font-bold">
                  {draftInvoice
                    ? "Draft AR Invoice Ready for Accounting Review:"
                    : "Linked AR Invoice:"}
                </span>{" "}
                <span className="font-mono font-semibold">
                  {primaryArInvoice.invoiceNumber}
                </span>{" "}
                <span className="text-slate-300">
                  ({primaryArInvoice.currency}{" "}
                  {Number(primaryArInvoice.amount || 0).toLocaleString()} •{" "}
                  {primaryArInvoice.status})
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {draftInvoice && !canIssueInvoice && (
                <span className="inline-flex items-center gap-1 text-[11px] text-amber-200">
                  <Lock className="w-3 h-3" aria-hidden="true" />
                  Accounting sign-off required to issue
                </span>
              )}
              <button
                type="button"
                data-testid="review-issue-invoice-link"
                onClick={() =>
                  navigate(
                    `/invoices?invoiceId=${encodeURIComponent(primaryArInvoice.id)}`,
                  )
                }
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                  draftInvoice
                    ? "bg-indigo-600 hover:bg-indigo-500 text-white"
                    : "bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700"
                }`}
              >
                {draftInvoice ? "Review & Issue Invoice" : "Open Invoice"}
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}
      </nav>

      <RecordPodModal
        isOpen={podModalOpen}
        shipmentId={data.shipmentId}
        trackingNumber={data.trackingNumber}
        blockingExceptionsCount={data.blockingExceptionsCount ?? 0}
        onClose={() => setPodModalOpen(false)}
        onDelivered={() => {
          void refetch();
          onPodRecorded?.();
        }}
      />
    </>
  );
}
