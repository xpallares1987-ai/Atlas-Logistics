/**
 * @file TransportDocument.tsx
 * @description Focus-trapped side drawer that registers a third-party transport document, drafts one Atlas will issue, edits either, or amends an issued Atlas document after a confirmation. Level, type and origin are fixed once created.
 * @module @atlas/frontend/components/ShipmentFile/Drawer/TransportDocument
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useUiFeedbackStore } from "../../../store/useUiFeedbackStore";
import { useForceCapacity } from "../../Consolidation/hooks/useCosting";
import { ForceCapacity } from "../../Consolidation/Modal/ForceCapacity";
import { useDialogFocus } from "../hooks/useDialogFocus";
import { DocumentStatusAction } from "../Modal/DocumentStatusAction";
import {
  useCreateDocument,
  usePatchDocument,
} from "../hooks/useTransportDocuments";
import {
  documentErrorKey,
  documentFormFromView,
  documentFormToAmendBody,
  documentFormToCreateBody,
  documentFormToPatchBody,
  emptyDocumentForm,
  isSeaDocumentType,
  typesForLevel,
  validateDocumentForm,
  type DocumentFormState,
} from "../lib/index";
import {
  TRANSPORT_DOCUMENT_LEVELS,
  type AmendDocumentChanges,
  type FileLeg,
  type FreightTerms,
  type PatchDocumentInput,
  type ReleaseType,
  type TransportDocument,
  type TransportDocumentLevel,
  type TransportDocumentType,
} from "../types/index";
import {
  CargoFields,
  DOCUMENT_CONTROL,
  errorProps,
  Field,
  LegRangeFields,
  PartyFields,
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

export type DocumentDrawerMode = "register" | "draft" | "edit" | "amend";

export interface TransportDocumentDrawerProps {
  fileId: string;
  legs: readonly FileLeg[];
  mode: DocumentDrawerMode;
  /** The document being edited or amended. */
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
  // Amend: the changes waiting for their confirmation.
  const [amendment, setAmendment] = useState<AmendDocumentChanges | null>(null);
  const force = useForceCapacity();
  const { panelRef, initialRef } = useDialogFocus<HTMLFormElement>({
    onClose,
    returnFocusId,
    suspended: amendment !== null || force.prompt !== null,
  });

  // A document Atlas issues gets its number and issue date from the server.
  const byAtlas = doc ? doc.issuedByAtlas : mode === "draft";
  const pending = create.isPending || patch.isPending;
  const sea = isSeaDocumentType(form.documentType);
  const releaseTypes = RELEASE_TYPES.filter(
    (type) => type !== "EBL" || (form.documentType === "MBL" && !byAtlas),
  );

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

  const sendPatch = (body: PatchDocumentInput) =>
    patch.mutate(body, {
      onSuccess: done,
      onError: (err) => {
        if (force.intercept(err, (f) => sendPatch({ ...body, ...f }))) return;
        fail(err);
      },
    });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    const found = validateDocumentForm(form, byAtlas ? "draft" : "register");
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    if (doc && mode === "amend") {
      setAmendment(documentFormToAmendBody(form, doc));
      return;
    }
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
    sendPatch({ docId: doc.id, ...changes });
  };

  const fields = { form, errors, onChange: change };
  return (
    <>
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
          <h2
            id="document-drawer-title"
            className="text-lg font-bold text-white"
          >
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
          {mode === "amend" && <TextField {...fields} name="number" readOnly />}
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
                {...errorProps(
                  "document-releaseType",
                  errorText("releaseType"),
                )}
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
            <TextField
              {...fields}
              name="numberOfOriginals"
              inputMode="numeric"
            />
          )}
          <LegRangeFields {...fields} legs={legs} />
          <PartyFields {...fields} />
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
              {t(
                mode === "amend"
                  ? "shipmentFile.documents.actions.amend"
                  : "shipmentFile.legs.save",
              )}
            </button>
          </div>
        </form>
      </div>
      {force.prompt && (
        <ForceCapacity prompt={force.prompt} onClose={force.close} />
      )}
      {doc && amendment && (
        <DocumentStatusAction
          fileId={fileId}
          doc={doc}
          kind="amend"
          changes={amendment}
          onClose={() => setAmendment(null)}
          onDone={onClose}
        />
      )}
    </>
  );
}
