import Fastify, { FastifyPluginAsync } from "fastify";
import fs from "fs";
import path from "path";
import fastifyCors from "@fastify/cors";
import fastifyHelmet from "@fastify/helmet";
import fastifyRateLimit from "@fastify/rate-limit";
import fastifyCookie from "@fastify/cookie";
import fastifyJwt from "@fastify/jwt";
import fastifyRedis from "@fastify/redis";
import fastifyWebsocket from "@fastify/websocket";
import fastifyMultipart from "@fastify/multipart";
import swagger from "@fastify/swagger";
import swaggerUI from "@fastify/swagger-ui";
import metrics from "fastify-metrics";
import { redis, USE_MOCK } from "./config/redis.js";
import * as dbModule from "./db/index.js";
import { stopBackupScheduler } from "./cron/backup-scheduler.js"; // start cron scheduler
import { logger } from "./config/logger.js";
import { authMiddleware } from "./middleware/auth.js";
import {
  requiresGlobalApiAuth,
  isTicketAuthStreamRoute,
  normalizeRequestPathname,
} from "./middleware/public-routes.js";
import { createStreamAuthGuard } from "./middleware/stream-auth.js";
import { createCsrfOriginGuard } from "./middleware/csrf-origin.js";
import { createOriginSecretGuard } from "./middleware/origin-secret.js";
import { routeRbacPlugin } from "./middleware/route-rbac.js";
import { isMetricsRequestAllowed } from "./middleware/metrics-access.js";
import { sanitizeServerErrorsHook } from "./middleware/error-sanitizer.js";
import { correlationIdPlugin } from "./middleware/correlation-id.js";
import { stationContextHook } from "./middleware/station-context.js";
import { registerAllRoutes } from "./routes/index.js";
import { tenancyPlugin } from "./lib/tenancy/index.js";
import { tenantGuardPlugin } from "./lib/tenancy/tenant-guard.js";
import {
  registerSecurityHeaders,
  enforceHTTPS,
  logSecurityConfig,
} from "./config/security-headers.js";
import { getJWTConfig } from "./config/jwt.js";
import {
  isEncryptedEnvelope,
  decryptPayloadEnvelope,
  encryptPayloadEnvelope,
} from "@atlas/shared";
import { startSpan } from "./observability/tracer.js";
import { redactUrlSecrets } from "./lib/redact-url.js";
import { Span, SpanStatusCode } from "@opentelemetry/api";
import {
  buildRateLimitOptions,
  resolveCookieSecret,
  resolveTrustProxyConfig,
} from "./config/env.js";

const trustProxy = resolveTrustProxyConfig(process.env.TRUST_PROXY);
const app = Fastify({ loggerInstance: logger, trustProxy });

declare module "fastify" {
  interface FastifyRequest {
    wasPayloadEncrypted?: boolean;
    otelSpan?: Span;
    /** The JSON body exactly as received, for webhook HMAC verification. */
    rawBody?: string;
  }
}

// OpenTelemetry Distributed Tracing: Inbound Request Lifecycle Spans
app.addHook("onRequest", async (request, _reply) => {
  const span = startSpan("http.request", {
    "http.method": request.method,
    "http.url": redactUrlSecrets(request.url),
    "http.client_ip": request.ip,
    "http.user_agent": (request.headers["user-agent"] as string) || "unknown",
  });
  request.otelSpan = span;
});

app.addHook("onError", async (request, _reply, error) => {
  const span = request.otelSpan;
  if (span) {
    span.recordException(error);
    span.setStatus({
      code: SpanStatusCode.ERROR,
      message: error?.message || String(error),
    });
  }
});

app.addHook("onResponse", async (request, reply) => {
  const span = request.otelSpan;
  if (span) {
    span.setAttribute("http.status_code", reply.statusCode);
    if (request.id) {
      span.setAttribute("correlation_id", String(request.id));
    }
    if (request.stationContext?.stationId) {
      span.setAttribute("station.id", request.stationContext.stationId);
    }
    if (reply.statusCode >= 500) {
      span.setStatus({
        code: SpanStatusCode.ERROR,
        message: `HTTP ${reply.statusCode}`,
      });
    } else {
      span.setStatus({ code: SpanStatusCode.OK });
    }
    span.end();
  }
});

// Global Station Context Resolution (Enterprise Matrix Forwarding)
app.addHook("onRequest", stationContextHook);

// Automated Inbound Transaction Decryption (E2EE Zero-Knowledge Envelope)
app.addHook("preValidation", async (request, reply) => {
  if (request.body && isEncryptedEnvelope(request.body)) {
    try {
      const decrypted = await decryptPayloadEnvelope(request.body);
      request.body = decrypted;
      request.wasPayloadEncrypted = true;
    } catch {
      return reply.code(400).send({
        statusCode: 400,
        error: "Bad Request",
        message:
          "Failed to decrypt incoming transaction envelope (corrupted payload or invalid signature).",
      });
    }
  }
});

