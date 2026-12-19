/**
 * @file vite.proxy-logger.ts
 * @description Vite custom logger that drops benign WebSocket proxy socket
 * errors (ECONNRESET / EPIPE) raised when a client closes `/ws/*` abruptly,
 * for example when Playwright closes a page mid-connection.
 * @module @atlas/frontend/vite-proxy-logger
 * @see {@link https://vite.dev/config/shared-options#customlogger}
 */
import { createLogger, type Logger } from "vite";

// ==== 1. CLASSIFICATION ====

/** Socket error codes that only mean "the peer went away". */
const BENIGN_SOCKET_CODES: ReadonlySet<string> = new Set([
  "ECONNRESET",
  "EPIPE",
]);

/**
 * Tell whether a Vite error log line is a benign WebSocket proxy disconnect.
 *
 * Vite registers its own `error` listeners on the proxy after the user
 * `configure` hook runs, so a `configure` handler cannot silence them; the
 * logger is the only place to filter these lines.
 *
 * @param msg - The formatted log message (may contain ANSI colour codes).
 * @param error - The error Vite attaches to the log options, if any (an
 *   `Error` or a `RolldownError`).
 * @returns `true` only for `ws proxy` messages whose error code is benign.
 */
export function isBenignWsProxyError(msg: string, error?: unknown): boolean {
  if (!msg.includes("ws proxy")) return false;
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? error.code
      : undefined;
  return typeof code === "string" && BENIGN_SOCKET_CODES.has(code);
}

// ==== 2. LOGGER FACTORY ====

/**
 * Build a Vite logger that forwards everything except benign WebSocket proxy
 * disconnects. Every other error, including real `ws proxy` failures such as
 * ECONNREFUSED when the backend is down, is still logged.
 *
 * @param base - Logger to wrap; defaults to Vite's standard logger.
 * @returns The same logger instance with a filtering `error` method.
 */
export function createProxyQuietLogger(base: Logger = createLogger()): Logger {
  const forwardError = base.error.bind(base);
  base.error = (msg, options) => {
    if (isBenignWsProxyError(msg, options?.error)) return;
    forwardError(msg, options);
  };
  return base;
}
