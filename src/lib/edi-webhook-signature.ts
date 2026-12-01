/**
 * @file edi-webhook-signature.ts
 * @description Signature and replay protection for carrier EDI posted to POST /api/edi/inbound.
 * Carriers sign `<timestamp>.<rawPayload>` with HMAC-SHA256 (EDI_WEBHOOK_SECRET) and send the
 * Unix timestamp in `x-edi-timestamp` and the hex digest in `x-edi-signature`. A request is
 * accepted once: it must be inside the tolerance window and its signature must not have been
 * seen before within that window.
 * @module @atlas/lib/edi-webhook-signature
 * @see {@link docs/adr/0073-edi-webhook-replay-protection.md}
 */

import crypto from "crypto";

/** Maximum clock skew, in seconds, between the carrier's timestamp and the server. */
export const EDI_SIGNATURE_TOLERANCE_SECONDS = 300;

/** Upper bound on remembered signatures, so a flood cannot grow memory without limit. */
export const EDI_REPLAY_CACHE_MAX_ENTRIES = 50_000;

export type EdiWebhookRejection =
  | "missing_secret"
  | "missing_timestamp"
  | "invalid_timestamp"
  | "timestamp_out_of_window"
  | "invalid_signature"
  | "replayed";

export type EdiWebhookVerdict =
  { ok: true } | { ok: false; reason: EdiWebhookRejection };

/** HMAC-SHA256 hex digest of `<timestamp>.<rawPayload>`. */
export function computeEdiSignature(
  secret: string,
  timestamp: string,
  rawPayload: string,
): string {
  return crypto
    .createHmac("sha256", secret)
    .update(`${timestamp}.${rawPayload}`, "utf8")
    .digest("hex");
}

/**
 * Remembers accepted signatures until they fall out of the tolerance window.
 * The backend runs as a single SQLite WAL node (ADR 0009), so one in-process
 * cache covers every request; after a restart the timestamp window still caps
 * any replay at EDI_SIGNATURE_TOLERANCE_SECONDS.
 */
export class EdiReplayCache {
  private readonly seen = new Map<string, number>();

  constructor(private readonly maxEntries = EDI_REPLAY_CACHE_MAX_ENTRIES) {}

  /** Records the signature and returns false if it was already recorded and unexpired. */
  remember(signature: string, expiresAtMs: number, nowMs: number): boolean {
    const existing = this.seen.get(signature);
    if (existing !== undefined && existing > nowMs) return false;
    this.prune(nowMs);
    if (this.seen.size >= this.maxEntries) {
      const oldest = this.seen.keys().next().value;
      if (oldest !== undefined) this.seen.delete(oldest);
    }
    this.seen.set(signature, expiresAtMs);
    return true;
  }

  get size(): number {
    return this.seen.size;
  }

  private prune(nowMs: number): void {
    for (const [key, expiresAt] of this.seen) {
      if (expiresAt <= nowMs) this.seen.delete(key);
    }
  }
}

const defaultReplayCache = new EdiReplayCache();

export interface VerifyEdiWebhookInput {
  rawPayload: unknown;
  signatureHeader: unknown;
  timestampHeader: unknown;
  secret?: string | undefined;
  nowMs?: number;
  replayCache?: EdiReplayCache;
}

/** Verifies origin, freshness and uniqueness of an inbound EDI webhook. */
export function verifyEdiWebhook({
  rawPayload,
  signatureHeader,
  timestampHeader,
  secret = process.env.EDI_WEBHOOK_SECRET,
  nowMs = Date.now(),
  replayCache = defaultReplayCache,
}: VerifyEdiWebhookInput): EdiWebhookVerdict {
  if (!secret) return { ok: false, reason: "missing_secret" };
  if (typeof timestampHeader !== "string" || !timestampHeader.trim()) {
    return { ok: false, reason: "missing_timestamp" };
  }
  const timestamp = timestampHeader.trim();
  if (!/^\d{1,12}$/.test(timestamp)) {
    return { ok: false, reason: "invalid_timestamp" };
  }
  const timestampMs = Number(timestamp) * 1000;
  const toleranceMs = EDI_SIGNATURE_TOLERANCE_SECONDS * 1000;
  if (Math.abs(nowMs - timestampMs) > toleranceMs) {
    return { ok: false, reason: "timestamp_out_of_window" };
  }

  if (typeof rawPayload !== "string" || typeof signatureHeader !== "string") {
    return { ok: false, reason: "invalid_signature" };
  }
  const provided = signatureHeader
    .replace(/^sha256=/i, "")
    .trim()
    .toLowerCase();
  const expected = computeEdiSignature(secret, timestamp, rawPayload);
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, reason: "invalid_signature" };
  }

  if (!replayCache.remember(expected, timestampMs + toleranceMs, nowMs)) {
    return { ok: false, reason: "replayed" };
  }
  return { ok: true };
}
