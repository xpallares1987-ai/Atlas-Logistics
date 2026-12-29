/**
 * @file MemberCargo.tsx
 * @description Modal that changes a member's own cargo figures. Only the changed figures are sent; a figure a house document supplies is refused by the server.
 * @module @atlas/frontend/components/Consolidation/Modal/MemberCargo
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useUiFeedbackStore } from "../../../store/useUiFeedbackStore";
import { useDialogFocus } from "../../ShipmentFile/hooks/useDialogFocus";
import { useForceCapacity, usePatchMemberCargo } from "../hooks/useCosting";
import { consolidationErrorKey } from "../lib/consolidations";
import type { ConsolidationMember, MemberCargoInput } from "../types/index";
import { ForceCapacity } from "./ForceCapacity";

export interface MemberCargoProps {
  consolidationId: string;
  member: ConsolidationMember;
  onClose: () => void;
}

const FIELDS = [
  ["grossWeightKg", "consolidations.grossWeightKg"],
  ["volumeCbm", "consolidations.volumeCbm"],
  ["packages", "consolidations.packages"],
] as const;

export function MemberCargo({
  consolidationId,
  member,
  onClose,
}: MemberCargoProps) {
  const { t } = useTranslation();
  const pushToast = useUiFeedbackStore((s) => s.pushToast);
  const patch = usePatchMemberCargo(consolidationId);
  const force = useForceCapacity();
  const [values, setValues] = useState({
    grossWeightKg: String(member.grossWeightKg ?? ""),
    volumeCbm: String(member.volumeCbm ?? ""),
    packages: String(member.packages ?? ""),
  });
  const { panelRef, initialRef } = useDialogFocus<HTMLFormElement>({
    onClose,
    suspended: force.prompt !== null,
  });
  const cargo: MemberCargoInput["cargo"] = Object.fromEntries(
    FIELDS.map(([name]) => [name, Number(values[name])] as const).filter(
      ([name, value]) => value > 0 && value !== member[name],
    ),
  );
  const changed = Object.keys(cargo).length > 0;

  const send = (body: MemberCargoInput) =>
    patch.mutate(
      { memberId: member.id, ...body },
      {
        onSuccess: () => {
          pushToast(t("shipmentFile.saved"), "success");
          onClose();
        },
        onError: (err) => {
          if (force.intercept(err, (f) => send({ ...body, ...f }))) return;
          pushToast(t(consolidationErrorKey(err.message)), "error");
        },
      },
    );

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (changed) send({ cargo });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <form
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="cons-cargo-title"
        onSubmit={submit}
        className="w-full max-w-md space-y-4 rounded-2xl border border-slate-700 bg-slate-900 p-6"
      >
        <h2 id="cons-cargo-title" className="text-lg font-bold text-white">
          {t("consolidations.editCargo")} · {member.fileNumber}
        </h2>
        {member.cargoSource === "HOUSE_DOCUMENT" && (
          <p className="text-xs text-slate-400">
            {t("consolidations.cargoFromDocument")}
          </p>
        )}
        {FIELDS.map(([name, label], index) => (
          <div key={name} className="space-y-1">
            <label
              htmlFor={`cons-cargo-${name}`}
              className="text-xs text-slate-300"
            >
              {t(label)}
            </label>
            <input
              id={`cons-cargo-${name}`}
              ref={(node) => {
                if (index === 0) initialRef.current = node;
              }}
              type="number"
              min="0"
              step={name === "packages" ? "1" : "any"}
              className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
              value={values[name]}
              onChange={(e) =>
                setValues((v) => ({ ...v, [name]: e.target.value }))
              }
            />
          </div>
        ))}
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
            disabled={!changed || patch.isPending}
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
