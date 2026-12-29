/**
 * @file AddMember.tsx
 * @description Modal that adds a shipment file to a consolidation: search the files that could join, pick one, the segment its leg sits in and its cargo.
 * @module @atlas/frontend/components/Consolidation/Modal/AddMember
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useUiFeedbackStore } from "../../../store/useUiFeedbackStore";
import { useDebouncedValue } from "../../ShipmentFile/lib/index";
import type { TransportSegmentCode } from "../../ShipmentFile/types/index";
import {
  useJoinConsolidation,
  useMemberCandidates,
} from "../hooks/useConsolidations";
import { useForceCapacity } from "../hooks/useCosting";
import { consolidationErrorKey, toMemberCargo } from "../lib/consolidations";
import type { JoinInput } from "../types/index";
import { ForceCapacity } from "./ForceCapacity";

export interface AddMemberProps {
  consolidationId: string;
  onClose: () => void;
}

const input =
  "w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100";

export function AddMember({ consolidationId, onClose }: AddMemberProps) {
  const { t } = useTranslation();
  const pushToast = useUiFeedbackStore((s) => s.pushToast);
  const join = useJoinConsolidation();
  const [q, setQ] = useState("");
  const debounced = useDebouncedValue(q, 250);
  const candidates = useMemberCandidates(consolidationId, debounced, true);
  const [fileId, setFileId] = useState("");
  const [segment, setSegment] = useState<TransportSegmentCode | "">("");

  const [fields, setFields] = useState({
    grossWeightKg: "",
    volumeCbm: "",
    packages: "",
  });
  const cargo = toMemberCargo(fields);
  const force = useForceCapacity();

  const list = candidates.data ?? [];
  const picked = list.find((c) => c.fileId === fileId);

  const pick = (id: string) => {
    setFileId(id);
    const next = list.find((c) => c.fileId === id);
    setSegment(next?.editableSegments[0] ?? "");
  };

  const send = (body: JoinInput) =>
    join.mutate(
      { consolidationId, ...body },
      {
        onSuccess: () => {
          pushToast(t("consolidations.memberAdded"), "success");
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
    // `picked`, not `fileId`: a new search can drop the selected file.
    if (!picked || !segment || !cargo) return;
    send({ fileId, segmentCode: segment, cargo });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="cons-add-member-title"
        onSubmit={submit}
        className="w-full max-w-md space-y-4 rounded-2xl border border-slate-700 bg-slate-900 p-6"
      >
        <h2 id="cons-add-member-title" className="text-lg font-bold text-white">
          {t("consolidations.addMember")}
        </h2>
        <div className="space-y-1">
          <label htmlFor="cons-add-q" className="text-xs text-slate-300">
            {t("consolidations.searchFile")}
          </label>
          <input
            id="cons-add-q"
            type="search"
            className={input}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="cons-add-file" className="text-xs text-slate-300">
            {t("consolidations.file")}
          </label>
          <select
            id="cons-add-file"
            className={input}
            value={fileId}
            onChange={(e) => pick(e.target.value)}
          >
            <option value="">{t("consolidations.pickFile")}</option>
            {list.map((c) => (
              <option key={c.fileId} value={c.fileId}>
                {c.fileNumber}
              </option>
            ))}
          </select>
          {!candidates.isLoading && list.length === 0 && (
            <p className="text-xs text-slate-400">
              {t("consolidations.noCandidates")}
            </p>
          )}
        </div>
        {picked && (
          <div className="space-y-1">
            <label
              htmlFor="cons-add-segment"
              className="text-xs text-slate-300"
            >
              {t("shipmentFile.legs.field.segment")}
            </label>
            <select
              id="cons-add-segment"
              className={input}
              value={segment}
              onChange={(e) =>
                setSegment(e.target.value as TransportSegmentCode)
              }
            >
              {picked.editableSegments.map((s) => (
                <option key={s} value={s}>
                  {t(`shipmentFile.segment.${s}`)}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="grid grid-cols-3 gap-2">
          {(
            [
              ["grossWeightKg", "shipmentFile.legs.cargoGross"],
              ["volumeCbm", "shipmentFile.legs.cargoVolume"],
              ["packages", "shipmentFile.legs.cargoPackages"],
            ] as const
          ).map(([name, label]) => (
            <div key={name} className="space-y-1">
              <label
                htmlFor={`cons-add-${name}`}
                className="text-xs text-slate-300"
              >
                {t(label)}
              </label>
              <input
                id={`cons-add-${name}`}
                type="number"
                min="0"
                step="any"
                className={input}
                value={fields[name]}
                onChange={(e) =>
                  setFields((f) => ({ ...f, [name]: e.target.value }))
                }
              />
            </div>
          ))}
        </div>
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
            disabled={!picked || !segment || !cargo || join.isPending}
            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-500 disabled:opacity-40"
          >
            {t("consolidations.addMember")}
          </button>
        </div>
      </form>
      {force.prompt && (
        <ForceCapacity prompt={force.prompt} onClose={force.close} />
      )}
    </div>
  );
}
