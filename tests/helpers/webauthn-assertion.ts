/**
 * @file webauthn-assertion.ts
 * @description Test helper that plays a WebAuthn authenticator: a real P-256
 * key pair whose `sign` builds clientDataJSON, authenticatorData and an ES256
 * signature exactly as a browser assertion would, so server-side verification
 * runs unmocked.
 * @module @atlas/tests/helpers/webauthn-assertion
 * @see src/lib/webauthn.ts
 */
import {
  createHash,
  createSign,
  generateKeyPairSync,
  randomBytes,
} from "node:crypto";

// ============================================================================
// 1. TYPES
// ============================================================================

export interface TestAssertion {
  clientDataJSON: string;
  authenticatorData: string;
  signature: string;
}

export interface TestPasskey {
  credentialId: string;
  publicKeyPem: string;
  sign(
    challenge: string,
    rpId: string,
    origin: string,
    counter: number,
  ): TestAssertion;
}

// ============================================================================
// 2. FACTORY
// ============================================================================

/**
 * A fresh authenticator. `authenticatorData` = SHA-256(rpId) ‖ flags 0x05
 * (user present + verified) ‖ counter (u32 BE); the signature covers
 * authenticatorData ‖ SHA-256(clientDataJSON).
 */
export function makeTestPasskey(): TestPasskey {
  const { privateKey, publicKey } = generateKeyPairSync("ec", {
    namedCurve: "P-256",
  });
  const publicKeyPem = publicKey
    .export({ type: "spki", format: "pem" })
    .toString();
  return {
    credentialId: randomBytes(16).toString("base64url"),
    publicKeyPem,
    sign(challenge, rpId, origin, counter) {
      const clientData = Buffer.from(
        JSON.stringify({ type: "webauthn.get", challenge, origin }),
        "utf8",
      );
      const counterBytes = Buffer.alloc(4);
      counterBytes.writeUInt32BE(counter);
      const authData = Buffer.concat([
        createHash("sha256").update(rpId).digest(),
        Buffer.from([0x05]),
        counterBytes,
      ]);
      const signer = createSign("sha256");
      signer.update(
        Buffer.concat([
          authData,
          createHash("sha256").update(clientData).digest(),
        ]),
      );
      return {
        clientDataJSON: clientData.toString("base64url"),
        authenticatorData: authData.toString("base64url"),
        signature: signer.sign(privateKey).toString("base64url"),
      };
    },
  };
}
