/**
 * @file instances.test.ts
 * @description Verifies the offline sync API base honours VITE_API_URL from import.meta.env.
 * @module @atlas/shared/instances.test
 * @see ./instances.ts
 */
import { describe, expect, it } from "vitest";
import { resolveSyncApiBase } from "./instances.js";

describe("resolveSyncApiBase", () => {
  const remote = "https://backend.example.ts.net";

  it("uses import.meta.env.VITE_API_URL when process.env is absent (browser build)", () => {
    expect(
      resolveSyncApiBase(
        { VITE_API_URL: remote },
        undefined,
        "https://spa.example.com",
      ),
    ).toBe(remote);
  });

  it("falls back to process.env.VITE_API_URL for Node consumers", () => {
    expect(
      resolveSyncApiBase(undefined, { VITE_API_URL: remote }, undefined),
    ).toBe(remote);
  });

  it("uses the page origin when no API URL is configured", () => {
    expect(resolveSyncApiBase({}, undefined, "https://spa.example.com")).toBe(
      "https://spa.example.com/api",
    );
  });

  it("ignores a blank VITE_API_URL", () => {
    expect(resolveSyncApiBase({ VITE_API_URL: "  " }, {}, undefined)).toBe(
      "http://localhost:3001/api",
    );
  });
});
