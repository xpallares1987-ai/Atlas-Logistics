/**
 * @file RoleChange.tsx
 * @description Modal for changing the user's role on a file, who a provider acts for, and the Incoterm contracts (sale, plus purchase on TRADER files) with named places.
 * @module @atlas/frontend/components/ShipmentFile/Modal/RoleChange
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import { useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useUiFeedbackStore } from "../../../store/useUiFeedbackStore";
import { usePatchFile } from "../hooks/index";
import { isProviderRole, prefillContracts } from "../lib/index";
import type { ContractFields } from "../lib/index";
import { INCOTERM_RULES } from "../types/index";
import type {
  FilePrincipal,
  FileUserRole,
  IncotermRule,
  PatchFileInput,
  ShipmentFileRow,
} from "../types/index";

const SELECTABLE_ROLES: readonly FileUserRole[] = [
  "SELLER",
  "BUYER",
  "TRADER",
  "FORWARDER",
  "CUSTOMS_BROKER",
  "CARRIER",
  "WAREHOUSE",
];
const PRINCIPALS: readonly FilePrincipal[] = ["SELLER", "BUYER"];

// ==== 1. CONTRACT FORM STATE ====

/** Form state of one contract: empty strings stand for "not set". */
interface ContractDraft {
  rule: IncotermRule | "";
  place: string;
  premises: boolean;
}

function toDraft(c: ContractFields): ContractDraft {
  return {
    rule: c.rule ?? "",
    place: c.namedPlace ?? "",
    premises: c.namedPlaceIsSellerPremises ?? false,
  };
}

/** Fields of the file's own (sale-side) contract. */
function fileContract(file: ShipmentFileRow): ContractFields {
  return {
    rule: file.incotermRule,
    namedPlace: file.incotermNamedPlace,
    namedPlaceIsSellerPremises: file.namedPlaceIsSellerPremises,
  };
}

function filePurchaseContract(file: ShipmentFileRow): ContractFields {
  return {
    rule: file.purchaseIncotermRule,
    namedPlace: file.purchaseIncotermNamedPlace,
    namedPlaceIsSellerPremises: file.purchaseNamedPlaceIsSellerPremises,
  };
}

/** Body fields that differ from the stored contract; empty text is sent as null. */
function contractDiff(
  draft: ContractDraft,
  current: ContractFields,
): {
  rule?: IncotermRule | null;
  place?: string | null;
  premises?: boolean;
} {
  const rule = draft.rule === "" ? null : draft.rule;
  const place = draft.place.trim() === "" ? null : draft.place.trim();
  return {
    ...(rule !== current.rule ? { rule } : {}),
    ...(place !== current.namedPlace ? { place } : {}),
    ...(draft.premises !== (current.namedPlaceIsSellerPremises ?? false)
      ? { premises: draft.premises }
      : {}),
  };
}

// ==== 2. CONTRACT FIELDS ====

interface ContractFieldsetProps {
  idPrefix: string;
  legend: string;
  draft: ContractDraft;
  onChange: (next: ContractDraft) => void;
}

