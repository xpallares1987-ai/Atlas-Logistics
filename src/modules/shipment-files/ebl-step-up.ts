/**
 * @file ebl-step-up.ts
 * @description WebAuthn step-up for an eBL surrender (ADR 0092, delivery 3).
 * When the tenant policy requires a passkey for eBL release, the caller must
 * sign a fresh `step_up` challenge bound to their user id, the
 * `ebl_surrender` purpose and the document id. Any verification failure
 * answers 403 `EBL_STEP_UP_FAILED`, with no detail on which check failed.
 * @module @atlas/modules/shipment-files/ebl-step-up
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 * @see src/lib/webauthn.ts
 */
import { and, eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import { userPasskeys } from "../../db/schema/index.js";
import {
  consumeChallenge,
  createStepUpOptions,
  resolveWebAuthnRpId,
  verifyAuthenticationResponse,
  type WebAuthnAuthenticationOptions,
} from "../../lib/webauthn.js";
import { getStepUpPolicy } from "../passkeys/step-up-policy.js";
import type { DbTx } from "./file-backfill.service.js";
import { FileDomainError, type FileCaller } from "./shipment-files.schemas.js";

// ============================================================================
// 1. TYPES
// ============================================================================

const PURPOSE = "ebl_surrender" as const;

/** The signed assertion the client sends with a surrender. */
export type EblStepUpInput = {
  credentialId: string;
  challenge: string;
  clientDataJSON: string;
  authenticatorData: string;
  signature: string;
};

export type EblStepUpOptions =
  | { required: false }
  | { required: true; options: WebAuthnAuthenticationOptions };

const failed = (): FileDomainError =>
  new FileDomainError("EBL_STEP_UP_FAILED", 403);

async function requiresStepUp(companyId: string): Promise<boolean> {
  const policy = await getStepUpPolicy(companyId);
  return policy.requirePasskeyForEblRelease;
}

// ============================================================================
// 2. OPTIONS
// ============================================================================

/**
 * Step-up options for surrendering `docId`, or `{ required: false }` when the
 * tenant policy does not ask for one. Throws 409
 * `EBL_PASSKEY_NOT_REGISTERED` when it does and the caller has no passkey.
 */
export async function eblStepUpOptions(
  caller: FileCaller,
  companyId: string,
  docId: string,
  hostname: string,
): Promise<EblStepUpOptions> {
  if (!(await requiresStepUp(companyId))) return { required: false };
  const keys = await db
    .select({ credentialId: userPasskeys.credentialId })
    .from(userPasskeys)
    .where(eq(userPasskeys.userId, caller.userId));
  if (keys.length === 0) {
    throw new FileDomainError("EBL_PASSKEY_NOT_REGISTERED", 409);
  }
  const options = createStepUpOptions(
    resolveWebAuthnRpId(hostname),
    { userId: caller.userId, purpose: PURPOSE, subjectId: docId },
    keys.map((k) => k.credentialId),
  );
  return { required: true, options };
}

// ============================================================================
// 3. VERIFICATION
// ============================================================================

/**
 * Verifies the surrender assertion. Returns null when the policy does not
 * require a step-up; throws 403 `EBL_STEP_UP_REQUIRED` when it does and no
 * assertion came, and 403 `EBL_STEP_UP_FAILED` when the challenge is
 * unknown, spent, of another kind, scope, user or document, the credential
 * is not the caller's, or the signature does not verify. The challenge is
 * consumed before any other check, so it is never usable twice.
 */
export async function verifyEblStepUp(
  caller: FileCaller,
  companyId: string,
  docId: string,
  hostname: string,
  input?: EblStepUpInput,
): Promise<{ passkeyId: string; newCounter: number } | null> {
  if (!(await requiresStepUp(companyId))) return null;
  if (!input) throw new FileDomainError("EBL_STEP_UP_REQUIRED", 403);

  const record = consumeChallenge(input.challenge);
  if (
    !record ||
    record.type !== "step_up" ||
    record.purpose !== PURPOSE ||
    record.subjectId !== docId ||
    record.userId !== caller.userId
  ) {
    throw failed();
  }

  const [passkey] = await db
    .select()
    .from(userPasskeys)
    .where(
      and(
        eq(userPasskeys.credentialId, input.credentialId),
        eq(userPasskeys.userId, caller.userId),
      ),
    )
    .limit(1);
  if (!passkey) throw failed();

  try {
    const { newCounter } = verifyAuthenticationResponse(
      input,
      passkey.publicKey,
      passkey.counter,
      input.challenge,
      resolveWebAuthnRpId(hostname),
    );
    return { passkeyId: passkey.id, newCounter };
  } catch {
    throw failed();
  }
}

/** Records the authenticator counter and last use after a surrender. */
export async function bumpPasskeyCounter(
  tx: DbTx,
  passkeyId: string,
  newCounter: number,
  now: Date,
): Promise<void> {
  await tx
    .update(userPasskeys)
    .set({ counter: newCounter, lastUsedAt: now })
    .where(eq(userPasskeys.id, passkeyId));
}
