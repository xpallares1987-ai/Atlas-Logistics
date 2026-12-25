/**
 * @file ebl-step-up.test.ts
 * @description Tests for the WebAuthn step-up that guards an eBL surrender
 * (ADR 0092, delivery 3). Assertions are signed by a real P-256 test
 * authenticator, so verification runs unmocked; the challenge must be a
 * step-up challenge bound to this user and this document, used once.
 * @module @atlas/modules/shipment-files/ebl-step-up.test
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { db } from "../../db/index.js";
import {
  companies,
  tenantSecurityPolicies,
  userPasskeys,
  users,
} from "../../db/schema/index.js";
import {
  consumeChallenge,
  createAuthenticationOptions,
  resolveWebAuthnRpId,
} from "../../lib/webauthn.js";
import {
  makeTestPasskey,
  type TestPasskey,
} from "../../../tests/helpers/webauthn-assertion.js";
import { FileDomainError, type FileCaller } from "./shipment-files.schemas.js";
import { eblStepUpOptions, verifyEblStepUp } from "./ebl-step-up.js";

// ============================================================================
// 1. FIXTURES
// ============================================================================

const suffix = randomUUID().slice(0, 8);
const HOST = "localhost";
const ORIGIN = "http://localhost:3100";
const companyId = `test_stepup_co_${suffix}`;
const userA = `test_stepup_user_a_${suffix}`;
const userB = `test_stepup_user_b_${suffix}`;
const userNoKey = `test_stepup_user_c_${suffix}`;
const DOC_A = `test_stepup_doc_a_${suffix}`;
const DOC_B = `test_stepup_doc_b_${suffix}`;

let keyA: TestPasskey;
let keyB: TestPasskey;
let passkeyAId: string;

const callerOf = (userId: string): FileCaller => ({
  userId,
  companyId,
  role: "OPERATOR",
  isSuperAdmin: false,
});

async function expectDomainError(
  promise: Promise<unknown>,
  code: string,
  status: number,
): Promise<void> {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(FileDomainError);
  expect((err as FileDomainError).code).toBe(code);
  expect((err as FileDomainError).status).toBe(status);
}

/** Options for `docId` as user A, signed by `key` with `counter`. */
async function signedInput(docId: string, key: TestPasskey, counter = 1) {
  const res = await eblStepUpOptions(callerOf(userA), companyId, docId, HOST);
  if (!res.required) throw new Error("step-up expected");
  const rpId = resolveWebAuthnRpId(HOST);
  return {
    credentialId: key.credentialId,
    challenge: res.options.challenge,
    ...key.sign(res.options.challenge, rpId, ORIGIN, counter),
  };
}

beforeAll(async () => {
  vi.stubEnv("WEBAUTHN_RP_ID", "");
  await db
    .insert(companies)
    .values({ id: companyId, name: `Test StepUp Co ${suffix}` });
  await db.insert(users).values(
    [userA, userB, userNoKey].map((id) => ({
      id,
      companyId,
      email: `${id}@example.test`,
      role: "OPERATOR",
    })),
  );
  keyA = makeTestPasskey();
  keyB = makeTestPasskey();
  passkeyAId = `test_pk_a_${suffix}`;
  await db.insert(userPasskeys).values([
    {
      id: passkeyAId,
      userId: userA,
      credentialId: keyA.credentialId,
      publicKey: keyA.publicKeyPem,
    },
    {
      id: `test_pk_b_${suffix}`,
      userId: userB,
      credentialId: keyB.credentialId,
      publicKey: keyB.publicKeyPem,
    },
  ]);
});

afterAll(async () => {
  vi.unstubAllEnvs();
  const ids = [userA, userB, userNoKey];
  await db.delete(userPasskeys).where(inArray(userPasskeys.userId, ids));
  await db
    .delete(tenantSecurityPolicies)
    .where(eq(tenantSecurityPolicies.companyId, companyId));
  await db.delete(users).where(inArray(users.id, ids));
  await db.delete(companies).where(eq(companies.id, companyId));
});

// ============================================================================
// 2. TESTS
// ============================================================================

describe("eBL surrender step-up", () => {
  it("default policy requires the step-up", async () => {
    await expectDomainError(
      verifyEblStepUp(callerOf(userA), companyId, DOC_A, HOST, undefined),
      "EBL_STEP_UP_REQUIRED",
      403,
    );
  });

  it("valid assertion", async () => {
    const input = await signedInput(DOC_A, keyA);
    const result = await verifyEblStepUp(
      callerOf(userA),
      companyId,
      DOC_A,
      HOST,
      input,
    );
    expect(result).toEqual({ passkeyId: passkeyAId, newCounter: 1 });
  });

  it("replay", async () => {
    const input = await signedInput(DOC_A, keyA);
    await verifyEblStepUp(callerOf(userA), companyId, DOC_A, HOST, input);
    await expectDomainError(
      verifyEblStepUp(callerOf(userA), companyId, DOC_A, HOST, input),
      "EBL_STEP_UP_FAILED",
      403,
    );
  });

  it("other document", async () => {
    const input = await signedInput(DOC_A, keyA);
    await expectDomainError(
      verifyEblStepUp(callerOf(userA), companyId, DOC_B, HOST, input),
      "EBL_STEP_UP_FAILED",
      403,
    );
  });

  it("other user", async () => {
    const input = await signedInput(DOC_A, keyB);
    await expectDomainError(
      verifyEblStepUp(callerOf(userA), companyId, DOC_A, HOST, input),
      "EBL_STEP_UP_FAILED",
      403,
    );
  });

  it("login challenge", async () => {
    const rpId = resolveWebAuthnRpId(HOST);
    const { challenge } = createAuthenticationOptions(rpId, [
      keyA.credentialId,
    ]);
    const input = {
      credentialId: keyA.credentialId,
      challenge,
      ...keyA.sign(challenge, rpId, ORIGIN, 1),
    };
    await expectDomainError(
      verifyEblStepUp(callerOf(userA), companyId, DOC_A, HOST, input),
      "EBL_STEP_UP_FAILED",
      403,
    );
  });

  it("bad signature", async () => {
    const input = await signedInput(DOC_A, keyA);
    const sig = Buffer.from(input.signature, "base64url");
    sig[sig.length - 1] ^= 0xff;
    await expectDomainError(
      verifyEblStepUp(callerOf(userA), companyId, DOC_A, HOST, {
        ...input,
        signature: sig.toString("base64url"),
      }),
      "EBL_STEP_UP_FAILED",
      403,
    );
  });

  it("no passkey", async () => {
    await expectDomainError(
      eblStepUpOptions(callerOf(userNoKey), companyId, DOC_A, HOST),
      "EBL_PASSKEY_NOT_REGISTERED",
      409,
    );
  });

  it("login rejects a step-up challenge", async () => {
    const res = await eblStepUpOptions(callerOf(userA), companyId, DOC_A, HOST);
    if (!res.required) throw new Error("step-up expected");
    const record = consumeChallenge(res.options.challenge);
    expect(record?.type).toBe("step_up");
    expect(record?.type === "login").toBe(false);
  });

  it("policy off", async () => {
    await db.insert(tenantSecurityPolicies).values({
      id: `test_policy_${suffix}`,
      companyId,
      requirePasskeyForEblRelease: false,
    });
    expect(
      await verifyEblStepUp(callerOf(userA), companyId, DOC_A, HOST, undefined),
    ).toBeNull();
    expect(
      await eblStepUpOptions(callerOf(userA), companyId, DOC_A, HOST),
    ).toEqual({ required: false });
  });
});
