/**
 * @file edi-webhook-signature.ts
 * @description Signature and replay protection for carrier EDI posted to POST /api/edi/inbound.
 * Carriers sign `<timestamp>.<rawPayload>` with HMAC-SHA256 (EDI_WEBHOOK_SECRET) and send the
 * Unix timestamp in `x-edi-timestamp` and the hex digest in `x-edi-signature`. A request is
 * accepted once: it must be inside the tolerance window and its signature must not have been
 * seen before within that window. Accepted signatures are recorded in Redis so that every
 * backend replica shares one replay store.
 * @module @atlas/lib/edi-webhook-signature
 * @see {@link docs/adr/0073-edi-webhook-replay-protection.md}
 */

import crypto from "crypto";
import { redis } from "../config/redis.js";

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
  | "replayed"
  | "replay_store_unavailable";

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
 * Records accepted signatures until they leave the tolerance window.
 * `remember` returns false when the signature was already recorded and is still live.
 */
export interface EdiReplayStore {
  remember(
    signature: string,
    expiresAtMs: number,
    nowMs: number,
  ): Promise<boolean> | boolean;
}

/**
 * Longest wait for the replay store. The shared ioredis client queues commands
 * while disconnected (`maxRetriesPerRequest: null`), so without a bound a Redis
 * outage would hang inbound EDI instead of failing closed.
 */
export const EDI_REPLAY_STORE_TIMEOUT_MS = 2_000;

/** Key prefix for replay records in Redis. */
export const EDI_REPLAY_KEY_PREFIX = "edi:webhook:replay:";

/**
 * Shared replay store for production: one atomic `SET key 1 PX ttl NX` per accepted
 * request, so a replay is caught whichever backend replica receives it.
 */
export class RedisEdiReplayStore implements EdiReplayStore {
  constructor(
    private readonly client: {
      set(
        key: string,
        value: string,
        px: "PX",
        ttlMs: number,
        nx: "NX",
      ): Promise<string | null>;
    },
    private readonly timeoutMs = EDI_REPLAY_STORE_TIMEOUT_MS,
  ) {}

  async remember(
    signature: string,
    expiresAtMs: number,
    nowMs: number,
  ): Promise<boolean> {
    const ttlMs = Math.max(1, Math.ceil(expiresAtMs - nowMs));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error("EDI replay store timed out")),
        this.timeoutMs,
      );
    });
    try {
      const result = await Promise.race([
        this.client.set(
          `${EDI_REPLAY_KEY_PREFIX}${signature}`,
          "1",
          "PX",
          ttlMs,
          "NX",
        ),
        timeout,
      ]);
      return result === "OK";
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * In-process replay store, bounded in size. Used in unit tests and suitable only
 * for a single backend process; production uses RedisEdiReplayStore.
 */
export class EdiReplayCache implements EdiReplayStore {
  private readonly seen = new Map<string, number>();

  constructor(private readonly maxEntries = EDI_REPLAY_CACHE_MAX_ENTRIES) {}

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

let defaultReplayStore: EdiReplayStore | undefined;

function getDefaultReplayStore(): EdiReplayStore {
  defaultReplayStore ??= new RedisEdiReplayStore(redis);
  return defaultReplayStore;
}

export interface VerifyEdiWebhookInput {
  rawPayload: unknown;
  signatureHeader: unknown;
  timestampHeader: unknown;
  secret?: string | undefined;
  nowMs?: number;
  replayCache?: EdiReplayStore;
}

/** Verifies origin, freshness and uniqueness of an inbound EDI webhook. */
export async function verifyEdiWebhook({
  rawPayload,
  signatureHeader,
  timestampHeader,
  secret = process.env.EDI_WEBHOOK_SECRET,
  nowMs = Date.now(),
  replayCache = getDefaultReplayStore(),
}: VerifyEdiWebhookInput): Promise<EdiWebhookVerdict> {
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

  let firstSeen: boolean;
  try {
    firstSeen = await replayCache.remember(
      expected,
      timestampMs + toleranceMs,
      nowMs,
    );
  } catch {
    // Fail closed: without the shared store a replay cannot be ruled out.
    return { ok: false, reason: "replay_store_unavailable" };
  }
  if (!firstSeen) return { ok: false, reason: "replayed" };
  return { ok: true };
}
