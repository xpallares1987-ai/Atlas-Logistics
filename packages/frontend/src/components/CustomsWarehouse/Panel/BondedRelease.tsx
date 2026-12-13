/**
 * @file BondedRelease.tsx
 * @description ADR 0088 WMS/CFS Bonded Warehouse Release -> ADR 0086 Customs
 * Release Gate, Guarantee Credit Restoration, and 3PL Storage Billing Panel.
 * @module @atlas/frontend/components/CustomsWarehouse/Panel/BondedRelease
 * @see {@link docs/adr/0088-wms-bonded-release-customs-gate-and-3pl-storage-billing.md}
 */

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Lock,
  PackageCheck,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { resolveApiUrl } from "../../../hooks/useApiQuery";
import type {
  CustomsInventoryLot,
  DischargeRegimeCode,
} from "../../../types/customs-warehouse.types";

// ==== 1. TYPES ====

interface BondedGateEvaluation {
  gate:
    | "LOT_STATUS_AND_BALANCE"
    | "ADT_STAY_DEADLINE"
    | "CUSTOMS_CBAM_GATE"
    | "GUARANTEE_AND_LEDGER";
  status: "PASS" | "BLOCKED" | "NOT_APPLICABLE";
  code: string;
  message: string;
}

interface BondedReleaseAssessment {
  lotId: string;
  lotNumber: string;
  dischargeRegime: DischargeRegimeCode;
  requiresFreeCirculationGate: boolean;
  overallStatus: "READY" | "BLOCKED";
  canAuthorizeDischarge: boolean;
  blockingCodes: string[];
  gates: BondedGateEvaluation[];
  proration: {
    requestedPackages: number;
    remainingPackages: number;
    nextLotStatus: string;
    dischargedGrossMassKg: number;
    settledDutyCents: number;
    settledVatCents: number;
    totalSettledTaxesCents: number;
    releasedGuaranteeCreditCents: number;
  };
  storageBilling: {
    stayDays: number;
    freeStorageDays: number;
    billableDays: number;
    storageFeeCents: number;
    handlingFeeCents: number;
    total3plBillingCents: number;
    currency: "EUR";
  };
}

interface BondedLotReadinessResponse {
  lotId: string;
  lotNumber: string;
  ownerCompanyName: string;
  shipmentId: string | null;
  assessment: BondedReleaseAssessment;
}

interface AuthorizeDischargeResponse {
  lotId: string;
  lotNumber: string;
  dischargeDeclarationNumber: string;
  releasedGuaranteeCreditEur: number;
  postedCostIds: string[];
}

export interface BondedReleaseProps {
  lots: CustomsInventoryLot[];
  initialLotId?: string;
}

// ==== 2. HELPERS ====

const GATE_LABELS: Record<BondedGateEvaluation["gate"], string> = {
  LOT_STATUS_AND_BALANCE: "1. Bonded Lot Status & Package Balance",
  ADT_STAY_DEADLINE: "2. ADT 90-Day Statutory Stay Limit",
  CUSTOMS_CBAM_GATE: "3. Regime-Aware ADR 0086 Customs & CBAM Gate",
  GUARANTEE_AND_LEDGER: "4. Guarantee Credit Release & AEAT Ledger",
};

