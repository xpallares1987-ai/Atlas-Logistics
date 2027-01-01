/**
 * @file metrics-access.ts
 * @description Access policy for the Prometheus `/metrics` endpoint in production.
 * In production, scrapers must send `Authorization: Bearer $METRICS_TOKEN`.
 * Without METRICS_TOKEN configured, /metrics is closed: peer-IP allowlists are
 * not reliable behind Docker port mapping or Kubernetes SNAT.
 * @module @atlas/api/middleware/metrics-access
 */

import crypto from "crypto";

export function isMetricsRequestAllowed(
  authorization: string | undefined,
  metricsToken: string | undefined = process.env.METRICS_TOKEN,
): boolean {
  if (!metricsToken) return false;
  if (!authorization?.startsWith("Bearer ")) return false;
  const provided = crypto
    .createHash("sha256")
    .update(authorization.slice(7), "utf8")
    .digest();
  const expected = crypto
    .createHash("sha256")
    .update(metricsToken, "utf8")
    .digest();
  return crypto.timingSafeEqual(provided, expected);
}
