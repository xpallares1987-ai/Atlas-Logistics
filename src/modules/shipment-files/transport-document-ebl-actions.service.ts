/**
 * @file transport-document-ebl-actions.service.ts
 * @description Title actions on the eBL of a shipment file transport document
 * (ADR 0092, delivery 3): endorse to a new holder, surrender to the carrier
 * behind a WebAuthn step-up (which releases the document), and read or verify
 * the ledger chain. Writes run one at a time in this process and re-read the
 * record inside their transaction, so concurrent endorsements chain in order.
 * Kept apart from the eBL issue helpers because it builds on the lifecycle
 * service, which itself uses those helpers.
 * @module @atlas/modules/shipment-files/transport-document-ebl-actions
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 * @see docs/superpowers/plans/2026-12-25-shipment-file-ebl-delivery-3.md
 */
import { eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import {
  mletrTransferableRecords,
  transportDocuments,
} from "../../db/schema/index.js";
import { validateEblStateTransition } from "../../scm/engines/dcsa-ebl-lifecycle.engine.js";
import { eblTransferFor } from "../../scm/engines/transport-documents.engine.js";
import {
  MletrLedgerService,
  type ChainVerificationResult,
} from "../../services/mletr/mletr-ledger.service.js";
import {
  bumpPasskeyCounter,
  eblStepUpOptions,
  verifyEblStepUp,
  type EblStepUpOptions,
} from "./ebl-step-up.js";
import type { DbTx } from "./file-backfill.service.js";
import {
  loadFileForCaller,
  publishFileEvent,
} from "./file-milestones.service.js";
import {
  FileDomainError,
  type EndorseEblBody,
  type FileCaller,
  type SurrenderEblBody,
} from "./shipment-files.schemas.js";
import {
  eblSigner,
  loadEblSummary,
  type EblSummary,
} from "./transport-document-ebl.service.js";
import {
  loadForAction,
  oneAtATime,
  type DocumentAction,
} from "./transport-document-lifecycle.service.js";
import {
  getDocumentView,
  loadDocument,
  recordDocumentMilestone,
  type TransportDocumentView,
} from "./transport-documents.service.js";

// ==== 1. SHARED STEPS ====

/** Ledger options of every file write: inside the caller's transaction. */
const fileWrite = (tx: DbTx) => ({ tx, allowFileManaged: true });

/** A writing transaction, one at a time in this process. */
const write = <T>(body: (tx: DbTx) => Promise<T>): Promise<T> =>
  oneAtATime(() => db.transaction(body));

/** The eBL summary of a loaded action; the action already required one. */
function eblOf(loaded: { ebl: EblSummary | null }): EblSummary {
  if (!loaded.ebl) throw new FileDomainError("EBL_NOT_ENABLED", 409);
  return loaded.ebl;
}

/**
 * Runs a ledger write. The ledger refuses a transfer it does not allow with a
 * plain `Error`; that becomes 409 EBL_TRANSITION_INVALID with its message.
 * Database errors (subclasses of `Error`) pass through unchanged.
 */
async function ledger<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err: unknown) {
    if (
      err instanceof Error &&
      Object.getPrototypeOf(err) === Error.prototype
    ) {
      throw new FileDomainError("EBL_TRANSITION_INVALID", 409, err.message);
    }
    throw err;
  }
}

/** Checks access to an action without writing (before a step-up is spent). */
const precheck = (
  caller: FileCaller,
  fileId: string,
  docId: string,
  action: DocumentAction,
) => db.transaction((tx) => loadForAction(tx, caller, fileId, docId, action));

/** Block metadata: the Atlas user who recorded the transfer for the holder (D2). */
const onBehalfOf = (caller: FileCaller, holder: string) => ({
  recordedBy: caller.userId,
  onBehalfOf: holder,
});

// ==== 2. ENDORSE ====

/**
 * Transfers the title to a new holder. Atlas records the transfer for the
 * current holder (D2): the initiator is the holder, the signer the caller.
 */
export async function endorseEbl(
  caller: FileCaller,
  fileId: string,
  docId: string,
  body: EndorseEblBody,
): Promise<TransportDocumentView> {
  return write(async (tx) => {
    const loaded = await loadForAction(tx, caller, fileId, docId, "endorse");
    const { file, doc } = loaded;
    const ebl = eblOf(loaded);
    const transfer = eblTransferFor(body.toRole);
    const check = validateEblStateTransition(
      ebl.status,
      transfer,
      ebl.currentHolder,
      ebl.currentHolder,
    );
    if (!check.isValid) {
      throw new FileDomainError("EBL_TRANSITION_INVALID", 409, check.error);
    }
    const block = await ledger(() =>
      MletrLedgerService.endorseRecord(
        {
          recordId: ebl.recordId,
          toParty: body.toParty,
          toRole: body.toRole,
          transferType: transfer,
          signerName: eblSigner(caller),
          metadata: onBehalfOf(caller, ebl.currentHolder),
        },
        fileWrite(tx),
      ),
    );
    await publishFileEvent(tx, caller, "file.ebl_endorsed", file, {
      documentId: doc.id,
      number: doc.number,
      recordId: ebl.recordId,
      fromParty: ebl.currentHolder,
      toParty: body.toParty,
      toRole: body.toRole,
      blockNumber: block.newBlockNumber,
    });
    return getDocumentView(tx, file, caller, doc.id);
  });
}

