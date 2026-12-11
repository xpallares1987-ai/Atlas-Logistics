/**
 * @file mfe-config.ts
 * @description Dynamic Micro-Frontend URL resolution and probing with timeout resilience.
 */

export const MFE_CONFIG = {
  warehouse: {
    name: "warehouse",
    // Development default: the local MFE dev server (plain HTTP on
    // loopback). In production there is no remote yet (see ADR 0081), so
    // getMfeRemoteUrl returns "" and the host uses the local fallback.
    defaultUrl: "http://127.0.0.1:5175/assets/remoteEntry.js",
    envKey: "VITE_MFE_WAREHOUSE_URL",
  },
  rates: {
    name: "rates",
    defaultUrl: "http://127.0.0.1:5176/assets/remoteEntry.js",
    envKey: "VITE_MFE_RATES_URL",
  },
  dashboard: {
    name: "dashboard",
    defaultUrl: "http://127.0.0.1:5174/assets/remoteEntry.js",
    envKey: "VITE_MFE_DASHBOARD_URL",
  },
};

export function getMfeRemoteUrl(mfeKey: keyof typeof MFE_CONFIG): string {
  const item = MFE_CONFIG[mfeKey];
  if (!item) return "";
  const fromEnv =
    (import.meta.env && import.meta.env[item.envKey]) || "";
  if (fromEnv) return fromEnv;
  // No deployed remote in production yet: loopback defaults would point at
  // the end user's own machine, so report "no remote" and let the caller
  // fall back to the local workspace package.
  if (import.meta.env?.MODE === "production") return "";
  return item.defaultUrl;
}

// Cache probe results to prevent spamming unreachable local endpoints
const probeCache = new Map<string, { reachable: boolean; timestamp: number }>();
const CACHE_TTL_MS = 30000; // 30 seconds

/**
 * Checks if a remoteEntry endpoint is reachable within the specified timeout.
 * HTTPS is strictly required for non-local remotes to prevent insecure
 * script loading (CWE-829). Plain HTTP is allowed only for loopback in
 * development, where the MFE dev servers serve without TLS (see ADR 0081).
 */
export async function probeRemoteEndpoint(
  url: string,
  timeoutMs: number = 2000,
): Promise<boolean> {
  if (!url || typeof url !== "string") {
    return false;
  }

  const isLocalLoopback =
    url.includes("127.0.0.1") || url.includes("localhost");
  const isStandaloneEnabled =
    import.meta.env?.VITE_ENABLE_MFE_STANDALONE === "true";
  const isDevelopment = import.meta.env?.MODE === "development";
  const isTest =
    import.meta.env?.MODE === "test" ||
    (typeof process !== "undefined" && process.env?.NODE_ENV === "test");
  // Loopback remotes are only probed when explicitly enabled or in
  // development; in production a loopback URL would target the end user.
  if (isLocalLoopback && !isStandaloneEnabled && !isDevelopment && !isTest) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    probeCache.set(url, { reachable: false, timestamp: Date.now() });
    return false;
  }
  // Non-loopback remotes must be HTTPS. Loopback in development (or with
  // standalone mode enabled) may use HTTP, matching the MFE dev servers.
  const httpLoopbackAllowed =
    isLocalLoopback && (isDevelopment || isStandaloneEnabled || isTest);
  if (parsed.protocol !== "https:" && !httpLoopbackAllowed) {
    probeCache.set(url, { reachable: false, timestamp: Date.now() });
    return false;
  }

  if (!isTest) {
    const cached = probeCache.get(url);
    if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
      return cached.reachable;
    }
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      method: "GET",
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    const isReachable = response.ok || response.status === 200;
    probeCache.set(url, { reachable: isReachable, timestamp: Date.now() });
    return isReachable;
  } catch {
    clearTimeout(timeoutId);
    probeCache.set(url, { reachable: false, timestamp: Date.now() });
    return false;
  }
}
