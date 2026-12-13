/**
 * @file ShipmentDossier.tsx
 * @description ADR 0089 Zero-Trust Customer Portal Shipment Dossier Panel
 * displaying verified e-POD SHA-256 delivery proof, Customs/EU CBAM clearance
 * badges, and customer-safe non-DRAFT AR invoices.
 * @module @atlas/frontend/features/portal/Panel/ShipmentDossier
 * @see {@link docs/adr/0089-zero-trust-customer-portal-delivery-proof-and-ar-visibility.md}
 */

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileCheck2,
  Leaf,
  Loader2,
  Receipt,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { resolveApiUrl } from "../../../hooks/useApiQuery";

// ==== 1. TYPES ====

interface SanitizedCustomerInvoice {
  id: string;
  invoiceNumber: string;
  status: "ISSUED" | "PARTIAL" | "PAID" | "OVERDUE";
  amountCents: number;
  currency: string;
  dueDateIso: string | null;
}

interface CustomerShipmentDossier {
  shipmentId: string;
  trackingNumber: string | null;
  shipmentStatus: string;
  deliveryProof: {
    status: "VERIFIED_DELIVERED" | "DELIVERED_WITH_RESERVATIONS" | "PENDING";
    consignmentNumber: string | null;
    deliveredAt: string | null;
    signatoryName: string | null;
    deliveryProofSha256: string | null;
    hasOsdReservation: boolean;
    consigneeRemarks: string | null;
  };
  customsCompliance: {
    overallStatus: "CLEARED" | "IN_PROGRESS" | "NOT_REQUIRED";
    mrns: string[];
    clearedCount: number;
    totalActiveCount: number;
    cbamApplicable: boolean;
    cbamVerified: boolean;
  };
  billing: {
    billingStanding: "CLEAR" | "ACTION_REQUIRED";
    totalBilledCents: number;
    totalOutstandingCents: number;
    currency: string;
    invoices: SanitizedCustomerInvoice[];
  };
}

export interface ShipmentDossierProps {
  shipmentId: string;
}

// ==== 2. HELPERS ====

