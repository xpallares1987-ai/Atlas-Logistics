/**
 * @file instances.ts
 * @description Global SharedDatabase and SyncManager singletons for frontend usage.
 * @module @atlas/shared/instances
 * @see ./syncManager.ts
 */
import { SharedDatabase } from "./db.js";
import { SyncManager } from "./syncManager.js";

// ==== 1. API BASE RESOLUTION ====

type EnvSource = Record<string, string | undefined> | undefined;

/**
 * Resolves the base URL the offline queue syncs against.
 *
 * In the browser `process` does not exist, so `VITE_API_URL` has to come from
 * `import.meta.env` (inlined by Vite at build time); `process.env` is kept for
 * Node consumers and tests. Without either, the page's own origin is used.
 *
 * @param viteEnv - `import.meta.env` (undefined outside Vite).
 * @param processEnv - `process.env` (undefined in the browser).
 * @param origin - `window.location.origin` (undefined outside the browser).
 * @returns An absolute http(s) base URL.
 */
export function resolveSyncApiBase(
  viteEnv: EnvSource,
  processEnv: EnvSource,
  origin: string | undefined,
): string {
  const configured = (
    viteEnv?.VITE_API_URL ||
    processEnv?.VITE_API_URL ||
    ""
  ).trim();
  if (configured) return configured;
  return origin ? `${origin}/api` : "http://localhost:3001/api";
}

function readProcessEnv(): EnvSource {
  try {
    return typeof process !== "undefined" ? process.env : undefined;
  } catch {
    return undefined;
  }
}

// ==== 2. SINGLETONS ====

// Global instances for Frontend usage
export const db = new SharedDatabase();

const apiUrl = resolveSyncApiBase(
  (import.meta as ImportMeta & { env?: EnvSource }).env,
  readProcessEnv(),
  typeof window !== "undefined" ? window.location.origin : undefined,
);

export const syncManager = new SyncManager(db, apiUrl);
