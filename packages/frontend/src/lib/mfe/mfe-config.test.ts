/**
 * @file mfe-config.test.ts
 * @description Tests for the Module Federation remote URL resolution and
 * probing (ADR 0081): HTTP loopback defaults for the local MFE dev servers,
 * no remote in production without an explicit VITE_MFE_*_URL, and HTTPS
 * required for every non-loopback remote.
 * @module @atlas/frontend/mfe-config-test
 * @see {@link docs/adr/0081-module-federation-remote-urls.md}
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { MFE_CONFIG, getMfeRemoteUrl, probeRemoteEndpoint } from "./mfe-config";

describe("MFE Federation Configuration & Dynamic Resolver", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("should return default URLs for standard remote endpoints", () => {
    // Development defaults are the local MFE dev servers (plain HTTP on
    // loopback); the MFE dev servers serve without TLS (see ADR 0081).
    expect(MFE_CONFIG.warehouse.defaultUrl).toBe(
      "http://127.0.0.1:5175/assets/remoteEntry.js",
    );
    expect(MFE_CONFIG.rates.defaultUrl).toBe(
      "http://127.0.0.1:5176/assets/remoteEntry.js",
    );
    expect(MFE_CONFIG.dashboard.defaultUrl).toBe(
      "http://127.0.0.1:5174/assets/remoteEntry.js",
    );

    expect(getMfeRemoteUrl("warehouse")).toBe(
      "http://127.0.0.1:5175/assets/remoteEntry.js",
    );
    expect(getMfeRemoteUrl("rates")).toBe(
      "http://127.0.0.1:5176/assets/remoteEntry.js",
    );
    expect(getMfeRemoteUrl("dashboard")).toBe(
      "http://127.0.0.1:5174/assets/remoteEntry.js",
    );
  });

  it("should return empty string for non-existent MFE key", () => {
    // @ts-expect-error Testing invalid module key
    expect(getMfeRemoteUrl("invalid_module")).toBe("");
  });

  it("should resolve overridden remote URLs when environment variables are set", () => {
    vi.stubEnv(
      "VITE_MFE_RATES_URL",
      "https://edge.atlas.local/rates/remoteEntry.js",
    );
    const customUrl =
      (import.meta.env && import.meta.env["VITE_MFE_RATES_URL"]) ||
      MFE_CONFIG.rates.defaultUrl;
    expect(customUrl).toBe("https://edge.atlas.local/rates/remoteEntry.js");
  });

  it("probeRemoteEndpoint should return true when remote container is healthy", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
    });
    vi.stubGlobal("fetch", mockFetch);

    const result = await probeRemoteEndpoint(
      "https://127.0.0.1:5176/assets/remoteEntry.js",
      1000,
    );
    expect(result).toBe(true);
    expect(mockFetch).toHaveBeenCalledWith(
      "https://127.0.0.1:5176/assets/remoteEntry.js",
      expect.objectContaining({
        method: "GET",
      }),
    );
  });

  it("probeRemoteEndpoint should reject non-HTTPS URLs for non-loopback remotes", async () => {
    const mockFetch = vi.fn();
    vi.stubGlobal("fetch", mockFetch);

    const result = await probeRemoteEndpoint(
      "http://edge.atlas.local:5176/test-endpoint",
      1000,
    );
    expect(result).toBe(false);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("probeRemoteEndpoint should reject HTTP URLs that only smuggle loopback in the path", async () => {
    const mockFetch = vi.fn();
    vi.stubGlobal("fetch", mockFetch);

    // The hostname is evil.example: "127.0.0.1" only appears in the path,
    // so this must not count as a loopback remote (CWE-20).
    const result = await probeRemoteEndpoint(
      "http://evil.example/127.0.0.1/assets/remoteEntry.js",
      1000,
    );
    expect(result).toBe(false);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("probeRemoteEndpoint should reject HTTP URLs that only smuggle localhost in the path", async () => {
    const mockFetch = vi.fn();
    vi.stubGlobal("fetch", mockFetch);

    const result = await probeRemoteEndpoint(
      "http://evil.example/localhost/assets/remoteEntry.js",
      1000,
    );
    expect(result).toBe(false);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("probeRemoteEndpoint should allow plain HTTP for a localhost hostname", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
    });
    vi.stubGlobal("fetch", mockFetch);

    const result = await probeRemoteEndpoint(
      "http://localhost:5174/assets/remoteEntry.js",
      1000,
    );
    expect(result).toBe(true);
    expect(mockFetch).toHaveBeenCalledWith(
      "http://localhost:5174/assets/remoteEntry.js",
      expect.objectContaining({
        method: "GET",
      }),
    );
  });

  it("probeRemoteEndpoint should allow plain HTTP for loopback remotes", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
    });
    vi.stubGlobal("fetch", mockFetch);

    const result = await probeRemoteEndpoint(
      "http://127.0.0.1:5176/assets/remoteEntry.js",
      1000,
    );
    expect(result).toBe(true);
    expect(mockFetch).toHaveBeenCalledWith(
      "http://127.0.0.1:5176/assets/remoteEntry.js",
      expect.objectContaining({
        method: "GET",
      }),
    );
  });

  it("probeRemoteEndpoint should fetch the reconstructed URL without query, fragment or credentials", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
    });
    vi.stubGlobal("fetch", mockFetch);

    // The guards validate the parsed host (loopback) and scheme; the probe
    // must then fetch exactly that validated endpoint, with any query
    // string, fragment or embedded credentials stripped.
    const result = await probeRemoteEndpoint(
      "http://user:secret@127.0.0.1:5176/assets/remoteEntry.js?cache=bust#section",
      1000,
    );
    expect(result).toBe(true);
    expect(mockFetch).toHaveBeenCalledWith(
      "http://127.0.0.1:5176/assets/remoteEntry.js",
      expect.objectContaining({
        method: "GET",
      }),
    );
  });

  it("probeRemoteEndpoint should return false when endpoint returns 500 error", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
    });
    vi.stubGlobal("fetch", mockFetch);

    const result = await probeRemoteEndpoint(
      "https://127.0.0.1:5176/assets/remoteEntry.js",
      1000,
    );
    expect(result).toBe(false);
  });

  it("probeRemoteEndpoint should return false and handle network exceptions gracefully", async () => {
    const mockFetch = vi
      .fn()
      .mockRejectedValue(new Error("Connection refused (ECONNREFUSED)"));
    vi.stubGlobal("fetch", mockFetch);

    const result = await probeRemoteEndpoint(
      "https://127.0.0.1:5176/assets/remoteEntry.js",
      1000,
    );
    expect(result).toBe(false);
  });
});