function formatEur(cents: number): string {
  return new Intl.NumberFormat("en-IE", {
    style: "currency",
    currency: "EUR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format((Number.isFinite(cents) ? cents : 0) / 100);
}

async function fetchBondedReadiness(params: {
  lotId: string;
  shipmentId: string;
  regime: DischargeRegimeCode;
  packages: number;
  dischargeDuaMrn: string;
}): Promise<BondedLotReadinessResponse> {
  const qs = new URLSearchParams();
  if (params.shipmentId.trim()) qs.set("shipmentId", params.shipmentId.trim());
  qs.set("regime", params.regime);
  if (params.packages > 0) qs.set("packages", String(params.packages));
  if (params.dischargeDuaMrn.trim()) {
    qs.set("dischargeDuaMrn", params.dischargeDuaMrn.trim());
  }
  const res = await fetch(
    resolveApiUrl(
      `/customs-warehouse/bonded-release/${encodeURIComponent(params.lotId)}/readiness?${qs.toString()}`,
    ),
    { credentials: "include" },
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || `HTTP ${res.status}`);
  }
  return (await res.json()) as BondedLotReadinessResponse;
}

async function postAuthorizeDischarge(
  lotId: string,
  payload: {
    shipmentId?: string;
    dischargeRegime: DischargeRegimeCode;
    requestedPackages: number;
    dischargeDuaMrn?: string;
    destinationConsigneeName: string;
    destinationCountryCode: string;
  },
): Promise<AuthorizeDischargeResponse> {
  const res = await fetch(
    resolveApiUrl(
      `/customs-warehouse/bonded-release/${encodeURIComponent(lotId)}/authorize-discharge`,
    ),
    {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
  const body = (await res
    .json()
    .catch(() => ({}))) as AuthorizeDischargeResponse & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(body.error || `Discharge blocked (HTTP ${res.status})`);
  }
  return body;
}

// ==== 3. COMPONENT ====

export function BondedRelease({ lots, initialLotId }: BondedReleaseProps) {
  const queryClient = useQueryClient();
  const [selectedLotId, setSelectedLotId] = useState<string>(
    initialLotId || lots[0]?.id || "",
  );
  const [shipmentId, setShipmentId] = useState<string>("sh_demo_01");
  const [regime, setRegime] = useState<DischargeRegimeCode>("4071");
  const [requestedPackages, setRequestedPackages] = useState<number>(
    lots[0]?.currentPackageCount || 1,
  );
  const [dischargeDuaMrn, setDischargeDuaMrn] = useState<string>("");
  const [consigneeName, setConsigneeName] = useState<string>(
    "Iberian Distribution Hub SL",
  );
  const [countryCode, setCountryCode] = useState<string>("ES");
  const [feedback, setFeedback] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);

  useEffect(() => {
    if (!selectedLotId && lots.length > 0) {
      setSelectedLotId(lots[0].id);
      setRequestedPackages(Math.max(1, lots[0].currentPackageCount));
    }
  }, [lots, selectedLotId]);

  const {
    data: readiness,
    isLoading,
    isFetching,
    error,
    refetch,
  } = useQuery({
    queryKey: [
      "bonded-release-readiness",
      selectedLotId,
      shipmentId,
      regime,
      requestedPackages,
      dischargeDuaMrn,
    ],
    queryFn: () =>
      fetchBondedReadiness({
        lotId: selectedLotId,
        shipmentId,
        regime,
        packages: requestedPackages,
        dischargeDuaMrn,
      }),
    enabled: Boolean(selectedLotId),
  });

  const dischargeMutation = useMutation({
    mutationFn: () =>
      postAuthorizeDischarge(selectedLotId, {
        shipmentId: shipmentId.trim() || undefined,
        dischargeRegime: regime,
        requestedPackages,
        dischargeDuaMrn: dischargeDuaMrn.trim() || undefined,
        destinationConsigneeName: consigneeName.trim() || "Consignee",
        destinationCountryCode: countryCode.trim().toUpperCase() || "ES",
      }),
    onSuccess: (res) => {
      setFeedback({
        kind: "success",
        text: `Bonded discharge ${res.dischargeDeclarationNumber} authorized for ${res.lotNumber}. Released €${res.releasedGuaranteeCreditEur.toFixed(2)} guarantee credit and posted ${res.postedCostIds.length} 3PL cost accrual(s).`,
      });
      void queryClient.invalidateQueries({
        queryKey: ["bonded-release-readiness"],
      });
      void queryClient.invalidateQueries({ queryKey: ["customs-warehouse"] });
      void queryClient.invalidateQueries({ queryKey: ["shipment-job-pnl"] });
    },
    onError: (err: Error) => {
      setFeedback({
        kind: "error",
        text: err.message || "Failed to authorize bonded lot discharge.",
      });
    },
  });

  const assessment = readiness?.assessment;

  return (
    <div
      className="flex-1 px-4 md:px-8 pb-8 min-h-0 overflow-y-auto z-10 relative"
      data-testid="bonded-release-panel"
    >
      <div className="bg-slate-900/70 backdrop-blur-2xl border border-white/10 rounded-3xl p-6 shadow-2xl space-y-6">
        {/* Header */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-white/10 pb-5">
          <div>
            <h2 className="text-xl font-bold text-white flex items-center gap-2">
              <PackageCheck className="w-5 h-5 text-amber-400" />
              Bonded Warehouse Release &amp; 3PL Storage Billing (ADR 0088)
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              Regime-aware outbound discharge gating free-circulation releases
              (4071 / DDA) against ADR 0086 Customs/CBAM readiness, restoring
              guarantee credit, and accruing WMS_STORAGE / CFS_HANDLING costs.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => void refetch()}
              disabled={isFetching || !selectedLotId}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 border border-slate-700 disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isFetching ? "animate-spin" : ""}`}
              />
              Re-evaluate
            </button>

            <button
              type="button"
              onClick={() => dischargeMutation.mutate()}
              disabled={
                !assessment?.canAuthorizeDischarge ||
                dischargeMutation.isPending
              }
              data-testid="authorize-bonded-discharge-btn"
              className="inline-flex items-center gap-2 px-4 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-xs font-bold text-white shadow-lg shadow-amber-600/20 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
            >
              {dischargeMutation.isPending ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : assessment?.canAuthorizeDischarge ? (
                <ShieldCheck className="w-3.5 h-3.5" />
              ) : (
                <Lock className="w-3.5 h-3.5" />
              )}
              Authorize Discharge &amp; Accrue 3PL Storage
            </button>
          </div>
        </div>

        {/* Feedback Banner */}
        {feedback && (
          <div
            role="alert"
            className={`rounded-xl border px-4 py-3 text-xs flex items-center gap-2 ${
              feedback.kind === "success"
                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-200"
                : "bg-rose-500/10 border-rose-500/30 text-rose-200"
            }`}
          >
            {feedback.kind === "success" ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        {/* Discharge Parameters */}
        <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-6 gap-3">
          <label className="flex flex-col gap-1 text-xs text-slate-300 lg:col-span-2">
            <span>Bonded Lot</span>
            <select
              aria-label="Select bonded inventory lot"
              value={selectedLotId}
              onChange={(e) => {
                const nextId = e.target.value;
                setSelectedLotId(nextId);
                const found = lots.find((l) => l.id === nextId);
                if (found)
                  setRequestedPackages(Math.max(1, found.currentPackageCount));
                setFeedback(null);
              }}
              className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white font-mono"
            >
              {lots.length === 0 ? (
                <option value="">No bonded lots available</option>
              ) : (
                lots.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.lotNumber} ({l.currentPackageCount} pkgs · {l.status})
                  </option>
                ))
              )}
            </select>
          </label>

          <label className="flex flex-col gap-1 text-xs text-slate-300">
            <span>Discharge Regime</span>
            <select
              aria-label="Select customs discharge regime"
              value={regime}
              onChange={(e) => setRegime(e.target.value as DischargeRegimeCode)}
              className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white font-mono"
            >
              <option value="4071">4071 — Free Circulation (ADR 0086)</option>
              <option value="DOMESTIC_COMMERCE_DDA">
                DDA — Domestic Release
              </option>
              <option value="3171">3171 — Re-Export (MRN)</option>
              <option value="7171">7171 — Bonded Transfer (MRN)</option>
              <option value="5171">5171 — Inward Processing (MRN)</option>
            </select>
          </label>

          <label className="flex flex-col gap-1 text-xs text-slate-300">
            <span>Linked Shipment ID</span>
            <input
              type="text"
              value={shipmentId}
              onChange={(e) => setShipmentId(e.target.value)}
              placeholder="sh_demo_01"
              className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white font-mono"
            />
          </label>

          <label className="flex flex-col gap-1 text-xs text-slate-300">
            <span>Packages to Discharge</span>
            <input
              type="number"
              min={1}
              value={requestedPackages}
              onChange={(e) =>
                setRequestedPackages(Number(e.target.value) || 1)
              }
              className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white font-mono"
            />
          </label>

          <label className="flex flex-col gap-1 text-xs text-slate-300">
            <span>Discharge MRN (3171/7171)</span>
            <input
              type="text"
              value={dischargeDuaMrn}
              onChange={(e) => setDischargeDuaMrn(e.target.value)}
              placeholder="26ES00080100999"
              className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white font-mono"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <label className="flex flex-col gap-1 text-xs text-slate-300">
            <span>Destination Consignee</span>
            <input
              type="text"
              value={consigneeName}
              onChange={(e) => setConsigneeName(e.target.value)}
              className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-slate-300">
            <span>Destination Country (ISO-2)</span>
            <input
              type="text"
              maxLength={3}
              value={countryCode}
              onChange={(e) => setCountryCode(e.target.value)}
              className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white font-mono uppercase"
            />
          </label>
        </div>

        {/* Assessment Results */}
        {!selectedLotId ? (
          <div className="py-8 text-center text-xs text-slate-400">
            Select a bonded warehouse lot to evaluate release readiness.
          </div>
        ) : isLoading ? (
          <div className="flex items-center justify-center py-10 text-slate-400 gap-2 text-sm">
            <Loader2 className="w-4 h-4 animate-spin" />
            Evaluating bonded release gates &amp; 3PL storage billing...
          </div>
        ) : error ? (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-200">
            Unable to evaluate bonded release:{" "}
            {error instanceof Error ? error.message : "Unknown error"}
          </div>
        ) : assessment ? (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="rounded-2xl bg-slate-950/70 border border-white/10 p-4">
                <div className="text-[11px] uppercase tracking-wider text-slate-400">
                  Release Verdict
                </div>
                <div className="mt-2">
                  {assessment.overallStatus === "READY" ? (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      READY TO DISCHARGE
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-rose-500/20 text-rose-300 border border-rose-500/30">
                      <XCircle className="w-3.5 h-3.5" />
                      BLOCKED ({assessment.blockingCodes.length})
                    </span>
                  )}
                </div>
              </div>

              <div className="rounded-2xl bg-slate-950/70 border border-white/10 p-4">
                <div className="text-[11px] uppercase tracking-wider text-slate-400">
                  Guarantee Credit Released
                </div>
                <div className="mt-1 text-xl font-black text-emerald-300 font-mono">
                  {formatEur(assessment.proration.releasedGuaranteeCreditCents)}
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  Taxes settled:{" "}
                  {formatEur(assessment.proration.totalSettledTaxesCents)}
                </div>
              </div>

              <div className="rounded-2xl bg-slate-950/70 border border-white/10 p-4">
                <div className="text-[11px] uppercase tracking-wider text-slate-400">
                  3PL Storage + Handling
                </div>
                <div className="mt-1 text-xl font-black text-amber-300 font-mono">
                  {formatEur(assessment.storageBilling.total3plBillingCents)}
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  {assessment.storageBilling.stayDays}d stay (
                  {assessment.storageBilling.billableDays}d billable)
                </div>
              </div>

              <div className="rounded-2xl bg-slate-950/70 border border-white/10 p-4">
                <div className="text-[11px] uppercase tracking-wider text-slate-400">
                  Post-Discharge Balance
                </div>
                <div className="mt-1 text-xl font-black text-white font-mono">
                  {assessment.proration.remainingPackages} pkgs
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  Next status: {assessment.proration.nextLotStatus}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {assessment.gates.map((gate) => {
                const badgeClass =
                  gate.status === "PASS"
                    ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/30"
                    : gate.status === "NOT_APPLICABLE"
                      ? "bg-slate-700/60 text-slate-300 border-slate-600"
                      : "bg-rose-500/20 text-rose-300 border-rose-500/30";
                return (
                  <div
                    key={gate.gate}
                    className="rounded-2xl bg-slate-950/60 border border-white/10 p-4 flex flex-col gap-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-white">
                        {GATE_LABELS[gate.gate]}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${badgeClass}`}
                      >
                        {gate.status}
                      </span>
                    </div>
                    <div className="text-xs text-slate-300">{gate.message}</div>
                    <div className="text-[10px] font-mono text-slate-500">
                      CODE: {gate.code}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