// Production: never leak SQL, stack traces or driver messages in 5xx bodies.
// Registered before the outbound encryption hook so it sees plaintext JSON.
if (process.env.NODE_ENV === "production") {
  app.addHook("onSend", sanitizeServerErrorsHook);
}

// Automated Outbound Transaction Encryption (E2EE Zero-Knowledge Envelope) — Fail-Closed
app.addHook("onSend", async (request, reply, payload) => {
  const wantsEncryption =
    request.headers["x-atlas-encrypted-payload"] === "true" ||
    request.wasPayloadEncrypted === true;

  if (!wantsEncryption) {
    return payload;
  }

  if (typeof payload === "string") {
    const contentType = reply.getHeader("content-type");
    const isJson =
      typeof contentType === "string" &&
      contentType.includes("application/json");
    if (!isJson) {
      return payload;
    }
    try {
      const parsed = JSON.parse(payload);
      if (isEncryptedEnvelope(parsed)) {
        reply.header("X-Atlas-Encrypted-Payload", "true");
        return payload;
      }
      const encryptedEnvelope = await encryptPayloadEnvelope(parsed);
      reply.header("X-Atlas-Encrypted-Payload", "true");
      return JSON.stringify(encryptedEnvelope);
    } catch (err) {
      request.log.error(
        { err },
        "Fail-closed: Outbound E2EE payload encryption failed; suppressing plaintext response",
      );
      reply.code(500);
      reply.header("content-type", "application/json; charset=utf-8");
      return JSON.stringify({
        statusCode: 500,
        error: "Internal Server Error",
        message: "Failed to encrypt outbound response envelope.",
      });
    }
  }

  return payload;
});

// Gracefully handle empty application/json payloads without throwing 400 FST_ERR_CTP_EMPTY_JSON_BODY.
// Non-empty bodies go through Fastify's own JSON parser, which rejects
// `__proto__` and `constructor.prototype` keys (prototype poisoning).
const defaultJsonParser = app.getDefaultJsonParser("error", "error");
app.addContentTypeParser(
  "application/json",
  { parseAs: "string" },
  (req, body: string, done) => {
    req.rawBody = body;
    if (!body || body.trim() === "") {
      done(null, {});
      return;
    }
    defaultJsonParser(req, body, done);
  },
);

// Correlation ID middleware for distributed tracing
app.register(correlationIdPlugin);

// Security: Register security headers middleware
const isProduction = process.env.NODE_ENV === "production";
registerSecurityHeaders(app, isProduction);
logSecurityConfig(isProduction);

