/**
 * @file AddToConsolidation.tsx
 * @description Dialog that puts one leg of a shipment file into an open consolidation whose type carries the leg's mode; the leg's shared fields are then locked to the consolidation.
 * @module @atlas/frontend/components/ShipmentFile/Modal/AddToConsolidation
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useUiFeedbackStore } from "../../../store/useUiFeedbackStore";
import {
  useConsolidations,
  useJoinConsolidation,
} from "../../Consolidation/hooks/useConsolidations";
import { useForceCapacity } from "../../Consolidation/hooks/useCosting";
import { ForceCapacity } from "../../Consolidation/Modal/ForceCapacity";
import type { JoinInput } from "../../Consolidation/types/index";
import {
  compatibleConsolidations,
  consolidationErrorKey,
  formatSharedLeg,
  toMemberCargo,
} from "../../Consolidation/lib/consolidations";
import { useDialogFocus } from "../hooks/useDialogFocus";
import type { FileLeg } from "../types/index";

interface CargoFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}

/** One numeric cargo input of the join dialog; the value is parsed by toMemberCargo. */
function CargoField({ id, label, value, onChange }: CargoFieldProps) {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="text-xs text-slate-300">
        {label}
      </label>
      <input
        id={id}
        type="number"
        min="0"
        step="any"
        inputMode="decimal"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
      />
    </div>
  );
}

export interface AddToConsolidationProps {
  fileId: string;
  leg: FileLeg;
  onClose: () => void;
}

export function AddToConsolidation({
  fileId,
  leg,
  onClose,
}: AddToConsolidationProps) {
  const { t } = useTranslation();
  const pushToast = useUiFeedbackStore((s) => s.pushToast);
  const open = useConsolidations({ type: "", status: "OPEN", q: "" });
  const join = useJoinConsolidation();
  const options = compatibleConsolidations(leg.mode, open.data ?? []);
  const [consolidationId, setConsolidationId] = useState("");
  const [cargoFields, setCargoFields] = useState({
    grossWeightKg: "",
    volumeCbm: "",
    packages: "",
  });
  const cargo = toMemberCargo(cargoFields);
  const force = useForceCapacity();
  const { panelRef, initialRef } = useDialogFocus<HTMLFormElement>({
    onClose,
    suspended: force.prompt !== null,
  });
  const chosen = consolidationId || options[0]?.id || "";

  const send = (body: JoinInput & { consolidationId: string }) =>
    join.mutate(body, {
      onSuccess: () => {
        pushToast(t("consolidations.memberAdded"), "success");
        onClose();
      },
      // Other refusals show under the fields.
      onError: (err) => {
        force.intercept(err, (f) => send({ ...body, ...f }));
      },
    });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!chosen || !cargo) return;
    send({ consolidationId: chosen, fileId, legId: leg.id, cargo });
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4">
      <form
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="leg-consolidate-title"
        onSubmit={submit}
        className="w-full max-w-md space-y-4 rounded-2xl border border-slate-700 bg-slate-900 p-6"
      >
        <h2 id="leg-consolidate-title" className="text-lg font-bold text-white">
          {t("shipmentFile.legs.addToConsolidationTitle", {
            sequence: leg.sequence,
          })}
        </h2>
        {open.isLoading ? (
          <p className="text-sm text-slate-400">
            {t("consolidations.loading")}
          </p>
        ) : options.length === 0 ? (
          <p className="text-sm text-slate-300">
            {t("shipmentFile.legs.noCompatible")}
          </p>
        ) : (
          <div className="space-y-1">
            <label
              htmlFor="leg-consolidate-pick"
              className="text-xs text-slate-300"
            >
              {t("consolidations.title")}
            </label>
            <select
              id="leg-consolidate-pick"
              ref={(node) => {
                initialRef.current = node;
              }}
              className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
              value={chosen}
              onChange={(e) => setConsolidationId(e.target.value)}
            >
              {options.map((c) => {
                const shared = formatSharedLeg(c);
                return (
                  <option key={c.id} value={c.id}>
                    {c.consolidationNumber} ·{" "}
                    {t(`consolidations.types.${c.type}`)}
                    {shared ? ` · ${shared}` : ""}
                  </option>
                );
              })}
            </select>
            <p className="pt-1 text-xs text-slate-400">
              {t("shipmentFile.legs.cargoHint")}
            </p>
            <div className="grid grid-cols-3 gap-2">
              <CargoField
                id="leg-consolidate-gross"
                label={t("shipmentFile.legs.cargoGross")}
                value={cargoFields.grossWeightKg}
                onChange={(v) =>
                  setCargoFields((f) => ({ ...f, grossWeightKg: v }))
                }
              />
              <CargoField
                id="leg-consolidate-volume"
                label={t("shipmentFile.legs.cargoVolume")}
                value={cargoFields.volumeCbm}
                onChange={(v) =>
                  setCargoFields((f) => ({ ...f, volumeCbm: v }))
                }
              />
              <CargoField
                id="leg-consolidate-packages"
                label={t("shipmentFile.legs.cargoPackages")}
                value={cargoFields.packages}
                onChange={(v) => setCargoFields((f) => ({ ...f, packages: v }))}
              />
            </div>
          </div>
        )}
        {join.error && (
          <p role="alert" className="text-xs text-red-300">
            {t(consolidationErrorKey(join.error.message))}
          </p>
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
            disabled={!chosen || !cargo || join.isPending}
            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            {t("shipmentFile.legs.addToConsolidation")}
          </button>
        </div>
      </form>
      {force.prompt && (
        <ForceCapacity prompt={force.prompt} onClose={force.close} />
      )}
    </div>
  );
}
