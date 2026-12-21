/**
 * @file env.ts
 * @description Centralized, strongly-typed environment configuration contract and metadata catalog (P2.1).
 * Enforces strict separation across 3 buckets: frontend-public (VITE_*), backend-config, and backend-secret.
 * @module @atlas/api/config/env
 * @see {@link docs/adr/0013-gemini-free-tier-on-demand-gateway-and-env-unification.md}
 */

import { z } from "zod";

// ============================================================================
// 1. ENVIRONMENT VARIABLE METADATA CATALOG (P2.1)
// ============================================================================

export type EnvVarScope =
  "frontend-public" | "backend-config" | "backend-secret";

export interface EnvVarDescriptor {
  description: string;
  type: "string" | "number" | "boolean" | "url";
  scope: EnvVarScope;
  requiredInProduction: boolean;
  defaultValue?: string;
  environments: Array<"development" | "test" | "production">;
  secret: boolean;
}

export const ENV_CONTRACT_CATALOG: Record<string, EnvVarDescriptor> = {
  // --- 1. PUBLIC FRONTEND (VITE_* — Plaintext in browser, GitHub Pages SPA) ---
  VITE_API_URL: {
    description: "Public backend API base URL consumed by the frontend SPA",
    type: "url",
    scope: "frontend-public",
    requiredInProduction: false,
    defaultValue: "http://localhost:3001",
    environments: ["development", "test", "production"],
    secret: false,
  },

  // --- 2. BACKEND CONFIGURATION (Non-Secret — .env.local / Cloud Run) ---
  NODE_ENV: {
    description: "Application runtime execution mode",
    type: "string",
    scope: "backend-config",
    requiredInProduction: true,
    defaultValue: "development",
    environments: ["development", "test", "production"],
    secret: false,
  },
  LOG_LEVEL: {
    description: "Pino structured logger verbosity level",
    type: "string",
    scope: "backend-config",
    requiredInProduction: false,
    defaultValue: "info",
    environments: ["development", "test", "production"],
    secret: false,
  },
  DATABASE_URL: {
    description:
      "SQLite WAL file URI (file:...) or libSQL connection URI (libsql://...)",
    type: "string",
    scope: "backend-config",
    requiredInProduction: true,
    defaultValue: "file:./data/dev.db",
    environments: ["development", "test", "production"],
    secret: false,
  },
  ATLAS_OPERATOR_COMPANY_ID: {
    description:
      "Company id of the organization operating this Atlas instance; its users see every tenant's data (ADR 0076)",
    type: "string",
    scope: "backend-config",
    requiredInProduction: false,
    defaultValue: "c-1",
    environments: ["development", "test", "production"],
    secret: false,
  },
  BACKEND_PORT: {
    description: "Fastify HTTP server listening port",
    type: "number",
    scope: "backend-config",
    requiredInProduction: false,
    defaultValue: "3001",
    environments: ["development", "test", "production"],
    secret: false,
  },
  FRONTEND_PORT: {
    description: "Local Vite frontend dev server listening port (dev only)",
    type: "number",
    scope: "backend-config",
    requiredInProduction: false,
    defaultValue: "5173",
    environments: ["development"],
    secret: false,
  },
  GEMINI_MODEL: {
    description: "Default Gemini model identifier for AI workflows",
    type: "string",
    scope: "backend-config",
    requiredInProduction: false,
    defaultValue: "gemini-2.5-flash",
    environments: ["development", "test", "production"],
    secret: false,
  },

  ADMIN_EMAIL: {
    description:
      "Email of the root admin account provisioned on boot when missing (must not belong to a non-admin user)",
    type: "string",
    scope: "backend-config",
    requiredInProduction: false,
    defaultValue: "admin@atlas.com",
    environments: ["development", "test", "production"],
    secret: false,
  },
  ENABLE_API_DOCS: {
    description:
      'Exposes Swagger UI at /docs in production when set to "true" (always on outside production)',
    type: "boolean",
    scope: "backend-config",
    requiredInProduction: false,
    defaultValue: "false",
    environments: ["production"],
    secret: false,
  },
  TRUST_PROXY: {
    description:
      'Opt-in Fastify trustProxy setting for reverse proxies such as Tailscale Funnel ("loopback", comma-separated IPs/CIDRs, or "true"). Disables loopback rate-limit exemption when enabled.',
    type: "string",
    scope: "backend-config",
    requiredInProduction: false,
    defaultValue: "false",
    environments: ["development", "test", "production"],
    secret: false,
  },

  // --- 3. BACKEND SECRETS (Sensitive — Encrypt in Secret Manager; NEVER in the SPA) ---
  DATABASE_AUTH_TOKEN: {
    description:
      "Optional authentication token for remote libSQL/Turso instances",
    type: "string",
    scope: "backend-secret",
    requiredInProduction: false,
    environments: ["production"],
    secret: true,
  },
  JWT_SECRET: {
    description:
      "Cryptographic signing secret for JWT authentication tokens (minimum 32 chars)",
    type: "string",
    scope: "backend-secret",
    requiredInProduction: true,
    environments: ["development", "test", "production"],
    secret: true,
  },
  COOKIE_SECRET: {
    description:
      "Cryptographic signing secret for HTTP-only session cookies (minimum 32 chars)",
    type: "string",
    scope: "backend-secret",
    requiredInProduction: false,
    environments: ["development", "test", "production"],
    secret: true,
  },
  GEMINI_API_KEY: {
    description: "Google AI Studio API key for on-demand Gemini inference",
    type: "string",
    scope: "backend-secret",
    requiredInProduction: false,
    environments: ["development", "production"],
    secret: true,
  },
  REDIS_URL: {
    description:
      "Optional Redis connection URI for BullMQ queues and distributed cache",
    type: "string",
    scope: "backend-secret",
    requiredInProduction: false,
    environments: ["development", "production"],
    secret: true,
  },
  TEAMS_WEBHOOK_ALLOWLIST: {
    description:
      "Comma-separated list of pre-registered Microsoft Teams / Logic Apps HTTPS webhook URLs permitted for outbound anomaly dispatch (SSRF guard)",
    type: "string",
    scope: "backend-secret",
    requiredInProduction: false,
    environments: ["development", "production"],
    secret: true,
  },
  ADMIN_PASSWORD: {
    description:
      "Root admin password (min. 12 chars in production). Used to provision a missing admin on boot and by `pnpm admin:create`; never overwrites an existing password on boot",
    type: "string",
    scope: "backend-secret",
    requiredInProduction: false,
    environments: ["development", "test", "production"],
    secret: true,
  },
  METRICS_TOKEN: {
    description:
      "Bearer token required to scrape /metrics in production; without it /metrics is closed",
    type: "string",
    scope: "backend-secret",
    requiredInProduction: false,
    environments: ["production"],
    secret: true,
  },
  EDI_WEBHOOK_SECRET: {
    description:
      "HMAC-SHA256 secret carriers use to sign `<x-edi-timestamp>.<rawPayload>` in the x-edi-signature header of POST /api/edi/inbound (ADR 0073)",
    type: "string",
    scope: "backend-secret",
    requiredInProduction: false,
    environments: ["development", "test", "production"],
    secret: true,
  },
  ATLAS_ORIGIN_SECRET: {
    description:
      "Shared constant-time secret injected as X-Atlas-Origin-Secret by the Cloudflare Worker proxy to prevent direct Tailscale Funnel access bypassing Cloudflare Access",
    type: "string",
    scope: "backend-secret",
    requiredInProduction: false,
    environments: ["development", "test", "production"],
    secret: true,
  },
};

