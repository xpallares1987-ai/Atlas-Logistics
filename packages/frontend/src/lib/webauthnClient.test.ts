/**
 * @file webauthnClient.test.ts
 * @description Unit tests for the browser WebAuthn helpers: base64url conversion and the step-up assertion mapping.
 * @module @atlas/frontend/lib/webauthnClient.test
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  base64UrlToBuffer,
  bufferToBase64Url,
  getStepUpAssertion,
} from "./webauthnClient";

// ==== 1. BASE64URL ====

describe("base64url helpers", () => {
  it("round-trips bytes that need the url-safe alphabet and no padding", () => {
    const bytes = new Uint8Array([0xfb, 0xff, 0xbf, 0x00, 0x01]);
    const encoded = bufferToBase64Url(bytes);
    expect(encoded).not.toMatch(/[+/=]/);
    expect(Array.from(base64UrlToBuffer(encoded))).toEqual(Array.from(bytes));
  });
});

// ==== 2. STEP-UP ASSERTION ====

describe("getStepUpAssertion", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("asks the authenticator for the challenge and returns the five base64url fields", async () => {
    const bytes = (...b: number[]) => new Uint8Array(b).buffer;
    const get = vi.fn().mockResolvedValue({
      id: "cred_test_1",
      response: {
        clientDataJSON: bytes(1, 2, 3),
        authenticatorData: bytes(4, 5),
        signature: bytes(0xfb, 0xff),
      },
    });
    vi.stubGlobal("navigator", { credentials: { get } });

    const input = await getStepUpAssertion({
      challenge: "AAEC",
      rpId: "localhost",
      timeout: 60000,
      userVerification: "preferred",
      allowCredentials: [{ type: "public-key", id: "AQID" }],
    });

    expect(input).toEqual({
      credentialId: "cred_test_1",
      challenge: "AAEC",
      clientDataJSON: bufferToBase64Url(new Uint8Array([1, 2, 3])),
      authenticatorData: bufferToBase64Url(new Uint8Array([4, 5])),
      signature: "-_8",
    });
    const publicKey = get.mock.calls[0][0].publicKey;
    expect(Array.from(publicKey.challenge)).toEqual([0, 1, 2]);
    expect(Array.from(publicKey.allowCredentials[0].id)).toEqual([1, 2, 3]);
    expect(publicKey.rpId).toBe("localhost");
  });

  it("throws NotAllowedError when the authenticator returns nothing", async () => {
    vi.stubGlobal("navigator", {
      credentials: { get: vi.fn().mockResolvedValue(null) },
    });
    await expect(
      getStepUpAssertion({ challenge: "AAEC", allowCredentials: [] }),
    ).rejects.toMatchObject({ name: "NotAllowedError" });
  });
});
