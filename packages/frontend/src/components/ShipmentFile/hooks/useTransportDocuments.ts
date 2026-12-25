/**
 * @file useTransportDocuments.ts
 * @description TanStack Query hooks and the PDF download for the transport documents of one shipment file, and the eBL ledger, endorse, surrender (with passkey step-up) and verify calls. The documents are read from the file aggregate.
 * @module @atlas/frontend/components/ShipmentFile/hooks/useTransportDocuments
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { useMutation } from "@tanstack/react-query";
import {
  apiFetch,
  resolveApiUrl,
  useApiMutation,
  useApiQuery,
} from "../../../hooks/useApiQuery";
import { authFetch } from "../../../lib/api";
import { triggerBlobDownload } from "../../../lib/download";
import {
  getStepUpAssertion,
  type StepUpRequestOptions,
} from "../../../lib/webauthnClient";
import { useInvalidateFile } from "./useShipmentFile";
import type {
  AmendDocumentInput,
  CreateDocumentInput,
  EblChainVerification,
  EblLedger,
  EndorseEblInput,
  IssuePreview,
  PatchDocumentInput,
  ReleaseDocumentInput,
  SurrenderEblInput,
  TransportDocument,
  VoidDocumentInput,
} from "../types/index";

// ==== 1. PATHS ====

const documentsPath = (fileId: string) =>
  `/files/${encodeURIComponent(fileId)}/documents`;

const documentPath = (fileId: string, docId: string) =>
  `${documentsPath(fileId)}/${encodeURIComponent(docId)}`;

// ==== 2. QUERIES ====

/**
 * The number an issue would take now. Always refetched, because another issue
 * moves the series; fetched only while `enabled`.
 */
export function useIssuePreview(
  fileId: string,
  docId: string,
  enabled: boolean,
) {
  return useApiQuery<IssuePreview>(
    ["/api/files", fileId, "documents", docId, "issue-preview"],
    enabled ? `${documentPath(fileId, docId)}/issue-preview` : "",
    { retry: false, staleTime: 0, gcTime: 0 },
  );
}

// ==== 3. MUTATIONS ====

/** `POST /files/:id/documents`: register, or draft one Atlas will issue. */
export function useCreateDocument(fileId: string) {
  const invalidate = useInvalidateFile(fileId);
  return useApiMutation<TransportDocument, CreateDocumentInput>(
    documentsPath(fileId),
    "POST",
    { onSuccess: invalidate },
  );
}

/** `PATCH /files/:id/documents/:docId`; the id travels in the variables. */
export function usePatchDocument(fileId: string) {
  const invalidate = useInvalidateFile(fileId);
  return useMutation<TransportDocument, Error, PatchDocumentInput>({
    mutationFn: ({ docId, ...body }) =>
      apiFetch<TransportDocument>(documentPath(fileId, docId), {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    onSuccess: invalidate,
  });
}

/** `POST …/issue` with the document id as the variable. */
export function useIssueDocument(fileId: string) {
  const invalidate = useInvalidateFile(fileId);
  return useMutation<TransportDocument, Error, string>({
    mutationFn: (docId) =>
      apiFetch<TransportDocument>(
        `${documentPath(fileId, docId)}/issue`,
        // Fastify rejects an empty JSON body.
        { method: "POST", body: "{}" },
      ),
    onSuccess: invalidate,
  });
}

/** `POST …/amend` with the changed fields; none seals the same content again. */
export function useAmendDocument(fileId: string) {
  const invalidate = useInvalidateFile(fileId);
  return useMutation<TransportDocument, Error, AmendDocumentInput>({
    mutationFn: ({ docId, ...body }) =>
      apiFetch<TransportDocument>(`${documentPath(fileId, docId)}/amend`, {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: invalidate,
  });
}

export function useReleaseDocument(fileId: string) {
  const invalidate = useInvalidateFile(fileId);
  return useMutation<TransportDocument, Error, ReleaseDocumentInput>({
    mutationFn: ({ docId, ...body }) =>
      apiFetch<TransportDocument>(`${documentPath(fileId, docId)}/release`, {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: invalidate,
  });
}

export function useVoidDocument(fileId: string) {
  const invalidate = useInvalidateFile(fileId);
  return useMutation<TransportDocument, Error, VoidDocumentInput>({
    mutationFn: ({ docId, ...body }) =>
      apiFetch<TransportDocument>(`${documentPath(fileId, docId)}/void`, {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: invalidate,
  });
}

// ==== 4. eBL ====

const eblPath = (fileId: string, docId: string) =>
  `${documentPath(fileId, docId)}/ebl`;

/** The eBL record and its ledger blocks; fetched only while `enabled`. */
export function useEbl(fileId: string, docId: string, enabled = true) {
  return useApiQuery<EblLedger>(
    ["/api/files", fileId, "documents", docId, "ebl"],
    enabled ? eblPath(fileId, docId) : "",
  );
}

/** `POST …/ebl/endorse`: hands the eBL to a new holder. */
export function useEndorseEbl(fileId: string) {
  const invalidate = useInvalidateFile(fileId);
  return useMutation<TransportDocument, Error, EndorseEblInput>({
    mutationFn: ({ docId, ...body }) =>
      apiFetch<TransportDocument>(`${eblPath(fileId, docId)}/endorse`, {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: invalidate,
  });
}

type SurrenderOptions =
  { required: false } | { required: true; options: StepUpRequestOptions };

/**
 * Surrenders the eBL: asks the server whether a passkey step-up is required,
 * signs its challenge when it is, then surrenders. A cancelled passkey prompt
 * rejects with `NotAllowedError` and sends nothing.
 */
export function useSurrenderEbl(fileId: string) {
  const invalidate = useInvalidateFile(fileId);
  return useMutation<TransportDocument, Error, SurrenderEblInput>({
    mutationFn: async ({ docId, notes }) => {
      const path = `${eblPath(fileId, docId)}/surrender`;
      const stepUp = await apiFetch<SurrenderOptions>(`${path}/options`, {
        method: "POST",
        body: "{}",
      });
      const assertion = stepUp.required
        ? await getStepUpAssertion(stepUp.options)
        : undefined;
      return apiFetch<TransportDocument>(path, {
        method: "POST",
        body: JSON.stringify({
          ...(notes ? { notes } : {}),
          ...(assertion ? { stepUp: assertion } : {}),
        }),
      });
    },
    onSuccess: invalidate,
  });
}

/** `POST …/ebl/verify` with the document id as the variable. */
export function useVerifyEbl(fileId: string) {
  return useMutation<EblChainVerification, Error, string>({
    mutationFn: (docId) =>
      apiFetch<EblChainVerification>(`${eblPath(fileId, docId)}/verify`, {
        method: "POST",
        body: "{}",
      }),
  });
}

// ==== 5. PDF ====

/**
 * Downloads the PDF of a document Atlas issued. Throws an Error carrying the
 * server's error code, as the mutations do.
 */
export async function downloadDocumentPdf(
  fileId: string,
  docId: string,
  filename: string,
): Promise<void> {
  const res = await authFetch(
    resolveApiUrl(`${documentPath(fileId, docId)}/pdf`),
  );
  if (!res.ok) {
    const error = await res.json().catch(() => ({ message: res.statusText }));
    throw new Error(error.message || error.error || `API error: ${res.status}`);
  }
  triggerBlobDownload(await res.blob(), filename);
}