// ============================================================================
// 2. ZOD RUNTIME SCHEMA & VALIDATOR
// ============================================================================

const INSECURE_PLACEHOLDERS = new Set([
  "your-jwt-secret-minimum-32-characters-change-me",
  "dev-secret-change-in-production",
  "changeme",
  "secret",
]);

export const envSchema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    LOG_LEVEL: z
      .enum(["trace", "debug", "info", "warn", "error", "fatal"])
      .default("info"),
    DATABASE_URL: z
      .string()
      .min(1, "DATABASE_URL cannot be empty")
      .default("file:./data/dev.db")
      .refine(
        (val) =>
          val.startsWith("file:") ||
          val.startsWith("libsql://") ||
          val === ":memory:",
        {
          message:
            "DATABASE_URL must use SQLite/libSQL protocol (file:, libsql://, or :memory:). PostgreSQL is prohibited.",
        },
      ),
    DATABASE_AUTH_TOKEN: z.string().optional(),
    BACKEND_PORT: z.coerce.number().int().min(1).max(65535).default(3001),
    FRONTEND_PORT: z.coerce.number().int().min(1).max(65535).default(5173),
    VITE_API_URL: z.string().url().default("http://localhost:3001"),
    JWT_SECRET: z
      .string()
      .min(32, "JWT_SECRET must be at least 32 characters long")
      .default("dev-only-jwt-secret-fallback-minimum-32-chars"),
    COOKIE_SECRET: z
      .string()
      .min(32, "COOKIE_SECRET must be at least 32 characters long")
      .optional(),
    GEMINI_API_KEY: z.string().optional(),
    GEMINI_MODEL: z.string().default("gemini-2.5-flash"),
    REDIS_URL: z.string().optional(),
    TEAMS_WEBHOOK_ALLOWLIST: z.string().optional(),
    ATLAS_ORIGIN_SECRET: z
      .string()
      .min(32, "ATLAS_ORIGIN_SECRET must be at least 32 characters long")
      .optional(),
    TRUST_PROXY: z
      .string()
      .optional()
      .refine(
        (val) => {
          if (!val) return true;
          const trimmed = val.trim();
          return trimmed === "0" || !/^\d+$/.test(trimmed);
        },
        {
          message:
            'TRUST_PROXY cannot be a bare positive hop count; use "loopback", comma-separated IPs/CIDRs, or "true"/"false".',
        },
      ),
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === "production") {
      if (
        data.COOKIE_SECRET &&
        (INSECURE_PLACEHOLDERS.has(data.COOKIE_SECRET) ||
          data.COOKIE_SECRET === data.JWT_SECRET)
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["COOKIE_SECRET"],
          message:
            "Production COOKIE_SECRET must differ from JWT_SECRET so cookie and JWT signing keys can rotate independently.",
        });
      }
      if (
        INSECURE_PLACEHOLDERS.has(data.JWT_SECRET) ||
        data.JWT_SECRET === "dev-only-jwt-secret-fallback-minimum-32-chars"
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["JWT_SECRET"],
          message:
            "Production environment requires a strong, non-default JWT_SECRET (>= 32 chars).",
        });
      }
    }
  });