// ==== 3. SURRENDER ====

/**
 * Step-up options for a surrender, after checking the caller may surrender
 * this document. The policy is the one of the file's company.
 */
export async function surrenderEblOptions(
  caller: FileCaller,
  fileId: string,
  docId: string,
  hostname: string,
): Promise<EblStepUpOptions> {
  const { file } = await precheck(caller, fileId, docId, "surrender");
  return eblStepUpOptions(caller, file.companyId, docId, hostname);
}

/**
 * Surrenders the title to the carrier (the record's issuer, D6) and releases
 * the document as of now. The step-up is verified before the transaction;
 * its passkey counter is recorded inside it.
 */
export async function surrenderEbl(
  caller: FileCaller,
  fileId: string,
  docId: string,
  body: SurrenderEblBody,
  hostname: string,
): Promise<TransportDocumentView> {
  const { file: checked } = await precheck(caller, fileId, docId, "surrender");
  const passkey = await verifyEblStepUp(
    caller,
    checked.companyId,
    docId,
    hostname,
    body.stepUp,
  );
  return write(async (tx) => {
    const loaded = await loadForAction(tx, caller, fileId, docId, "surrender");
    const { file, doc } = loaded;
    const ebl = eblOf(loaded);
    const now = new Date();
    if (passkey) {
      await bumpPasskeyCounter(tx, passkey.passkeyId, passkey.newCounter, now);
    }
    const [record] = await tx
      .select({ issuerName: mletrTransferableRecords.issuerName })
      .from(mletrTransferableRecords)
      .where(eq(mletrTransferableRecords.id, ebl.recordId));
    await ledger(() =>
      MletrLedgerService.surrenderRecord(
        ebl.recordId,
        record.issuerName,
        eblSigner(caller),
        body.notes,
        fileWrite(tx),
        onBehalfOf(caller, ebl.currentHolder),
      ),
    );
    await tx
      .update(transportDocuments)
      .set({ status: "RELEASED", releasedAt: now, updatedAt: now })
      .where(eq(transportDocuments.id, doc.id));
    await recordDocumentMilestone(
      tx,
      caller,
      file,
      doc,
      "DOCUMENT_RELEASED",
      now,
      "MANUAL",
    );
    const payload = {
      documentId: doc.id,
      documentType: doc.documentType,
      number: doc.number,
    };
    await publishFileEvent(tx, caller, "file.ebl_surrendered", file, {
      ...payload,
      recordId: ebl.recordId,
      carrierName: record.issuerName,
    });
    await publishFileEvent(tx, caller, "file.document_released", file, payload);
    return getDocumentView(tx, file, caller, doc.id);
  });
}

// ==== 4. READ AND VERIFY ====

/** The record id of a document the caller can read; 409 without one. */
async function recordIdFor(
  tx: DbTx,
  caller: FileCaller,
  fileId: string,
  docId: string,
): Promise<string> {
  const file = await loadFileForCaller(tx, caller, fileId);
  const doc = await loadDocument(tx, file.id, docId);
  const ebl = await loadEblSummary(tx, doc);
  if (!ebl) throw new FileDomainError("EBL_NOT_ENABLED", 409);
  return ebl.recordId;
}

/** The record, its blocks in order and the verification of the chain. */
export async function getEbl(
  caller: FileCaller,
  fileId: string,
  docId: string,
) {
  return db.transaction(async (tx) => {
    const recordId = await recordIdFor(tx, caller, fileId, docId);
    const ledgerView = await MletrLedgerService.getRecordWithLedger(
      recordId,
      tx,
    );
    if (!ledgerView) throw new FileDomainError("EBL_NOT_ENABLED", 409);
    return ledgerView;
  });
}

/** Verifies the hash chain of the document's record from its genesis. */
export async function verifyEbl(
  caller: FileCaller,
  fileId: string,
  docId: string,
): Promise<ChainVerificationResult> {
  return db.transaction(async (tx) => {
    const recordId = await recordIdFor(tx, caller, fileId, docId);
    return MletrLedgerService.verifyChainIntegrity(recordId, tx);
  });
}
