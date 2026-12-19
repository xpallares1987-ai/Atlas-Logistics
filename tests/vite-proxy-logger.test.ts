/**
 * @file vite-proxy-logger.test.ts
 * @description Unit tests for the frontend Vite logger that drops benign
 * WebSocket proxy disconnect errors while keeping every other error.
 * @module @atlas/tests/vite-proxy-logger
 * @see {@link ../packages/frontend/vite.proxy-logger.ts}
 */
import { describe, expect, it, vi } from "vitest";
import type { Logger } from "vite";
import {
  createProxyQuietLogger,
  isBenignWsProxyError,
} from "../packages/frontend/vite.proxy-logger";

// ==== 1. HELPERS ====

/** Build an Error carrying a Node-style `code`. */
function errnoError(code: string): NodeJS.ErrnoException {
  const err: NodeJS.ErrnoException = new Error(`${code} test`);
  err.code = code;
  return err;
}

/** Minimal Logger stub whose methods are spies. */
function stubLogger(): Logger {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    warnOnce: vi.fn(),
    error: vi.fn(),
    clearScreen: vi.fn(),
    hasErrorLogged: vi.fn(() => false),
    hasWarned: false,
  };
}

// ==== 2. CLASSIFICATION ====

describe("isBenignWsProxyError", () => {
  it("matches ws proxy socket errors with ECONNRESET or EPIPE", () => {
    // Vite colours the prefix, so the message carries ANSI escape codes.
    const msg =
      "\u001b[31mws proxy socket error:\u001b[39m\nError: read ECONNRESET";
    expect(isBenignWsProxyError(msg, errnoError("ECONNRESET"))).toBe(true);
    expect(
      isBenignWsProxyError("ws proxy error:\n...", errnoError("EPIPE")),
    ).toBe(true);
  });

  it("keeps ws proxy errors with other codes, such as a backend that is down", () => {
    expect(
      isBenignWsProxyError("ws proxy error:", errnoError("ECONNREFUSED")),
    ).toBe(false);
    expect(isBenignWsProxyError("ws proxy error:", new Error("no code"))).toBe(
      false,
    );
    expect(isBenignWsProxyError("ws proxy error:", null)).toBe(false);
    expect(isBenignWsProxyError("ws proxy error:")).toBe(false);
  });

  it("keeps non-ws errors even when the code is ECONNRESET", () => {
    expect(
      isBenignWsProxyError(
        "http proxy error: /api/x",
        errnoError("ECONNRESET"),
      ),
    ).toBe(false);
  });
});

// ==== 3. LOGGER WRAPPER ====

describe("createProxyQuietLogger", () => {
  it("drops benign ws proxy disconnects and forwards everything else", () => {
    const base = stubLogger();
    const original = base.error;
    const logger = createProxyQuietLogger(base);

    logger.error("ws proxy socket error:", { error: errnoError("ECONNRESET") });
    expect(original).not.toHaveBeenCalled();

    const refused = { error: errnoError("ECONNREFUSED") };
    logger.error("ws proxy error:", refused);
    logger.error("Build failed");
    expect(original).toHaveBeenCalledTimes(2);
    expect(original).toHaveBeenNthCalledWith(1, "ws proxy error:", refused);
    expect(original).toHaveBeenNthCalledWith(2, "Build failed", undefined);
  });

  it("returns a working logger when no base logger is given", () => {
    const logger = createProxyQuietLogger();
    expect(typeof logger.error).toBe("function");
    expect(typeof logger.info).toBe("function");
  });
});
