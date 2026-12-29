/**
 * @file CapacityUnit.tsx
 * @description Modal that adds or edits one loading unit: a container from the ISO 6346 catalogue, or a ULD or truck with its limits typed in.
 * @module @atlas/frontend/components/Consolidation/Modal/CapacityUnit
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useUiFeedbackStore } from "../../../store/useUiFeedbackStore";
import { useDialogFocus } from "../../ShipmentFile/hooks/useDialogFocus";
import {
  useContainerTypes,
  useForceCapacity,
  useSaveUnit,
} from "../hooks/useCosting";
import { consolidationErrorKey } from "../lib/consolidations";
import {
  CAPACITY_UNIT_KINDS,
  type CapacityUnit as Unit,
  type CapacityUnitInput,
  type CapacityUnitKind,
  type StowageContainer,
} from "../types/index";
import { ForceCapacity } from "./ForceCapacity";

export interface CapacityUnitProps {
  consolidationId: string;
  /** The unit being edited; absent to add one. */
  unit?: Unit;
  containers: StowageContainer[];
  onClose: () => void;
}

const input =
  "w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100";

export function CapacityUnit({
  consolidationId,
  unit,
  containers,
  onClose,
}: CapacityUnitProps) {
  const { t } = useTranslation();
  const pushToast = useUiFeedbackStore((s) => s.pushToast);
  const save = useSaveUnit(consolidationId);
  const force = useForceCapacity();
  const [kind, setKind] = useState<CapacityUnitKind>(
    unit?.unitKind ?? "CONTAINER",
  );
  const [isoCode, setIsoCode] = useState(unit?.containerIsoCode ?? "");
  const [unitRef, setUnitRef] = useState(unit?.unitRef ?? "");
  const [payload, setPayload] = useState(String(unit?.maxPayloadKg ?? ""));
  const [volume, setVolume] = useState(String(unit?.maxVolumeCbm ?? ""));
  const [containerId, setContainerId] = useState(
    unit?.shipmentContainerId ?? "",
  );
  const isContainer = kind === "CONTAINER";
  const types = useContainerTypes(isContainer);
  const { panelRef, initialRef } = useDialogFocus<HTMLFormElement>({
    onClose,
    suspended: force.prompt !== null,
  });
  const complete = isContainer
    ? isoCode !== ""
    : Number(payload) > 0 && Number(volume) > 0;

  const send = (body: CapacityUnitInput & { unitId?: string }) =>
    save.mutate(body, {
      onSuccess: () => {
        pushToast(t("consolidations.capacity.saved"), "success");
        onClose();
      },
      onError: (err) => {
        if (force.intercept(err, (f) => send({ ...body, ...f }))) return;
        pushToast(t(consolidationErrorKey(err.message)), "error");
      },
    });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!complete) return;
    const limits = isContainer
      ? { containerIsoCode: isoCode }
      : { maxPayloadKg: Number(payload), maxVolumeCbm: Number(volume) };
    const linked = containerId || null;
    send({
      ...limits,
      unitRef: unitRef.trim() || null,
      ...(unit
        ? {
            unitId: unit.id,
            // Only a changed link is sent: the member may have left.
            ...(linked !== unit.shipmentContainerId
              ? { shipmentContainerId: linked }
              : {}),
          }
        : { unitKind: kind, shipmentContainerId: linked }),
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <form
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="cons-unit-title"
        onSubmit={submit}
        className="w-full max-w-md space-y-4 rounded-2xl border border-slate-700 bg-slate-900 p-6"
      >
        <h2 id="cons-unit-title" className="text-lg font-bold text-white">
          {t(
            unit
              ? "consolidations.capacity.editUnit"
              : "consolidations.capacity.addUnit",
          )}
        </h2>
        <div className="space-y-1">
          <label htmlFor="cons-unit-kind" className="text-xs text-slate-300">
            {t("consolidations.capacity.kind")}
          </label>
          <select
            id="cons-unit-kind"
            ref={(node) => {
              initialRef.current = node;
            }}
            disabled={Boolean(unit)}
            className={input}
            value={kind}
            onChange={(e) => setKind(e.target.value as CapacityUnitKind)}
          >
            {CAPACITY_UNIT_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`consolidations.capacity.kinds.${k}`)}
              </option>
            ))}
          </select>
        </div>
        {isContainer ? (
          <div className="space-y-1">
            <label htmlFor="cons-unit-iso" className="text-xs text-slate-300">
              {t("consolidations.capacity.containerType")}
            </label>
            <select
              id="cons-unit-iso"
              className={input}
              value={isoCode}
              onChange={(e) => setIsoCode(e.target.value)}
            >
              <option value="">{t("shipmentFile.legs.none")}</option>
              {(types.data ?? []).map((type) => (
                <option key={type.isoCode} value={type.isoCode}>
                  {type.industryCode} · {type.isoCode}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <label
                htmlFor="cons-unit-payload"
                className="text-xs text-slate-300"
              >
                {t("consolidations.capacity.maxPayloadKg")}
              </label>
              <input
                id="cons-unit-payload"
                type="number"
                min="0"
                step="any"
                className={input}
                value={payload}
                onChange={(e) => setPayload(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <label
                htmlFor="cons-unit-volume"
                className="text-xs text-slate-300"
              >
                {t("consolidations.capacity.maxVolumeCbm")}
              </label>
              <input
                id="cons-unit-volume"
                type="number"
                min="0"
                step="any"
                className={input}
                value={volume}
                onChange={(e) => setVolume(e.target.value)}
              />
            </div>
          </div>
        )}
        <div className="space-y-1">
          <label htmlFor="cons-unit-ref" className="text-xs text-slate-300">
            {t("consolidations.capacity.unitRef")}
          </label>
          <input
            id="cons-unit-ref"
            maxLength={100}
            className={input}
            value={unitRef}
            onChange={(e) => setUnitRef(e.target.value)}
          />
        </div>
        {isContainer && containers.length > 0 && (
          <div className="space-y-1">
            <label
              htmlFor="cons-unit-container"
              className="text-xs text-slate-300"
            >
              {t("consolidations.capacity.shipmentContainer")}
            </label>
            <select
              id="cons-unit-container"
              className={input}
              value={containerId}
              onChange={(e) => setContainerId(e.target.value)}
            >
              <option value="">{t("shipmentFile.legs.none")}</option>
              {containers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.containerNumber} · {c.fileNumber}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-bold text-slate-300 hover:bg-slate-800"
          >
            {t("shipmentFile.close")}
          </button>
          <button
            type="submit"
            disabled={!complete || save.isPending}
            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-500 disabled:opacity-40"
          >
            {t("shipmentFile.legs.save")}
          </button>
        </div>
      </form>
      {force.prompt && (
        <ForceCapacity prompt={force.prompt} onClose={force.close} />
      )}
    </div>
  );
}
