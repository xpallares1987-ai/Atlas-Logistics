/**
 * @file MasterCost.tsx
 * @description Modal that adds or edits a master cost line of a consolidation; saving splits it over the member files again.
 * @module @atlas/frontend/components/Consolidation/Modal/MasterCost
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useUiFeedbackStore } from "../../../store/useUiFeedbackStore";
import { AddressPicker } from "../../ShipmentFile/Drawer/AddressPicker";
import { useDialogFocus } from "../../ShipmentFile/hooks/useDialogFocus";
import { useSaveMasterCost } from "../hooks/useCosting";
import { consolidationErrorKey } from "../lib/consolidations";
import {
  ALLOCATION_BASES,
  COST_CATEGORIES,
  type AllocationBasis,
  type CostCategory,
  type MasterCost as Line,
} from "../types/index";

export interface MasterCostProps {
  consolidationId: string;
  /** The line being edited; absent to add one. */
  line?: Line;
  onClose: () => void;
}

const input =
  "w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100";

export function MasterCost({
  consolidationId,
  line,
  onClose,
}: MasterCostProps) {
  const { t } = useTranslation();
  const pushToast = useUiFeedbackStore((s) => s.pushToast);
  const save = useSaveMasterCost(consolidationId);
  const [description, setDescription] = useState(line?.description ?? "");
  const [category, setCategory] = useState<CostCategory>(
    line?.costCategory ?? "FREIGHT_BUY",
  );
  const [vendor, setVendor] = useState({
    id: line?.vendorAddressId ?? null,
    label: line?.vendorLabel ?? null,
  });
  const [amount, setAmount] = useState(String(line?.amount ?? ""));
  const [currency, setCurrency] = useState(line?.currency ?? "EUR");
  const [basis, setBasis] = useState<AllocationBasis>(
    line?.allocationBasis ?? "CHARGEABLE_WEIGHT",
  );
  const { panelRef, initialRef } = useDialogFocus<HTMLFormElement>({
    onClose,
  });
  const complete =
    description.trim() !== "" &&
    Number(amount) > 0 &&
    /^[A-Z]{3}$/.test(currency);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!complete) return;
    save.mutate(
      {
        ...(line ? { costId: line.id } : {}),
        description: description.trim(),
        costCategory: category,
        vendorAddressId: vendor.id,
        amount: Number(amount),
        currency,
        allocationBasis: basis,
      },
      {
        onSuccess: () => {
          pushToast(t("consolidations.costs.saved"), "success");
          onClose();
        },
        onError: (err) =>
          pushToast(t(consolidationErrorKey(err.message)), "error"),
      },
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <form
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="cons-cost-title"
        onSubmit={submit}
        className="max-h-full w-full max-w-md space-y-4 overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-6"
      >
        <h2 id="cons-cost-title" className="text-lg font-bold text-white">
          {t(
            line
              ? "consolidations.costs.editLine"
              : "consolidations.costs.addLine",
          )}
        </h2>
        <div className="space-y-1">
          <label
            htmlFor="cons-cost-description"
            className="text-xs text-slate-300"
          >
            {t("consolidations.costs.description")}
          </label>
          <input
            id="cons-cost-description"
            ref={(node) => {
              initialRef.current = node;
            }}
            maxLength={200}
            className={input}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <label
            htmlFor="cons-cost-category"
            className="text-xs text-slate-300"
          >
            {t("consolidations.costs.category")}
          </label>
          <select
            id="cons-cost-category"
            className={input}
            value={category}
            onChange={(e) => setCategory(e.target.value as CostCategory)}
          >
            {COST_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {t(`consolidations.costs.categories.${c}`)}
              </option>
            ))}
          </select>
        </div>
        <AddressPicker
          id="cons-cost-vendor"
          label={t("consolidations.costs.vendor")}
          type=""
          value={vendor.id}
          valueLabel={vendor.label}
          onChange={(id, label) => setVendor({ id, label })}
        />
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <label
              htmlFor="cons-cost-amount"
              className="text-xs text-slate-300"
            >
              {t("consolidations.costs.amount")}
            </label>
            <input
              id="cons-cost-amount"
              type="number"
              min="0"
              step="0.01"
              className={input}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <label
              htmlFor="cons-cost-currency"
              className="text-xs text-slate-300"
            >
              {t("consolidations.costs.currency")}
            </label>
            <input
              id="cons-cost-currency"
              maxLength={3}
              className={input}
              value={currency}
              onChange={(e) => setCurrency(e.target.value.toUpperCase())}
            />
          </div>
        </div>
        <div className="space-y-1">
          <label htmlFor="cons-cost-basis" className="text-xs text-slate-300">
            {t("consolidations.costs.basis")}
          </label>
          <select
            id="cons-cost-basis"
            className={input}
            value={basis}
            onChange={(e) => setBasis(e.target.value as AllocationBasis)}
          >
            {ALLOCATION_BASES.map((b) => (
              <option key={b} value={b}>
                {t(`consolidations.costs.bases.${b}`)}
              </option>
            ))}
          </select>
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
            disabled={!complete || save.isPending}
            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-500 disabled:opacity-40"
          >
            {t("shipmentFile.legs.save")}
          </button>
        </div>
      </form>
    </div>
  );
}