function formatCurrency(cents: number, currency: string = "EUR"): string {
  return new Intl.NumberFormat("en-IE", {
    style: "currency",
    currency: currency || "EUR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format((Number.isFinite(cents) ? cents : 0) / 100);
}

async function fetchCustomerDossier(
  shipmentId: string,
): Promise<CustomerShipmentDossier> {
  const res = await fetch(
    resolveApiUrl(
      `/portal/customer/shipments/${encodeURIComponent(shipmentId)}/dossier`,
    ),
    { credentials: "include" },
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || `HTTP ${res.status}`);
  }
  return (await res.json()) as CustomerShipmentDossier;
}

// ==== 3. COMPONENT ====

export function ShipmentDossier({ shipmentId }: ShipmentDossierProps) {
  const [expanded, setExpanded] = useState(false);

  const { data, isLoading, error } = useQuery({
    queryKey: ["portal-shipment-dossier", shipmentId],
    queryFn: () => fetchCustomerDossier(shipmentId),
    enabled: expanded && Boolean(shipmentId),
  });

  return (
    <div
      className="mt-4 border-t border-slate-100 pt-3"
      data-testid={`portal-dossier-${shipmentId}`}
    >
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="w-full flex items-center justify-between text-xs font-semibold text-indigo-700 hover:text-indigo-900 bg-indigo-50/60 hover:bg-indigo-50 px-3 py-2 rounded-lg transition-colors cursor-pointer"
      >
        <span className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-indigo-600" />
          Delivery Proof (e-POD), Customs/CBAM Compliance &amp; AR Invoices
        </span>
        {expanded ? (
          <ChevronUp className="w-4 h-4" />
        ) : (
          <ChevronDown className="w-4 h-4" />
        )}
      </button>

      {expanded && (
        <div className="mt-3 space-y-3">
          {isLoading ? (
            <div className="flex items-center gap-2 text-xs text-slate-500 py-3">
              <Loader2 className="w-4 h-4 animate-spin" />
              Loading verified shipment dossier...
            </div>
          ) : error ? (
            <div className="rounded-lg bg-rose-50 border border-rose-200 p-3 text-xs text-rose-700">
              Unable to load dossier:{" "}
              {error instanceof Error ? error.message : "Unknown error"}
            </div>
          ) : data ? (
            <>
              {/* 3-Column Compliance & Proof Cards */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {/* 1. e-POD Proof */}
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500 flex items-center gap-1">
                      <FileCheck2 className="w-3.5 h-3.5 text-emerald-600" />
                      e-POD Proof
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        data.deliveryProof.status === "VERIFIED_DELIVERED"
                          ? "bg-emerald-100 text-emerald-800"
                          : data.deliveryProof.status ===
                              "DELIVERED_WITH_RESERVATIONS"
                            ? "bg-amber-100 text-amber-800"
                            : "bg-slate-200 text-slate-700"
                      }`}
                    >
                      {data.deliveryProof.status.replace(/_/g, " ")}
                    </span>
                  </div>
                  {data.deliveryProof.consignmentNumber ? (
                    <div className="text-xs text-slate-700 space-y-0.5">
                      <div className="font-mono text-[11px]">
                        e-CMR: {data.deliveryProof.consignmentNumber}
                      </div>
                      {data.deliveryProof.signatoryName && (
                        <div>Signed by: {data.deliveryProof.signatoryName}</div>
                      )}
                      {data.deliveryProof.deliveryProofSha256 && (
                        <div className="font-mono text-[10px] text-slate-500 truncate">
                          SHA-256:{" "}
                          {data.deliveryProof.deliveryProofSha256.slice(0, 18)}…
                        </div>
                      )}
                      {data.deliveryProof.consigneeRemarks && (
                        <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1 mt-1">
                          Box 24: {data.deliveryProof.consigneeRemarks}
                        </div>
                      )}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500">
                      Awaiting final road e-POD confirmation.
                    </p>
                  )}
                </div>

                {/* 2. Customs & EU CBAM */}
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500 flex items-center gap-1">
                      <Leaf className="w-3.5 h-3.5 text-teal-600" />
                      Customs &amp; CBAM
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        data.customsCompliance.overallStatus === "CLEARED"
                          ? "bg-emerald-100 text-emerald-800"
                          : data.customsCompliance.overallStatus ===
                              "IN_PROGRESS"
                            ? "bg-amber-100 text-amber-800"
                            : "bg-slate-200 text-slate-700"
                      }`}
                    >
                      {data.customsCompliance.overallStatus.replace(/_/g, " ")}
                    </span>
                  </div>
                  <div className="text-xs text-slate-700 space-y-0.5">
                    <div>
                      Declarations cleared:{" "}
                      <strong>
                        {data.customsCompliance.clearedCount}/
                        {data.customsCompliance.totalActiveCount}
                      </strong>
                    </div>
                    {data.customsCompliance.mrns.length > 0 && (
                      <div className="font-mono text-[10px] text-slate-500 truncate">
                        MRN: {data.customsCompliance.mrns.join(", ")}
                      </div>
                    )}
                    <div className="flex items-center gap-1 text-[11px]">
                      {data.customsCompliance.cbamApplicable ? (
                        data.customsCompliance.cbamVerified ? (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                            <span className="text-emerald-800 font-medium">
                              EU CBAM Annex I Verified
                            </span>
                          </>
                        ) : (
                          <>
                            <ShieldAlert className="w-3.5 h-3.5 text-amber-600" />
                            <span className="text-amber-800 font-medium">
                              EU CBAM Verification Pending
                            </span>
                          </>
                        )
                      ) : (
                        <span className="text-slate-500">
                          Outside EU CBAM Annex I scope
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* 3. Customer AR Billing */}
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500 flex items-center gap-1">
                      <Receipt className="w-3.5 h-3.5 text-indigo-600" />
                      AR Billing
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        data.billing.billingStanding === "CLEAR"
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-rose-100 text-rose-800"
                      }`}
                    >
                      {data.billing.billingStanding.replace(/_/g, " ")}
                    </span>
                  </div>
                  <div className="text-xs text-slate-700 space-y-0.5">
                    <div>
                      Billed:{" "}
                      <strong className="font-mono">
                        {formatCurrency(
                          data.billing.totalBilledCents,
                          data.billing.currency,
                        )}
                      </strong>
                    </div>
                    <div>
                      Outstanding:{" "}
                      <strong className="font-mono">
                        {formatCurrency(
                          data.billing.totalOutstandingCents,
                          data.billing.currency,
                        )}
                      </strong>
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {data.billing.invoices.length} issued invoice(s)
                    </div>
                  </div>
                </div>
              </div>

              {/* Issued AR Invoices List */}
              {data.billing.invoices.length > 0 && (
                <div className="rounded-xl border border-slate-200 overflow-hidden">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-500 text-[10px] uppercase">
                      <tr>
                        <th className="px-3 py-2">Invoice #</th>
                        <th className="px-3 py-2">Status</th>
                        <th className="px-3 py-2">Due Date</th>
                        <th className="px-3 py-2 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white">
                      {data.billing.invoices.map((inv) => (
                        <tr key={inv.id}>
                          <td className="px-3 py-2 font-mono font-semibold text-slate-800">
                            {inv.invoiceNumber}
                          </td>
                          <td className="px-3 py-2">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                inv.status === "PAID"
                                  ? "bg-emerald-100 text-emerald-800"
                                  : inv.status === "OVERDUE"
                                    ? "bg-rose-100 text-rose-800"
                                    : "bg-indigo-100 text-indigo-800"
                              }`}
                            >
                              {inv.status}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-slate-600 font-mono text-[11px]">
                            {inv.dueDateIso
                              ? new Date(inv.dueDateIso).toLocaleDateString()
                              : "—"}
                          </td>
                          <td className="px-3 py-2 text-right font-mono font-bold text-slate-900">
                            {formatCurrency(inv.amountCents, inv.currency)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}