export type ValidatedEnv = z.infer<typeof envSchema>;

/**
 * Validates an environment object against the centralized Atlas Logistics contract.
 * Throws a descriptive Error if any required variable or security invariant fails.
 */
export function validateEnv(
  rawEnv: Record<string, string | undefined> = process.env,
): ValidatedEnv {
  const parsed = envSchema.safeParse(rawEnv);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    throw new Error(
      `[EnvValidationError] Invalid environment configuration: ${details}`,
    );
  }
  return parsed.data;
}

/**
 * Signing secret for `@fastify/cookie`. A provisioned COOKIE_SECRET keeps
 * cookie signing independent from JWT signing, so either key can rotate
 * alone. When COOKIE_SECRET is unset this falls back to the JWT secret so
 * deployments that have not provisioned it yet keep booting; validateEnv
 * rejects a production COOKIE_SECRET that merely copies JWT_SECRET.
 */
export function resolveCookieSecret(
  rawEnv: Record<string, string | undefined> = process.env,
): string | undefined {
  const cookieSecret = rawEnv.COOKIE_SECRET?.trim();
  return cookieSecret ? cookieSecret : rawEnv.JWT_SECRET;
}

// ============================================================================
// 3. REVERSE PROXY & RATE-LIMIT CONFIGURATION HELPERS
// ============================================================================

const DISABLED_PROXY_VALUES = new Set(["false", "0", "off", "no"]);
const ENABLED_ALL_PROXY_VALUES = new Set(["true", "on", "yes"]);

/**
 * Resolves `TRUST_PROXY` into a Fastify v5 `trustProxy` value (`boolean | string`).
 * Fails closed (`false`) on empty strings, disabled literals, or bare hop-count integers.
 */
export function resolveTrustProxyConfig(rawValue?: string): boolean | string {
  const trimmed = (rawValue ?? "").trim();
  if (!trimmed) return false;

  const lower = trimmed.toLowerCase();
  if (DISABLED_PROXY_VALUES.has(lower)) return false;
  if (ENABLED_ALL_PROXY_VALUES.has(lower)) return true;

  // Fastify v5 disables numeric hop-count trust; fail closed rather than crashing proxy-addr.
  if (/^\d+$/.test(trimmed)) return false;

  const normalized = trimmed
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
    .join(",");

  return normalized.length > 0 ? normalized : false;
}

/**
 * Builds `@fastify/rate-limit` options. Localhost stays exempt only when `trustProxy` is
 * disabled; behind a local proxy (e.g. Tailscale Funnel -> `127.0.0.1`), `allowList` is omitted
 * so external callers with missing or spoofed loopback forwarded headers cannot bypass limits.
 */
export function buildRateLimitOptions(options: {
  trustProxy: boolean | string;
  isTestEnvironment: boolean;
}): {
  max: number;
  timeWindow: "15 minutes";
  allowList?: string[];
} {
  return {
    max: options.isTestEnvironment ? 1000 : 5000,
    timeWindow: "15 minutes",
    ...(options.trustProxy === false
      ? { allowList: ["127.0.0.1", "::1"] }
      : {}),
  };
}
