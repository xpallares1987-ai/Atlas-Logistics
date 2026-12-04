# ADR 0073: Replay Protection for Signed Inbound EDI Webhooks

## Status

Accepted

## Date

2026-12-01

## Context

PR #81 closed `POST /api/edi/inbound` behind either a session or an HMAC-SHA256 signature of `rawPayload` in `x-edi-signature`. That proves origin, but the same signed request can be sent again at any time: anyone who captures one carrier interchange (a proxy log, a misrouted retry, a compromised relay) can replay it indefinitely and the backend will process it again, creating duplicate status events, container updates or customs records.

The review of PR #81 flagged this and the fix was deferred to its own change, because it alters the contract carriers sign against. No carrier is integrated against the PR #81 contract yet, so the change can be made before the first deployment without a transition period.

## Decision

### Contract

A signed request carries two headers:

- `x-edi-timestamp`: the send time as Unix seconds.
- `x-edi-signature`: hex `HMAC-SHA256(EDI_WEBHOOK_SECRET, "<x-edi-timestamp>.<rawPayload>")`, optionally prefixed with `sha256=`.

Binding the timestamp into the signed string means it cannot be changed without the secret.

### Verification (`src/lib/edi-webhook-signature.ts`)

1. `EDI_WEBHOOK_SECRET` must be set, otherwise every signed request is rejected.
2. The timestamp must be numeric and within `EDI_SIGNATURE_TOLERANCE_SECONDS` (300 s) of the server clock, in either direction.
3. The signature is compared in constant time.
4. The accepted signature is remembered until its timestamp leaves the window. A second request with the same signature is rejected.

Rejections answer `401` with a `code` (`missing_timestamp`, `invalid_timestamp`, `timestamp_out_of_window`, `invalid_signature`, `missing_secret`), except a replay, which answers `409` with `code: "replayed"` so a carrier's retry logic can tell it apart. A carrier that retries must sign again with a new timestamp.

Requests without `x-edi-signature` keep using the regular session or Bearer authentication.

### Replay store

Accepted signatures are recorded in Redis, which the backend already depends on for BullMQ and which is mandatory in production (`connectRedis` refuses to start without it). Each accepted request runs one atomic `SET edi:webhook:replay:<signature> 1 PX <ttl> NX`, with the TTL ending when the timestamp leaves the window. Production runs one backend on a single host (the Kubernetes manifests this sentence first cited were removed in December 2026), but the store lives in Redis rather than process memory so it survives backend restarts and stays correct if more than one backend process ever runs: a replay that reaches another process finds the key and is rejected.

If Redis cannot be reached or does not answer within 2 seconds (the shared client queues commands while disconnected, so the wait is bounded explicitly), verification fails closed with `503` and `code: "replay_store_unavailable"`. Accepting the request would reopen the replay hole. The carrier retries later with a new timestamp.

`EdiReplayCache`, a bounded in-process map, implements the same interface for unit tests and single-process tooling only.

## Consequences

### Positive

- A captured request is useless after 5 minutes, and useless immediately if the original was delivered.
- No new table, migration or dependency: it reuses the Redis that BullMQ already needs.
- Works across any number of backend replicas.

### Negative

- Carriers must send `x-edi-timestamp` and sign the new string, and their clocks must stay within 5 minutes of the server.
- Inbound signed EDI depends on Redis being reachable: during a Redis outage carriers get 503 and must retry.
