/**
 * @file TransportDocument.tsx
 * @description Focus-trapped side drawer that registers a third-party transport document, drafts one Atlas will issue, or edits either. Level, type and origin are fixed once created.
 * @module @atlas/frontend/components/ShipmentFile/Drawer/TransportDocument
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useUiFeedbackStore } from "../../../store/useUiFeedbackStore";
import { useDialogFocus } from "../hooks/useDialogFocus";
import {
  useCreateDocument,
  usePatchDocument,
} from "../hooks/useTransportDocuments";
import {
  documentErrorKey,
  documentFormFromView,
  documentFormToCreateBody,
  documentFormToPatchBody,
  emptyDocumentForm,
  isSeaDocumentType,
  typesForLevel,
  validateDocumentForm,
  type DocumentFormLabels,
  type DocumentFormState,
} from "../lib/index";
import {
  TRANSPORT_DOCUMENT_LEVELS,
  type FileLeg,
  type FreightTerms,
  type ReleaseType,
  type TransportDocument,
  type TransportDocumentLevel,
  type TransportDocumentType,
} from "../types/index";
import { AddressPicker } from "./AddressPicker";
import {
  CargoFields,
  DOCUMENT_CONTROL,
  errorProps,
  Field,
  TextField,
} from "./DocumentFields";

// ==== 1. CONSTANTS AND FORM RULES ====

const RELEASE_TYPES: readonly ReleaseType[] = [
  "ORIGINAL",
  "TELEX",
  "SEAWAY",
  "EBL",
];
const FREIGHT_TERMS: readonly FreightTerms[] = ["PREPAID", "COLLECT"];
const PARTIES = [
  ["issuer", "issuerAddressId"],
  ["shipper", "shipperAddressId"],
  ["consignee", "consigneeAddressId"],
  ["notify", "notifyAddressId"],
] as const satisfies readonly (readonly [keyof DocumentFormLabels, string])[];
const NO_CARGO = {
  packages: "",
  packageType: "",
  grossWeightKg: "",
  volumeCbm: "",
  goodsDescription: "",
  marksAndNumbers: "",
};

/** The form on another type, without the values that type cannot carry. */
function withType(
  form: DocumentFormState,
  documentType: TransportDocumentType,
): DocumentFormState {
  const keep =
    isSeaDocumentType(documentType) &&
    (form.releaseType !== "EBL" || documentType === "MBL");
  return {
    ...form,
    documentType,
    releaseType: keep ? form.releaseType : null,
    numberOfOriginals:
      keep && form.releaseType === "ORIGINAL" ? form.numberOfOriginals : "",
  };
}

// ==== 2. COMPONENT ====

export type DocumentDrawerMode = "register" | "draft" | "edit";

export interface TransportDocumentDrawerProps {
  fileId: string;
  legs: readonly FileLeg[];
  mode: DocumentDrawerMode;
  /** The document being edited (mode `edit`). */
  doc?: TransportDocument;
  returnFocusId?: string;
  onClose: () => void;
}

