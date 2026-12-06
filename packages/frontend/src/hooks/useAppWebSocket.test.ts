import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  resolveWebSocketUrl,
  computeReconnectDelayMs,
  checkBackendHealth,
  resetHealthCheckCache,
  WS_INITIAL_RETRY_DELAY_MS,
  WS_MAX_RETRY_DELAY_MS,
} from "./useAppWebSocket";
import { resolveApiBaseUrl } from "../lib/api";

describe("resolveWebSocketUrl", () => {
  it("should preserve absolute ws:// and wss:// URLs directly", () => {
    expect(resolveWebSocketUrl("ws://broker.atlas.io/live")).toBe(
      "ws://broker.atlas.io/live",
    );
    expect(resolveWebSocketUrl("wss://broker.atlas.io/live")).toBe(
      "wss://broker.atlas.io/live",
    );
  });

  it("should convert http VITE_API_URL to ws", () => {
    const url = resolveWebSocketUrl(
      "/api/dashboard/live",
      "http://api.atlas.local:3001",
    );
    expect(url).toBe("ws://api.atlas.local:3001/api/dashboard/live");
  });

  it("should convert https VITE_API_URL to wss and strip trailing /api or slash", () => {
    expect(
      resolveWebSocketUrl(
        "/api/dashboard/live",
        "https://api.atlas.local:3001",
      ),
    ).toBe("wss://api.atlas.local:3001/api/dashboard/live");

    expect(
      resolveWebSocketUrl(
        "/ws/notifications",
        "https://pc.tailnet.ts.net/api/",
      ),
    ).toBe("wss://pc.tailnet.ts.net/ws/notifications");
  });

  it("should fallback to windowLocation when apiUrl is not defined", () => {
    const url = resolveWebSocketUrl("/ws/notifications", undefined, {
      protocol: "https:",
      host: "atlas.corp.internal",
    });
    expect(url).toBe("wss://atlas.corp.internal/ws/notifications");
  });

  it("should normalize path without leading slash", () => {
    const url = resolveWebSocketUrl("ws/notifications", undefined, {
      protocol: "http:",
      host: "localhost:3100",
    });
    expect(url).toBe("ws://localhost:3100/ws/notifications");
  });
});

describe("resolveApiBaseUrl", () => {
  it("normalizes remote base URLs with trailing slashes or /api suffix", () => {
    expect(resolveApiBaseUrl("https://pc.tailnet.ts.net")).toBe(
      "https://pc.tailnet.ts.net",
    );
    expect(resolveApiBaseUrl("https://pc.tailnet.ts.net/")).toBe(
      "https://pc.tailnet.ts.net",
    );
    expect(resolveApiBaseUrl("https://pc.tailnet.ts.net/api")).toBe(
      "https://pc.tailnet.ts.net",
    );
    expect(resolveApiBaseUrl("https://pc.tailnet.ts.net/api/")).toBe(
      "https://pc.tailnet.ts.net",
    );
  });

  it("never falls back to hardcoded localhost or 127.0.0.1 when empty", () => {
    const base = resolveApiBaseUrl("");
    expect(base).not.toContain("127.0.0.1:3001");
    expect(base).not.toContain("localhost:3001");
  });
});

describe("WebSocket reconnect backoff and health preflight gate", () => {
  const originalNavigator = globalThis.navigator;

  beforeEach(() => {
    resetHealthCheckCache();
  });

  afterEach(() => {
    Object.defineProperty(globalThis, "navigator", {
      value: originalNavigator,
      configurable: true,
    });
    resetHealthCheckCache();
  });

  it("applies capped exponential backoff delays", () => {
    expect(computeReconnectDelayMs(1)).toBe(WS_INITIAL_RETRY_DELAY_MS);
    expect(computeReconnectDelayMs(2)).toBe(4000);
    expect(computeReconnectDelayMs(3)).toBe(8000);
    expect(computeReconnectDelayMs(4)).toBe(16000);
    expect(computeReconnectDelayMs(5)).toBe(32000);
    expect(computeReconnectDelayMs(6)).toBe(WS_MAX_RETRY_DELAY_MS);
    expect(computeReconnectDelayMs(10)).toBe(WS_MAX_RETRY_DELAY_MS);
  });

  it("pauses health probe cleanly without network call when navigator.onLine is false", async () => {
    Object.defineProperty(globalThis, "navigator", {
      value: { onLine: false },
      configurable: true,
    });
    const fetchMock = vi.fn();

    const healthy = await checkBackendHealth("https://api.test/api/health", {
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(healthy).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns false when health check fails or rejects and caches briefly", async () => {
    Object.defineProperty(globalThis, "navigator", {
      value: { onLine: true },
      configurable: true,
    });
    const fetchMock = vi.fn().mockRejectedValue(new Error("ECONNREFUSED"));

    const first = await checkBackendHealth("https://api.test/api/health", {
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    const second = await checkBackendHealth("https://api.test/api/health", {
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(first).toBe(false);
    expect(second).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("returns true on 200 OK and supports bypassCache probe", async () => {
    Object.defineProperty(globalThis, "navigator", {
      value: { onLine: true },
      configurable: true,
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValueOnce({ ok: true, status: 200 });

    const down = await checkBackendHealth("https://api.test/api/health", {
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(down).toBe(false);

    const recovered = await checkBackendHealth("https://api.test/api/health", {
      bypassCache: true,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(recovered).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
