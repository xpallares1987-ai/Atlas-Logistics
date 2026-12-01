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

Accepted signatures are kept in an in-process map bounded to 50,000 entries, pruned of expired ones on every insert. The backend runs as a single SQLite WAL node (ADR 0009), so one process sees every request.

## Consequences

### Positive

- A captured request is useless after 5 minutes, and useless immediately if the original was delivered.
- No new table, migration or external dependency.

### Negative

- Carriers must send `x-edi-timestamp` and sign the new string, and their clocks must stay within 5 minutes of the server.
- The replay store does not survive a restart, so a request captured less than 5 minutes before a restart can be replayed once after it. If the backend ever runs more than one instance, move the store to SQLite or Redis.
- Under a flood of more than 50,000 valid signed requests within 5 minutes, the oldest entries are evicted early and could be replayed within the window.
