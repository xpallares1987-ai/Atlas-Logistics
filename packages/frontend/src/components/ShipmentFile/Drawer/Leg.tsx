/**
 * @file Leg.tsx
 * @description Focus-trapped side drawer that adds, edits or deletes one transport leg, or edits a proposal draft before it is saved. Carrier pickers follow the leg's mode; vessel fields show for SEA and BARGE only; delete asks for confirmation inside the drawer.
 * @module @atlas/frontend/components/ShipmentFile/Drawer/Leg
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useUiFeedbackStore } from "../../../store/useUiFeedbackStore";
import { useAddLeg, useDeleteLeg, usePatchLeg } from "../hooks/index";
import {
  carrierTypeForLegMode,
  isVesselMode,
  legErrorKey,
  legInputFromDraft,
  trapTarget,
  withLegMode,
  type LegDraft,
} from "../lib/index";
import {
  LEG_MODES,
  type FileLeg,
  type LegLoadType,
  type LegMode,
  type TransportSegmentCode,
} from "../types/index";
import { AddressPicker } from "./AddressPicker";

// ==== 1. CONSTANTS ====

const FOCUSABLE =
  "button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])";
const LOAD_TYPES: readonly LegLoadType[] = ["FCL", "LCL"];

// ==== 2. COMPONENT ====

export interface LegDrawerProps {
  fileId: string;
  /** The saved leg being edited; omitted for a new leg or a draft. */
  leg?: FileLeg;
  /** Starting values of the form. */
  initial: LegDraft;
  /** Segments the caller may put the leg in. */
  segments: readonly TransportSegmentCode[];
  /** Draft mode: hand the edited draft back instead of saving it. */
  onDraftSave?: (draft: LegDraft) => void;
  onClose: () => void;
}