function ContractFieldset({
  idPrefix,
  legend,
  draft,
  onChange,
}: ContractFieldsetProps) {
  const { t } = useTranslation();
  const input =
    "w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100";
  return (
    <fieldset className="space-y-2 rounded-lg border border-slate-800 p-3">
      <legend className="px-1 text-xs font-semibold text-slate-200">
        {legend}
      </legend>
      <div className="space-y-1">
        <label htmlFor={`${idPrefix}-rule`} className="text-xs text-slate-300">
          {t("shipmentFile.incoterm")}
        </label>
        <select
          id={`${idPrefix}-rule`}
          className={input}
          value={draft.rule}
          onChange={(e) =>
            onChange({ ...draft, rule: e.target.value as IncotermRule | "" })
          }
        >
          <option value="">{t("shipmentFile.noIncoterm")}</option>
          {INCOTERM_RULES.map((rule) => (
            <option key={rule} value={rule}>
              {rule}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1">
        <label htmlFor={`${idPrefix}-place`} className="text-xs text-slate-300">
          {t("shipmentFile.namedPlace")}
        </label>
        <input
          id={`${idPrefix}-place`}
          type="text"
          maxLength={200}
          className={input}
          value={draft.place}
          onChange={(e) => onChange({ ...draft, place: e.target.value })}
        />
      </div>
      <label
        htmlFor={`${idPrefix}-premises`}
        className="flex items-center gap-2 text-xs text-slate-300"
      >
        <input
          id={`${idPrefix}-premises`}
          type="checkbox"
          checked={draft.premises}
          onChange={(e) => onChange({ ...draft, premises: e.target.checked })}
        />
        {t("shipmentFile.trader.sellerPremises")}
      </label>
    </fieldset>
  );
}

// ==== 3. MODAL ====

export interface RoleChangeProps {
  file: ShipmentFileRow;
  onClose: () => void;
}

export function RoleChange({ file, onClose }: RoleChangeProps) {
  const { t } = useTranslation();
  const pushToast = useUiFeedbackStore((s) => s.pushToast);
  const patch = usePatchFile(file.id);
  const [role, setRole] = useState<FileUserRole>(file.userRole);
  const [actingFor, setActingFor] = useState<FilePrincipal | "">(
    file.actingFor ?? "",
  );
  const [sale, setSale] = useState<ContractDraft>(toDraft(fileContract(file)));
  const [purchase, setPurchase] = useState<ContractDraft>(
    toDraft(filePurchaseContract(file)),
  );
  const [error, setError] = useState<string | null>(null);
  const provider = isProviderRole(role);
  const trader = role === "TRADER";

  /** Picking a role re-seeds the contracts: TRADER pre-fills from the previous role. */
  const pickRole = (next: FileUserRole) => {
    setRole(next);
    if (next === "TRADER" && file.userRole !== "TRADER") {
      const pre = prefillContracts(file.userRole, file);
      setSale(toDraft(pre.sale));
      setPurchase(toDraft(pre.purchase));
    } else if (next !== "TRADER" && file.userRole !== "TRADER") {
      setSale(toDraft(fileContract(file)));
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const saleDiff = contractDiff(sale, fileContract(file));
    const purchaseDiff = contractDiff(purchase, filePurchaseContract(file));
    const body: PatchFileInput = {
      role,
      actingFor: provider && actingFor !== "" ? actingFor : null,
      // Sent only when changed: the server re-derives segments and milestones.
      ...("rule" in saleDiff ? { incotermRule: saleDiff.rule } : {}),
      ...("place" in saleDiff ? { incotermNamedPlace: saleDiff.place } : {}),
      ...("premises" in saleDiff
        ? { namedPlaceIsSellerPremises: saleDiff.premises }
        : {}),
      ...(trader
        ? {
            ...("rule" in purchaseDiff
              ? { purchaseIncotermRule: purchaseDiff.rule }
              : {}),
            ...("place" in purchaseDiff
              ? { purchaseIncotermNamedPlace: purchaseDiff.place }
              : {}),
            ...("premises" in purchaseDiff
              ? { purchaseNamedPlaceIsSellerPremises: purchaseDiff.premises }
              : {}),
          }
        : file.userRole === "TRADER"
          ? {
              // Leaving TRADER clears the purchase contract in the same update.
              purchaseIncotermRule: null,
              purchaseIncotermNamedPlace: null,
              purchaseNamedPlaceIsSellerPremises: null,
            }
          : {}),
    };
    setError(null);
    patch.mutate(body, {
      onSuccess: () => {
        pushToast(t("shipmentFile.saved"), "success");
        onClose();
      },
      onError: (err) => {
        const message = t(`shipmentFile.trader.errors.${err.message}`, {
          defaultValue: err.message || t("shipmentFile.error"),
        });
        setError(message);
        pushToast(message, "error");
      },
    });
  };

  const input =
    "w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100";
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="role-change-title"
        onSubmit={submit}
        className="w-full max-w-md space-y-4 rounded-2xl border border-slate-700 bg-slate-900 p-6"
      >
        <h2 id="role-change-title" className="text-lg font-bold text-white">
          {t("shipmentFile.roleAndIncoterm")}
        </h2>
        <div className="space-y-1">
          <label htmlFor="role-change-role" className="text-xs text-slate-300">
            {t("shipmentFile.role")}
          </label>
          <select
            id="role-change-role"
            className={input}
            value={role}
            onChange={(e) => pickRole(e.target.value as FileUserRole)}
          >
            {SELECTABLE_ROLES.map((r) => (
              <option key={r} value={r}>
                {t(`shipmentFile.roles.${r}`)}
              </option>
            ))}
          </select>
        </div>
        {provider && (
          <div className="space-y-1">
            <label
              htmlFor="role-change-acting"
              className="text-xs text-slate-300"
            >
              {t("shipmentFile.actingFor")}
            </label>
            <select
              id="role-change-acting"
              className={input}
              value={actingFor}
              onChange={(e) =>
                setActingFor(e.target.value as FilePrincipal | "")
              }
            >
              <option value="">{t("shipmentFile.principalNone")}</option>
              {PRINCIPALS.map((p) => (
                <option key={p} value={p}>
                  {t(`shipmentFile.roles.${p}`)}
                </option>
              ))}
            </select>
          </div>
        )}
        <ContractFieldset
          idPrefix="role-change-sale"
          legend={
            trader
              ? t("shipmentFile.trader.saleIncoterm")
              : t("shipmentFile.incoterm")
          }
          draft={sale}
          onChange={setSale}
        />
        {trader && (
          <ContractFieldset
            idPrefix="role-change-purchase"
            legend={t("shipmentFile.trader.purchaseIncoterm")}
            draft={purchase}
            onChange={setPurchase}
          />
        )}
        {error && (
          <p role="alert" className="text-xs text-rose-300">
            {error}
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
            disabled={patch.isPending}
            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-500 disabled:opacity-40"
          >
            {t("shipmentFile.save")}
          </button>
        </div>
      </form>
    </div>
  );
}
