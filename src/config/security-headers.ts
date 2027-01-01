/**
 * @file security-headers.ts
 * @description HTTP security headers registration, HTTPS enforcement, and Content Security Policy directives.
 * @module @atlas/api/config/security-headers
 * @see {@link docs/adr/0018-cross-tenant-security-and-jwt-rbac-contracts.md}
 */

import {
  FastifyInstance,
  RawServerBase,
  RawServerDefault,
  RawRequestDefaultExpression,
  RawReplyDefaultExpression,
  FastifyBaseLogger,
  FastifyTypeProvider,
  FastifyTypeProviderDefault,
} from "fastify";
import { logger } from "./logger.js";

/**
 * Security Headers Configuration
 * OWASP-recommended security headers for all responses
 */

export interface SecurityHeadersConfig {
  enableHSTS: boolean;
  enableCSP: boolean;
  enableXFrameOptions: boolean;
  enableXContentTypeOptions: boolean;
  enableReferrerPolicy: boolean;
  enablePermissionsPolicy: boolean;
}

/**
 * Register security headers middleware
 */
export function registerSecurityHeaders<
  RawServer extends RawServerBase = RawServerDefault,
  RawRequest extends RawRequestDefaultExpression<RawServer> =
    RawRequestDefaultExpression<RawServer>,
  RawReply extends RawReplyDefaultExpression<RawServer> =
    RawReplyDefaultExpression<RawServer>,
  Logger extends FastifyBaseLogger = FastifyBaseLogger,
  TypeProvider extends FastifyTypeProvider = FastifyTypeProviderDefault,
>(
  app: FastifyInstance<RawServer, RawRequest, RawReply, Logger, TypeProvider>,
  isProduction: boolean,
): void {
  // HSTS: Force HTTPS for next 1 year
  app.addHook("onSend", async (request, reply, payload) => {
    // Only send HSTS on HTTPS connections
    if (request.protocol === "https" || isProduction) {
      reply.header(
        "Strict-Transport-Security",
        "max-age=31536000; includeSubdomains; preload",
      );
    }

    // X-Content-Type-Options: Prevent MIME type sniffing
    reply.header("X-Content-Type-Options", "nosniff");

    // X-Frame-Options: Clickjacking protection
    reply.header("X-Frame-Options", "DENY");

    // Referrer-Policy: Control referrer information
    reply.header("Referrer-Policy", "strict-origin-when-cross-origin");

    // X-XSS-Protection: XSS filter (legacy, for old browsers)
    reply.header("X-XSS-Protection", "1; mode=block");

    // Remove X-Powered-By header (don't leak tech stack)
    reply.header("X-Powered-By", "");

    // Permissions-Policy: Disable unused features
    reply.header(
      "Permissions-Policy",
      "accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()",
    );

    return payload;
  });

  logger.info("Security headers middleware registered");
}

const HEALTH_PROBE_PATHS = new Set([
  "/health",
  "/healthz",
  "/ready",
  "/readyz",
]);

/** True for the liveness/readiness endpoints, which never carry user data. */
export function isHealthProbePath(url: string): boolean {
  return HEALTH_PROBE_PATHS.has(url.split("?")[0]);
}

/**
 * HTTP to HTTPS redirect middleware (production only)
 */
export function enforceHTTPS<
  RawServer extends RawServerBase = RawServerDefault,
  RawRequest extends RawRequestDefaultExpression<RawServer> =
    RawRequestDefaultExpression<RawServer>,
  RawReply extends RawReplyDefaultExpression<RawServer> =
    RawReplyDefaultExpression<RawServer>,
  Logger extends FastifyBaseLogger = FastifyBaseLogger,
  TypeProvider extends FastifyTypeProvider = FastifyTypeProviderDefault,
>(
  app: FastifyInstance<RawServer, RawRequest, RawReply, Logger, TypeProvider>,
  isProduction: boolean,
): void {
  if (!isProduction) {
    return; // Only enforce in production
  }

  if (process.env.ENFORCE_HTTPS === "false") {
    logger.warn("HTTPS enforcement disabled via ENFORCE_HTTPS=false");
    return;
  }

  app.addHook("onRequest", async (request, reply) => {
    // Container and orchestrator probes call the app directly over plain
    // HTTP; redirecting them would mark a healthy backend as down.
    if (isHealthProbePath(request.url)) return;
    // Check if connection is insecure
    if (request.protocol !== "https") {
      // Validate the Host header to prevent open-redirect / host-header injection
      const rawHost = (request.headers.host || "").trim().toLowerCase();
      const allowedHosts = (process.env.ALLOWED_REDIRECT_HOSTS || "")
        .split(",")
        .map((h) => h.trim().toLowerCase())
        .filter(Boolean);
      const isSafeHostFormat =
        /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::\d{1,5})?$/.test(rawHost);
      const isAllowed =
        isSafeHostFormat &&
        (allowedHosts.length === 0 || allowedHosts.includes(rawHost));
      if (!isAllowed) {
        return reply.code(400).send({ error: "Invalid Host header" });
      }

      // Build HTTPS URL
      const httpsUrl = `https://${rawHost}${request.url}`;

      logger.warn(
        { originalUrl: request.url, redirectUrl: httpsUrl },
        "Redirecting HTTP to HTTPS",
      );

      // Permanent redirect (301 is better for SEO, but 308 preserves method)
      return reply.code(308).redirect(httpsUrl);
    }
  });

  logger.info(
    "HTTPS enforcement enabled - all HTTP traffic redirected to HTTPS",
  );
}

/**
 * Content Security Policy Configuration
 */
export function getCSPDirectives(
  isProduction: boolean,
): Record<string, string[]> {
  if (!isProduction) {
    return {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:", "https:"],
      fontSrc: ["'self'"],
      connectSrc: ["'self'"],
      frameSrc: ["'none'"],
      objectSrc: ["'none'"],
      mediaSrc: ["'none'"],
      childSrc: ["'none'"],
    };
  }

  // Strict CSP for production
  return {
    defaultSrc: ["'self'"],
    // Nonces are added per response by @fastify/helmet (enableCSPNonces).
    scriptSrc: ["'self'"],
    styleSrc: ["'self'"],
    imgSrc: ["'self'", "data:", "https:"],
    fontSrc: ["'self'"],
    connectSrc: ["'self'"],
    frameSrc: ["'none'"],
    objectSrc: ["'none'"],
    mediaSrc: ["'none'"],
    childSrc: ["'none'"],
    upgradeInsecureRequests: [],
  };
}

/**
 * Security headers configuration summary
 */
export function logSecurityConfig(isProduction: boolean): void {
  const config = {
    HTTPS: isProduction ? "Required" : "Optional",
    HSTS: isProduction ? "Enabled (1 year)" : "Disabled",
    CSP: isProduction ? "Strict" : "Permissive",
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    Environment: process.env.NODE_ENV || "unknown",
  };

  logger.info({ config }, "Security headers configured");
}
