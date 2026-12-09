# ADR 0079: Fail-Closed Authentication for the DCSA Carrier Webhook

## Status

Accepted

## Date

2026-12-09

## Context

`POST /api/dcsa/v3/events` is public so that ocean carriers can push DCSA 3.0 Track & Trace events. The 2026-12-08 code audit found that the HMAC check ran only when the request carried both `x-carrier-code` and a signature header and the carrier had a subscription with a secret. In every other case the event was accepted as verified. An anonymous request with any value in `x-dcsa-signature` was processed, linked to a shipment and could raise blocking `CARRIER_ROLL` exceptions or `DELIVERED` / `CUSTOMS_HOLD` milestones.

Two related defects made it worse: the signature was computed over `JSON.stringify(request.body)` instead of the bytes the carrier signed, and the shipment was found by substring match (`ref.includes(bkg) || bkg.includes(ref)`) over the first 50 or 100 rows, so a short or crafted reference could attach the event to an unrelated shipment.

## Decision

### Authentication (`DcsaHubService.assertValidCarrierSignature`)

A webhook event is accepted only when all of these hold, otherwise the route answers `401`:

1. `x-carrier-code` names a carrier with at least one subscription in status `ACTIVE`.
2. A signature header is present: `x-dcsa-signature`, `dcsa-signature` or `notification-signature`, hex `HMAC-SHA256(secretToken, rawBody)`, optionally prefixed with `sha256=`.
3. The signature matches one of that carrier's active secrets (constant-time comparison).

`rawBody` is the JSON body exactly as received. The application's JSON content-type parser stores it on `request.rawBody`.

Unsigned events are accepted only from an authenticated operator (`/api/dcsa/events` behind the global auth hook); tenant-bound users get `403`. The internal simulator keeps `skipSignatureCheck`.

### Replay and idempotency

The event id is the carrier's `eventId`, or, when absent, a SHA-256 of the raw body. An event id already present in `dcsa_events_log` is answered with the stored outcome and `duplicate: true`, with no new exceptions or milestones. A replayed body therefore has no effect, and a changed body needs a new valid signature.

### Shipment linking

`DcsaHubService.findLinkedShipmentId` matches `carrierBookingReference`, then `transportDocumentReference`, exactly against the SCM shipment reference and then the legacy shipment id or tracking number. An event with no exact match stays unlinked.

## Consequences

- Carriers must be onboarded with a subscription (`POST /api/dcsa/v3/event-subscriptions`) before their webhooks are accepted.
- Signatures computed over a re-serialized body no longer validate; carriers sign the bytes they send, as DCSA specifies.
- Two identical requests that arrive at the same instant can both pass the idempotency read before either is logged. Retries after the first one completes are ignored.
