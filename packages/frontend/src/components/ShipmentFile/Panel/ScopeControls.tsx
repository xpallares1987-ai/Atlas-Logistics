/**
 * @file ScopeControls.tsx
 * @description Controls above a segment's milestones: the provider-only "In my service" switch with its "for the seller/buyer" note, and the "Change who arranges this phase" override form (any role) with "Reset to Incoterm".
 * @module @atlas/frontend/components/ShipmentFile/Panel/ScopeControls
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useUiFeedbackStore } from "../../../store/useUiFeedbackStore";
import { usePatchSegment } from "../hooks/index";
import {
  effectiveArranges,
  hasOverride,
  isScopable,
  scopeNotePrincipal,
  showScopeToggle,
} from "../lib/index";
import type {
  FilePrincipal,
  FileSegment,
  ShipmentFileRow,
} from "../types/index";

export interface ScopeControlsProps {
  file: ShipmentFileRow;
  segment: FileSegment;
}

export function ScopeControls({ file, segment }: ScopeControlsProps) {
  const { t } = useTranslation();
  const pushToast = useUiFeedbackStore((s) => s.pushToast);
  const patch = usePatchSegment(file.id);
  const [arranger, setArranger] = useState<FilePrincipal>(
    effectiveArranges(segment) === "SELLER" ? "BUYER" : "SELLER",
  );
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  if (!isScopable(segment.segmentCode)) return null;

  const id = `scope-${segment.id}`;
  const note = scopeNotePrincipal(file, segment);
  const overridden = hasOverride(segment);

  const fail = (err: Error) => {
    const message = t(`shipmentFile.scope.errors.${err.message}`, {
      defaultValue: err.message || t("shipmentFile.error"),
    });
    setError(message);
    pushToast(message, "error");
  };
  const run = (
    input: Parameters<typeof patch.mutate>[0],
    onDone?: () => void,
  ) => {
    setError(null);
    patch.mutate(input, {
      onSuccess: () => {
        onDone?.();
        pushToast(t("shipmentFile.saved"), "success");
      },
      onError: fail,
    });
  };

  const toggle = () =>
    run({
      segmentCode: segment.segmentCode,
      inServiceScope: !segment.inServiceScope,
    });
  const applyOverride = () => {
    if (reason.trim() === "") {
      const message = t("shipmentFile.scope.reasonRequired");
      setError(message);
      pushToast(message, "warning");
      return;
    }
    run(
      {
        segmentCode: segment.segmentCode,
        overrideArranges: arranger,
        overrideReason: reason.trim(),
      },
      () => setReason(""),
    );
  };
  const reset = () =>
    run({ segmentCode: segment.segmentCode, overrideArranges: null });

  const field =
    "rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100";
  const button = "rounded-lg px-3 py-1 text-xs font-bold disabled:opacity-40";
  return (
    <div
      className="mb-3 space-y-3 rounded-xl border border-slate-800 bg-slate-950/40 p-3"
      data-testid="scope-controls"
    >
      {showScopeToggle(file) && (
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            role="switch"
            id={`${id}-switch`}
            aria-checked={segment.inServiceScope}
            aria-describedby={`${id}-help`}
            disabled={patch.isPending}
            onClick={toggle}
            className={`relative h-5 w-9 rounded-full transition disabled:opacity-40 ${segment.inServiceScope ? "bg-violet-500" : "bg-slate-600"}`}
          >
            <span
              aria-hidden="true"
              className={`absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white transition-transform ${segment.inServiceScope ? "translate-x-4" : ""}`}
            />
          </button>
          <label
            htmlFor={`${id}-switch`}
            className="text-xs font-bold text-slate-200"
          >
            {t("shipmentFile.scope.inService")}
          </label>
          {note && (
            <span
              data-testid="scope-note"
              className="rounded bg-violet-500/20 px-1.5 py-0.5 text-[10px] font-bold text-violet-300"
            >
              {t(
                note === "SELLER"
                  ? "shipmentFile.scope.forSeller"
                  : "shipmentFile.scope.forBuyer",
              )}
            </span>
          )}
          <p
            id={`${id}-help`}
            className="basis-full text-[11px] text-slate-400"
          >
            {t("shipmentFile.scope.inServiceHelp")}
          </p>
        </div>
      )}
      <fieldset className="space-y-2">
        <legend className="text-xs font-bold text-slate-200">
          {t("shipmentFile.scope.arrangesTitle")}
        </legend>
        <div className="flex flex-wrap items-end gap-2">
          <div>
            <label htmlFor={`${id}-arranger`} className="sr-only">
              {t("shipmentFile.scope.arranger")}
            </label>
            <select
              id={`${id}-arranger`}
              className={field}
              value={arranger}
              onChange={(e) =>
                setArranger(e.target.value === "BUYER" ? "BUYER" : "SELLER")
              }
            >
              <option value="SELLER">{t("shipmentFile.scope.seller")}</option>
              <option value="BUYER">{t("shipmentFile.scope.buyer")}</option>
            </select>
          </div>
          <div className="min-w-48 flex-1">
            <label htmlFor={`${id}-reason`} className="sr-only">
              {t("shipmentFile.scope.reason")}
            </label>
            <input
              id={`${id}-reason`}
              type="text"
              maxLength={500}
              className={`${field} w-full`}
              placeholder={t("shipmentFile.scope.reason")}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
          <button
            type="button"
            onClick={applyOverride}
            disabled={patch.isPending}
            className={`${button} bg-indigo-600 text-white hover:bg-indigo-500`}
          >
            {t("shipmentFile.scope.apply")}
          </button>
          {overridden && (
            <button
              type="button"
              onClick={reset}
              disabled={patch.isPending}
              className={`${button} border border-slate-600 text-slate-200 hover:bg-slate-800`}
            >
              {t("shipmentFile.scope.reset")}
            </button>
          )}
        </div>
        {overridden && segment.overrideReason && (
          <p className="text-[11px] text-slate-400">
            {t("shipmentFile.scope.overrideReason", {
              reason: segment.overrideReason,
            })}
          </p>
        )}
      </fieldset>
      {error && (
        <p role="alert" className="text-xs text-rose-300">
          {error}
        </p>
      )}
    </div>
  );
}