export function TransportDocumentDrawer({
  fileId,
  legs,
  mode,
  doc,
  returnFocusId,
  onClose,
}: TransportDocumentDrawerProps) {
  const { t } = useTranslation();
  const pushToast = useUiFeedbackStore((s) => s.pushToast);
  const create = useCreateDocument(fileId);
  const patch = usePatchDocument(fileId);
  const [form, setForm] = useState<DocumentFormState>(() =>
    doc ? documentFormFromView(doc) : emptyDocumentForm("HOUSE"),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const { panelRef, initialRef } = useDialogFocus<HTMLFormElement>({
    onClose,
    returnFocusId,
  });

  // A document Atlas issues gets its number and issue date from the server.
  const byAtlas = doc ? doc.issuedByAtlas : mode === "draft";
  const pending = create.isPending || patch.isPending;
  const sea = isSeaDocumentType(form.documentType);
  const releaseTypes = RELEASE_TYPES.filter(
    (type) => type !== "EBL" || (form.documentType === "MBL" && !byAtlas),
  );
  const ordered = [...legs].sort((a, b) => a.sequence - b.sequence);

  const change = (values: Partial<DocumentFormState>) =>
    setForm((f) => ({ ...f, ...values }));
  const changeLevel = (level: TransportDocumentLevel) =>
    setForm((f) => ({
      ...withType(f, typesForLevel(level)[0]),
      ...(level === "HOUSE" ? {} : NO_CARGO),
      level,
    }));
  const errorText = (name: string) =>
    errors[name] ? t(errors[name]) : undefined;

  const done = () => {
    pushToast(t("shipmentFile.saved"), "success");
    onClose();
  };
  const fail = (err: Error) => setError(t(documentErrorKey(err.message)));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    const found = validateDocumentForm(form, byAtlas ? "draft" : "register");
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    if (!doc) {
      create.mutate(documentFormToCreateBody(form, byAtlas), {
        onSuccess: done,
        onError: fail,
      });
      return;
    }
    const changes = documentFormToPatchBody(form, doc);
    // The server refuses an empty patch.
    if (Object.keys(changes).length === 0) {
      onClose();
      return;
    }
    patch.mutate(
      { docId: doc.id, ...changes },
      { onSuccess: done, onError: fail },
    );
  };

  const fields = { form, errors, onChange: change };
  const legSelect = (name: "fromLegId" | "toLegId") => {
    const id = `document-${name}`;
    const label = name === "fromLegId" ? "fromLeg" : "toLeg";
    return (
      <Field
        id={id}
        label={t(`shipmentFile.documents.field.${label}`)}
        error={errorText(name)}
      >
        <select
          {...errorProps(id, errorText(name))}
          className={DOCUMENT_CONTROL}
          value={form[name] ?? ""}
          onChange={(e) => change({ [name]: e.target.value || null })}
        >
          <option value="">{t("shipmentFile.legs.none")}</option>
          {ordered.map((leg) => (
            <option key={leg.id} value={leg.id}>
              {t("shipmentFile.documents.range.single", {
                sequence: leg.sequence,
                from: leg.fromLabel ?? "?",
                to: leg.toLabel ?? "?",
              })}
            </option>
          ))}
        </select>
      </Field>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60">
      <form
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="document-drawer-title"
        noValidate
        onSubmit={submit}
        className="h-full w-full max-w-md space-y-4 overflow-y-auto border-l border-slate-700 bg-slate-900 p-6"
      >
        <h2 id="document-drawer-title" className="text-lg font-bold text-white">
          {t(`shipmentFile.documents.drawer.${mode}Title`)}
        </h2>
        <div className="grid grid-cols-2 gap-3">
          <Field
            id="document-level"
            label={t("shipmentFile.documents.field.level")}
          >
            <select
              id="document-level"
              ref={(node) => {
                if (!doc) initialRef.current = node;
              }}
              disabled={Boolean(doc)}
              className={DOCUMENT_CONTROL}
              value={form.level}
              onChange={(e) =>
                changeLevel(e.target.value as TransportDocumentLevel)
              }
            >
              {TRANSPORT_DOCUMENT_LEVELS.map((level) => (
                <option key={level} value={level}>
                  {t(`shipmentFile.documents.level.${level}`)}
                </option>
              ))}
            </select>
          </Field>
          <Field
            id="document-type"
            label={t("shipmentFile.documents.field.documentType")}
          >
            <select
              id="document-type"
              disabled={Boolean(doc)}
              className={DOCUMENT_CONTROL}
              value={form.documentType}
              onChange={(e) =>
                setForm((f) =>
                  withType(f, e.target.value as TransportDocumentType),
                )
              }
            >
              {typesForLevel(form.level).map((type) => (
                <option key={type} value={type}>
                  {t(`shipmentFile.documents.type.${type}`)}
                </option>
              ))}
            </select>
          </Field>
        </div>
        {!byAtlas && (
          <div className="grid grid-cols-2 gap-3">
            <TextField {...fields} name="number" />
            <TextField {...fields} name="issuedAt" type="datetime-local" />
          </div>
        )}
        {sea && (
          <Field
            id="document-releaseType"
            label={t("shipmentFile.documents.field.releaseType")}
            error={errorText("releaseType")}
          >
            <select
              {...errorProps("document-releaseType", errorText("releaseType"))}
              className={DOCUMENT_CONTROL}
              value={form.releaseType ?? ""}
              onChange={(e) => {
                const releaseType = (e.target.value ||
                  null) as ReleaseType | null;
                change({
                  releaseType,
                  ...(releaseType === "ORIGINAL"
                    ? {}
                    : { numberOfOriginals: "" }),
                });
              }}
            >
              <option value="">{t("shipmentFile.legs.none")}</option>
              {releaseTypes.map((type) => (
                <option key={type} value={type}>
                  {t(`shipmentFile.documents.releaseType.${type}`)}
                </option>
              ))}
            </select>
          </Field>
        )}
        {form.releaseType === "ORIGINAL" && (
          <TextField {...fields} name="numberOfOriginals" inputMode="numeric" />
        )}
        <div className="grid grid-cols-2 gap-3">
          {legSelect("fromLegId")}
          {legSelect("toLegId")}
        </div>
        <fieldset className="space-y-3 rounded-lg border border-slate-800 p-3">
          <legend className="px-1 text-xs font-semibold text-slate-200">
            {t("shipmentFile.documents.drawer.parties")}
          </legend>
          {PARTIES.map(([party, key]) => (
            <AddressPicker
              key={party}
              id={`document-${party}`}
              label={t(`shipmentFile.documents.field.${party}`)}
              type=""
              value={form[key]}
              valueLabel={form.labels[party]}
              onChange={(id, label) =>
                setForm((f) => ({
                  ...f,
                  [key]: id,
                  labels: { ...f.labels, [party]: label },
                }))
              }
            />
          ))}
        </fieldset>
        {form.level === "HOUSE" && <CargoFields {...fields} />}
        <Field
          id="document-freightTerms"
          label={t("shipmentFile.documents.field.freightTerms")}
        >
          <select
            id="document-freightTerms"
            ref={(node) => {
              // Level and type are disabled on an edit.
              if (doc) initialRef.current = node;
            }}
            className={DOCUMENT_CONTROL}
            value={form.freightTerms ?? ""}
            onChange={(e) =>
              change({
                freightTerms: (e.target.value || null) as FreightTerms | null,
              })
            }
          >
            <option value="">{t("shipmentFile.legs.none")}</option>
            {FREIGHT_TERMS.map((terms) => (
              <option key={terms} value={terms}>
                {t(`shipmentFile.documents.freightTerms.${terms}`)}
              </option>
            ))}
          </select>
        </Field>
        <TextField {...fields} name="placeOfIssue" />
        {error && (
          <p role="alert" className="text-xs text-red-300">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-bold text-slate-300 hover:bg-slate-800"
          >
            {t("shipmentFile.legs.cancel")}
          </button>
          <button
            type="submit"
            disabled={pending}
            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            {t("shipmentFile.legs.save")}
          </button>
        </div>
      </form>
    </div>
  );
}