// Security Middlewares
app.register(fastifyHelmet, {
  enableCSPNonces: isProduction,
  contentSecurityPolicy: isProduction
    ? {
        directives: {
          defaultSrc: ["'self'"],
          // enableCSPNonces appends a fresh per-response nonce to both.
          scriptSrc: ["'self'"],
          styleSrc: ["'self'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          frameAncestors: ["'none'"],
          upgradeInsecureRequests: [],
        },
      }
    : false,
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: { policy: "cross-origin" },
  hsts: {
    maxAge: 31536000,
    includeSubDomains: true,
    preload: true,
  },
  xContentTypeOptions: true,
  xFrameOptions: { action: "deny" },
  referrerPolicy: { policy: "strict-origin-when-cross-origin" },
});

// Configure Redis (Using shared client when real Redis is active)
if (!USE_MOCK) {
  app.register(fastifyRedis, {
    client: redis,
    closeClient: false, // don't let fastify close the shared client
  });
}

// Configure WebSockets
app.register(fastifyWebsocket, {
  options: { maxPayload: 1048576 },
});

// Configure Multipart
app.register(fastifyMultipart, {
  attachFieldsToBody: true,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
});

/**
 * Validate and parse CORS origin whitelist from environment.
 * Returns default list if not configured, validates against wildcards.
 */
function parseAndValidateCorsOrigins(): string[] {
  const defaultOrigins = [
    "http://localhost:3000",
    "http://localhost:5173",
    "http://localhost:3100",
    "http://127.0.0.1:3100",
  ];
  if (!process.env.CORS_ORIGIN) {
    return defaultOrigins;
  }

  const configured = process.env.CORS_ORIGIN.split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  // Reject dangerous patterns
  const dangerous = configured.filter(
    (origin) => origin === "*" || origin.includes("*") || origin === "",
  );
  if (dangerous.length > 0) {
    logger.warn(
      { rejected: dangerous },
      "CORS_ORIGIN contains wildcard or empty values. Rejecting for security.",
    );
  }

  // Validate URL format (basic check)
  const validOrigins = configured.filter((origin) => {
    if (dangerous.includes(origin)) return false;
    try {
      new URL(origin);
      return true;
    } catch {
      logger.warn(
        { origin },
        "CORS_ORIGIN entry is not a valid URL. Rejecting.",
      );
      return false;
    }
  });

  return validOrigins;
}

const corsAllowlist = parseAndValidateCorsOrigins();

app.register(fastifyCors, {
  origin: (origin, cb) => {
    // Allow requests with no origin (mobile apps, curl, SSE)
    if (!origin) return cb(null, true);
    if (corsAllowlist.includes(origin)) {
      return cb(null, true);
    }
    cb(null, false);
  },
  credentials: true,
});

// Fix rate limit operator precedence: Explicitly detect test environment
// NOTE: In CI environments, CI env var should be set to "true" (e.g., CI=true in GitHub Actions)
// Default behavior: 5000 requests per 15 minutes for production, 1000 for testing
const isTestEnvironment =
  process.env.CI === "true" || process.env.NODE_ENV === "test";
app.register(fastifyRateLimit, {
  ...buildRateLimitOptions({ trustProxy, isTestEnvironment }),
  redis: redis, // Use shared Redis (or mock) for rate limiting
});

// Worker-to-origin mandatory constant-time authentication (registered after fastifyRateLimit so brute-force probes are rate-limited before constant-time comparison, blocking direct Funnel bypass across all routes, probes, and WS upgrades)
app.addHook("onRequest", createOriginSecretGuard());

// Enforce HTTPS redirect only after rate limiting and origin-secret verification
enforceHTTPS(app, isProduction);

app.register(metrics as unknown as FastifyPluginAsync<{ endpoint?: string }>, {
  endpoint: "/metrics",
});

// /metrics is not behind the /api auth hook. In production it requires
// `Authorization: Bearer $METRICS_TOKEN`, and is closed when no token is set.
app.addHook("onRequest", async (request, reply) => {
  if (!isProduction) return;
  if (normalizeRequestPathname(request.url).toLowerCase() !== "/metrics") {
    return;
  }
  if (!isMetricsRequestAllowed(request.headers.authorization)) {
    return reply.code(404).send({ error: "Not Found" });
  }
});
app.register(swagger, {
  openapi: {
    info: { title: "Atlas Logistics API", version: "1.0.0" },
  },
});
// Swagger UI lists every endpoint: off in production unless ENABLE_API_DOCS=true.
if (!isProduction || process.env.ENABLE_API_DOCS === "true") {
  app.register(swaggerUI, { routePrefix: "/docs" });
}

app.register(fastifyCookie, {
  // Cookie signing uses COOKIE_SECRET when provisioned (see resolveCookieSecret);
  // the JWT secret is only the fallback for deployments without it yet.
  secret: resolveCookieSecret() ?? getJWTConfig().secret,
  parseOptions: {
    sameSite: isProduction ? "strict" : "lax",
    secure: isProduction,
    httpOnly: true,
    path: "/",
  },
});

app.register(fastifyJwt, {
  secret: getJWTConfig().secret,
});

// CSRF: a state-changing request authenticated only by the session cookie must
// come from an allowlisted origin (see csrf-origin.ts).
app.addHook("onRequest", createCsrfOriginGuard(corsAllowlist));
const requireStreamAuth = createStreamAuthGuard(corsAllowlist);

// Protect API routes with a hardened pathname-based onRequest hook
app.addHook("onRequest", async (request, reply) => {
  if (requiresGlobalApiAuth(request.url)) {
    if (isTicketAuthStreamRoute(request.url)) {
      await requireStreamAuth(request, reply);
    } else {
      await authMiddleware(request, reply);
    }
    if (reply.sent) {
      return reply;
    }
  }
});

const faviconPath = path.resolve(
  process.cwd(),
  "packages/frontend/public/favicon.png",
);

app.get("/favicon.ico", async (_request, reply) => {
  if (fs.existsSync(faviconPath)) {
    return reply.type("image/png").send(fs.readFileSync(faviconPath));
  }
  return reply.status(204).send();
});

app.get("/favicon.png", async (_request, reply) => {
  if (fs.existsSync(faviconPath)) {
    return reply.type("image/png").send(fs.readFileSync(faviconPath));
  }
  return reply.status(204).send();
});

// Multi-Tenancy Scoping Plugin
app.register(tenancyPlugin);

// Central cross-tenant guard: refuses requests naming another company's
// shipment, booking, quote, invoice, document or claim (ADR 0076)
app.register(tenantGuardPlugin);

// Central role floor for authenticated writes (route-rbac.ts), after the tenant
// guard so cross-tenant requests keep their TENANT_ACCESS_DENIED answer.
app.register(routeRbacPlugin);

// Register all application routes
app.register(registerAllRoutes);

// Ensure SQLite PRAGMAs (WAL, busy_timeout, foreign_keys) are initialized before serving traffic
app.addHook("onReady", async () => {
  if (Object.keys(dbModule).includes("dbReady") && dbModule.dbReady) {
    await dbModule.dbReady;
  }
});

// Graceful shutdown: close Redis, cron scheduler, and other resources
app.addHook("onClose", async (_instance) => {
  logger.info("Shutting down gracefully...");
  stopBackupScheduler();
  const redisStatus =
    "status" in redis ? (redis as { status?: string }).status : undefined;
  // Check if Redis is not already closed
  if (redis && redisStatus !== "close" && redisStatus !== "closed") {
    try {
      await redis.quit();
      logger.info("Redis connection closed");
    } catch (err) {
      logger.warn({ err }, "Error closing Redis connection");
    }
  }
});

export default app;
