/**
 * @file AddressPicker.tsx
 * @description Address-book picker of the leg drawer: a debounced search box and a select of matching addresses, optionally narrowed to one carrier type. The current pick stays listed with its label even when the search no longer matches it.
 * @module @atlas/frontend/components/ShipmentFile/Drawer/AddressPicker
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useAddressOptions } from "../hooks/index";
import { legErrorKey, useDebouncedValue } from "../lib/index";
import type { AddressOption } from "../types/index";

const DEBOUNCE_MS = 300;

/** `"<name>, <city>"` for places, the name alone for carriers. */
export function addressOptionLabel(
  option: AddressOption,
  withCity: boolean,
): string {
  const name = option.tradeName?.trim() || option.companyName;
  return withCity && option.city ? `${name}, ${option.city}` : name;
}

export interface AddressPickerProps {
  /** Unique id prefix for the controls. */
  id: string;
  label: string;
  /** Address type filter (OCA, ACA, RCA); empty for any place. */
  type: string;
  value: string | null;
  valueLabel: string | null;
  onChange: (id: string | null, label: string | null) => void;
}

export function AddressPicker({
  id,
  label,
  type,
  value,
  valueLabel,
  onChange,
}: AddressPickerProps) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const search = useDebouncedValue(text, DEBOUNCE_MS);
  const { data, error } = useAddressOptions(type, search);
  const withCity = type === "";
  const options = (data ?? []).map((o) => ({
    id: o.id,
    label: addressOptionLabel(o, withCity),
  }));
  if (value && !options.some((o) => o.id === value)) {
    options.unshift({ id: value, label: valueLabel ?? value });
  }
  const field =
    "w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100";
  return (
    <fieldset className="space-y-1">
      <legend className="text-xs text-slate-300">{label}</legend>
      <label htmlFor={`${id}-search`} className="sr-only">
        {t("shipmentFile.legs.searchAddress", { field: label })}
      </label>
      <input
        id={`${id}-search`}
        type="search"
        className={field}
        value={text}
        placeholder={t("shipmentFile.legs.searchPlaceholder")}
        onChange={(e) => setText(e.target.value)}
      />
      <label htmlFor={`${id}-select`} className="sr-only">
        {label}
      </label>
      <select
        id={`${id}-select`}
        className={field}
        value={value ?? ""}
        onChange={(e) => {
          const picked = options.find((o) => o.id === e.target.value);
          onChange(picked?.id ?? null, picked?.label ?? null);
        }}
      >
        <option value="">{t("shipmentFile.legs.none")}</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
      {error && (
        <p role="alert" className="text-xs text-red-300">
          {t(legErrorKey(error.message))}
        </p>
      )}
    </fieldset>
  );
}
