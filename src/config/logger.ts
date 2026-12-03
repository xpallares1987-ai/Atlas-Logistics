/**
 * @file logger.ts
 * @description Centralized Pino logger configured for Google Cloud Structured Logging, explicit secret redaction, and local development.
 * @module @atlas/api/config/logger
 * @see {@link docs/adr/0019-centralized-correlation-and-distributed-tracing.md}
 */

import pino from "pino";
import { redactUrlSecrets } from "../lib/redact-url.js";

interface LoggedRequest {
  method?: string;
  url?: string;
  host?: string;
  ip?: string;
  headers?: Record<string, unknown>;
  socket?: { remotePort?: number };
}

// In production (Cloud Run / Container), stdout is captured and
// automatically parsed as Structured JSON logs by Cloud Logging.
export const logger = pino({
  level: process.env.LOG_LEVEL || "info",
  base: undefined,
  redact: {
    paths: [
      "password",
      "*.password",
      "token",
      "*.token",
      "accessToken",
      "refreshToken",
      "apiKey",
      "*.apiKey",
      "secret",
      "*.secret",
      "authorization",
      "req.headers.authorization",
      "req.headers.cookie",
      "headers.authorization",
      "headers.cookie",
      "connectionString",
      "DATABASE_AUTH_TOKEN",
    ],
    censor: "[REDACTED]",
  },
  // Overrides Fastify's default `req` serializer so query-string credentials
  // (e.g. the SSE `?ticket=`) never reach the request log.
  serializers: {
    req(req: LoggedRequest) {
      return {
        method: req.method,
        url: redactUrlSecrets(req.url),
        version: req.headers?.["accept-version"],
        host: req.host,
        remoteAddress: req.ip,
        remotePort: req.socket?.remotePort,
      };
    },
  },
  formatters: {
    level(label, _number) {
      // Map Pino log levels to Google Cloud Logging severity levels
      const gcpSeverity =
        label === "trace" || label === "debug"
          ? "DEBUG"
          : label === "info"
            ? "INFO"
            : label === "warn"
              ? "WARNING"
              : label === "error" || label === "fatal"
                ? "ERROR"
                : "DEFAULT";
      return { severity: gcpSeverity };
    },
  },
});
