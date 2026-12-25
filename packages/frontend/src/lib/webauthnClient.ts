/**
 * @file webauthnClient.ts
 * @description Browser-side WebAuthn helpers: base64url conversion and the passkey assertion a step-up (eBL surrender) sends to the server.
 * @module @atlas/frontend/lib/webauthnClient
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

// ==== 1. BASE64URL ====

export function base64UrlToBuffer(base64Url: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64Url.length % 4)) % 4);
  const base64 = (base64Url + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function bufferToBase64Url(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  const base64 = btoa(binary);
  return base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// ==== 2. STEP-UP ====

/** Server request options of a step-up; ids and challenge are base64url. */
export interface StepUpRequestOptions {
  challenge: string;
  rpId?: string;
  timeout?: number;
  userVerification?: UserVerificationRequirement;
  allowCredentials: { type: "public-key"; id: string }[];
}

/** The assertion a step-up endpoint verifies (server `EblStepUpInput`). */
export interface StepUpAssertion {
  credentialId: string;
  challenge: string;
  clientDataJSON: string;
  authenticatorData: string;
  signature: string;
}

/**
 * Asks the user's authenticator to sign the step-up challenge. A cancelled or
 * timed-out prompt rejects with a DOMException named `NotAllowedError`; an
 * authenticator that answers nothing is reported the same way.
 */
export async function getStepUpAssertion(
  options: StepUpRequestOptions,
): Promise<StepUpAssertion> {
  const credential = (await navigator.credentials.get({
    publicKey: {
      challenge: base64UrlToBuffer(options.challenge),
      rpId: options.rpId,
      timeout: options.timeout,
      userVerification: options.userVerification,
      allowCredentials: options.allowCredentials.map((c) => ({
        type: c.type,
        id: base64UrlToBuffer(c.id),
      })),
    },
  })) as
    (PublicKeyCredential & { response: AuthenticatorAssertionResponse }) | null;
  if (!credential) {
    const cancelled = new Error("The passkey prompt returned no credential");
    cancelled.name = "NotAllowedError";
    throw cancelled;
  }
  return {
    credentialId: credential.id,
    challenge: options.challenge,
    clientDataJSON: bufferToBase64Url(credential.response.clientDataJSON),
    authenticatorData: bufferToBase64Url(credential.response.authenticatorData),
    signature: bufferToBase64Url(credential.response.signature),
  };
}
