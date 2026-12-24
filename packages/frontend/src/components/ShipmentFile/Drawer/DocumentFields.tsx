/**
 * @file DocumentFields.tsx
 * @description Labelled controls of the transport-document drawer and its cargo fieldset (house documents).
 * @module @atlas/frontend/components/ShipmentFile/Drawer/DocumentFields
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import type { InputHTMLAttributes, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { DocumentFormState } from "../lib/index";

export const DOCUMENT_CONTROL =
  "w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100 disabled:opacity-60";

/** The accessibility attributes of a control that may carry an error. */
export function errorProps(id: string, error: string | undefined) {
  return {
    id,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": error ? `${id}-error` : undefined,
  };
}

interface FieldProps {
  id: string;
  label: string;
  /** Translated error text. */
  error?: string;
  children: ReactNode;
}

export function Field({ id, label, error, children }: FieldProps) {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="text-xs text-slate-300">
        {label}
      </label>
      {children}
      {error && (
        <p id={`${id}-error`} className="text-xs text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}

type TextName =
  | "number"
  | "issuedAt"
  | "packages"
  | "packageType"
  | "grossWeightKg"
  | "volumeCbm"
  | "goodsDescription"
  | "marksAndNumbers"
  | "placeOfIssue"
  | "numberOfOriginals";

export interface FieldGroupProps {
  form: DocumentFormState;
  /** Field errors as i18n keys. */
  errors: Record<string, string>;
  onChange: (patch: Partial<DocumentFormState>) => void;
}

type TextFieldProps = FieldGroupProps &
  Omit<InputHTMLAttributes<HTMLInputElement>, "form" | "onChange" | "name"> & {
    name: TextName;
  };

export function TextField({
  name,
  form,
  errors,
  onChange: change,
  type = "text",
  ...rest
}: TextFieldProps) {
  const { t } = useTranslation();
  const id = `document-${name}`;
  const error = errors[name] ? t(errors[name]) : undefined;
  return (
    <Field
      id={id}
      label={t(`shipmentFile.documents.field.${name}`)}
      error={error}
    >
      <input
        {...rest}
        {...errorProps(id, error)}
        type={type}
        className={DOCUMENT_CONTROL}
        value={form[name]}
        onChange={(e) => change({ [name]: e.target.value })}
      />
    </Field>
  );
}

export function CargoFields(props: FieldGroupProps) {
  const { t } = useTranslation();
  const textArea = (name: "goodsDescription" | "marksAndNumbers") => (
    <Field
      id={`document-${name}`}
      label={t(`shipmentFile.documents.field.${name}`)}
    >
      <textarea
        id={`document-${name}`}
        rows={2}
        className={DOCUMENT_CONTROL}
        value={props.form[name]}
        onChange={(e) => props.onChange({ [name]: e.target.value })}
      />
    </Field>
  );
  return (
    <fieldset className="space-y-3 rounded-lg border border-slate-800 p-3">
      <legend className="px-1 text-xs font-semibold text-slate-200">
        {t("shipmentFile.documents.drawer.cargo")}
      </legend>
      <div className="grid grid-cols-2 gap-3">
        <TextField {...props} name="packages" inputMode="numeric" />
        <TextField {...props} name="packageType" />
        <TextField {...props} name="grossWeightKg" inputMode="decimal" />
        <TextField {...props} name="volumeCbm" inputMode="decimal" />
      </div>
      {textArea("goodsDescription")}
      {textArea("marksAndNumbers")}
    </fieldset>
  );
}