export function LegDrawer({
  fileId,
  leg,
  initial,
  segments,
  onDraftSave,
  onClose,
}: LegDrawerProps) {
  const { t } = useTranslation();
  const pushToast = useUiFeedbackStore((s) => s.pushToast);
  const [draft, setDraft] = useState<LegDraft>(initial);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const add = useAddLeg(fileId);
  const patch = usePatchLeg(fileId);
  const remove = useDeleteLeg(fileId);
  const pending = add.isPending || patch.isPending || remove.isPending;
  const panelRef = useRef<HTMLDivElement>(null);
  const firstRef = useRef<HTMLSelectElement>(null);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    firstRef.current?.focus();
    return () => opener?.focus();
  }, []);

  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      const panel = panelRef.current;
      if (e.key !== "Tab" || !panel) return;
      const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE));
      const active = document.activeElement;
      const activeIndex =
        active instanceof HTMLElement ? items.indexOf(active) : -1;
      const target = trapTarget(items.length, activeIndex, e.shiftKey);
      if (target === null) return;
      e.preventDefault();
      items[target].focus();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  const set = (patchValues: Partial<LegDraft>) =>
    setDraft((d) => ({ ...d, ...patchValues }));
  const fail = (err: Error) => setError(t(legErrorKey(err.message)));
  const done = (message: string) => {
    pushToast(message, "success");
    onClose();
  };

  const save = () => {
    setError(null);
    if (onDraftSave) {
      onDraftSave(draft);
      onClose();
      return;
    }
    const body = legInputFromDraft(draft);
    if (leg) {
      patch.mutate(
        { legId: leg.id, ...body },
        { onSuccess: () => done(t("shipmentFile.saved")), onError: fail },
      );
    } else {
      add.mutate(body, {
        onSuccess: () => done(t("shipmentFile.legs.added")),
        onError: fail,
      });
    }
  };

  const confirmDelete = () => {
    if (!leg) return;
    setError(null);
    remove.mutate(leg.id, {
      onSuccess: () => done(t("shipmentFile.legs.deleted")),
      onError: fail,
    });
  };

  const segmentChoices = segments.includes(draft.segmentCode)
    ? segments
    : [draft.segmentCode, ...segments];
  const carrierType = carrierTypeForLegMode(draft.mode);
  const vessel = isVesselMode(draft.mode);
  const field =
    "w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100";
  const labelCls = "text-xs text-slate-300";
  const title = leg ? t("shipmentFile.legs.edit") : t("shipmentFile.legs.add");

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60">
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="leg-drawer-title"
        className="h-full w-full max-w-md space-y-4 overflow-y-auto border-l border-slate-700 bg-slate-900 p-6"
      >
        <h2 id="leg-drawer-title" className="text-lg font-bold text-white">
          {title}
        </h2>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <label htmlFor="leg-segment" className={labelCls}>
              {t("shipmentFile.legs.field.segment")}
            </label>
            <select
              id="leg-segment"
              ref={firstRef}
              className={field}
              value={draft.segmentCode}
              onChange={(e) =>
                set({ segmentCode: e.target.value as TransportSegmentCode })
              }
            >
              {segmentChoices.map((code) => (
                <option key={code} value={code}>
                  {t(`shipmentFile.segment.${code}`)}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor="leg-mode" className={labelCls}>
              {t("shipmentFile.legs.field.mode")}
            </label>
            <select
              id="leg-mode"
              className={field}
              value={draft.mode}
              onChange={(e) =>
                setDraft((d) => withLegMode(d, e.target.value as LegMode))
              }
            >
              {LEG_MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {t(`shipmentFile.legs.mode.${mode}`)}
                </option>
              ))}
            </select>
          </div>
        </div>
        <AddressPicker
          id="leg-from"
          label={t("shipmentFile.legs.field.from")}
          type=""
          value={draft.fromAddressId}
          valueLabel={draft.labels.from}
          onChange={(id, label) =>
            setDraft((d) => ({
              ...d,
              fromAddressId: id,
              labels: { ...d.labels, from: label },
            }))
          }
        />
        <AddressPicker
          id="leg-to"
          label={t("shipmentFile.legs.field.to")}
          type=""
          value={draft.toAddressId}
          valueLabel={draft.labels.to}
          onChange={(id, label) =>
            setDraft((d) => ({
              ...d,
              toAddressId: id,
              labels: { ...d.labels, to: label },
            }))
          }
        />
        <AddressPicker
          key={`contracting-${carrierType}`}
          id="leg-contracting"
          label={t("shipmentFile.legs.field.contractingCarrier")}
          type={carrierType}
          value={draft.contractingCarrierAddressId}
          valueLabel={draft.labels.contracting}
          onChange={(id, label) =>
            setDraft((d) => ({
              ...d,
              contractingCarrierAddressId: id,
              labels: { ...d.labels, contracting: label },
            }))
          }
        />
        <AddressPicker
          key={`performing-${carrierType}`}
          id="leg-performing"
          label={t("shipmentFile.legs.field.performingCarrier")}
          type={carrierType}
          value={draft.performingCarrierAddressId}
          valueLabel={draft.labels.performing}
          onChange={(id, label) =>
            setDraft((d) => ({
              ...d,
              performingCarrierAddressId: id,
              labels: { ...d.labels, performing: label },
            }))
          }
        />
        {vessel && (
          <div className="space-y-1">
            <label htmlFor="leg-means" className={labelCls}>
              {t("shipmentFile.legs.field.transportMeansName")}
            </label>
            <input
              id="leg-means"
              type="text"
              className={field}
              value={draft.transportMeansName}
              onChange={(e) => set({ transportMeansName: e.target.value })}
            />
          </div>
        )}
        <div className="space-y-1">
          <label htmlFor="leg-ref" className={labelCls}>
            {t("shipmentFile.legs.field.transportRef")}
          </label>
          <input
            id="leg-ref"
            type="text"
            className={field}
            value={draft.transportRef}
            onChange={(e) => set({ transportRef: e.target.value })}
          />
        </div>
        {vessel && (
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label htmlFor="leg-imo" className={labelCls}>
                {t("shipmentFile.legs.field.imoNumber")}
              </label>
              <input
                id="leg-imo"
                type="text"
                inputMode="numeric"
                maxLength={7}
                className={field}
                value={draft.imoNumber}
                onChange={(e) => set({ imoNumber: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="leg-load" className={labelCls}>
                {t("shipmentFile.legs.field.loadType")}
              </label>
              <select
                id="leg-load"
                className={field}
                value={draft.loadType ?? ""}
                onChange={(e) =>
                  set({
                    loadType: (e.target.value || null) as LegLoadType | null,
                  })
                }
              >
                <option value="">{t("shipmentFile.legs.none")}</option>
                {LOAD_TYPES.map((lt) => (
                  <option key={lt} value={lt}>
                    {t(`shipmentFile.legs.loadTypes.${lt}`)}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}
        {error && (
          <p role="alert" className="text-xs text-red-300">
            {error}
          </p>
        )}
        {confirming ? (
          <div
            role="group"
            aria-labelledby="leg-delete-question"
            className="space-y-2 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3"
          >
            <p id="leg-delete-question" className="text-sm text-rose-200">
              {t("shipmentFile.legs.confirmDelete")}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirming(false)}
                className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-bold text-slate-300 hover:bg-slate-800"
              >
                {t("shipmentFile.legs.cancel")}
              </button>
              <button
                type="button"
                onClick={confirmDelete}
                disabled={pending}
                className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-500 disabled:opacity-50"
              >
                {t("shipmentFile.legs.delete")}
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap justify-between gap-2">
            {leg ? (
              <button
                type="button"
                onClick={() => setConfirming(true)}
                disabled={pending}
                className="rounded-lg border border-rose-500/40 px-3 py-1.5 text-xs font-bold text-rose-300 hover:bg-rose-500/10 disabled:opacity-50"
              >
                {t("shipmentFile.legs.delete")}
              </button>
            ) : (
              <span />
            )}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-bold text-slate-300 hover:bg-slate-800"
              >
                {t("shipmentFile.legs.cancel")}
              </button>
              <button
                type="button"
                onClick={save}
                disabled={pending}
                className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                {t("shipmentFile.legs.save")}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
