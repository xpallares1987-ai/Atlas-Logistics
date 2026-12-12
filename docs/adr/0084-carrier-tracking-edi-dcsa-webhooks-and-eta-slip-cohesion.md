# ADR 0084: Carrier Tracking, EDI/DCSA Webhooks, and Autonomous ETA-Slip Cohesion

## Status

Accepted

## Date

2026-12-12

## Context

Following ADR 0082 (Unified Outbox Backbone & Quote-to-Cash AR Cohesion) and ADR 0083 (Procure-to-Pay Financial Closure), Atlas Logistics still exhibits four disconnects across external carrier telemetry ingestion:

1. **DCSA 3.0 Webhooks (`DcsaHubService.processEvent` & `POST /api/carrier/webhooks/track-and-trace`)** log events to `dcsa_events_log` and call SCM tracking directly, but never publish canonical `carrier.milestone.ingested` / `shipment.eta_slipped` events onto `TransactionalOutboxBus` (`outboxBus`), nor do they trigger Demurrage & Detention free-time clocks in `DemurrageEngineService` when containers discharge (`DISC`) or gate out (`GTOT`).
2. **EDI 315/214/IFTSTA Ingestion (`EdiDispatcherService` & `EdiReconciliationService`)** relies on an isolated legacy `DomainEventBus` instance and persists `edi_status_milestones` without publishing to `outboxBus` or bridging container milestones into Demurrage free-time clocks.
3. **AIS Vessel Webhook (`POST /api/tracking/webhook/ais`)** looks up shipments solely by `shipments.id` (ignoring `shipments.trackingNumber`) and performs no ETA-slip comparison against scheduled arrival dates.
4. **Shipment 360° & Customer Portal** lack a unified chronological Carrier Telemetry read model combining DCSA 3.0, EDI 315/214, and AIS updates with real-time SSE invalidation and strict Zero-Leak redaction for external customers.

## Decision

We unify all carrier telemetry channels onto a **strictly zero-DDL** canonical ingestion and read-model architecture:

### 1. Canonical Carrier Telemetry Ingestion Service (`carrier-telemetry-ingestion.service.ts`)
- Every inbound carrier milestone from **DCSA 3.0**, **Carrier Track & Trace webhooks**, **EDI 315/214/IFTSTA**, and **AIS webhooks** routes through `processCarrierMilestone()`.
- **Idempotency:** Persists deterministic `shipment_event_logs` rows keyed by SHA-256 of `(source, sourceEventId, shipmentId)` using `onConflictDoNothing()`.
- **Autonomous ETA-Slip Detection:** Compares incoming `delayHours` or `(newEta - baselineEta)` against `schedules.arrivalDate` / prior logged ETA. Slips `>= 12h` emit `shipment.eta_slipped` on `outboxBus` and open an idempotent operational exception in `scm_operational_exceptions_v2` (marked `isBlocking = true` and `CRITICAL` when `>= 48h`, `MAJOR` when `12h–47h`).
- **Demurrage Free-Time Clock Bridge:** Maps canonical container codes (`DISC`/`UV` -> `DISCHARGED`, `GTOT`/`OA` -> `GATE_OUT_LADEN`, `GTIN`/`I` -> `GATE_IN_LADEN`, `MTY`/`RD` -> `GATE_IN_EMPTY`, `EE` -> `GATE_OUT_EMPTY`) into `DemurrageEngineService.recordEquipmentEvent()` for valid ISO 6346 containers, never failing webhook ingestion on out-of-order replays.
- **Canonical Outbox Events:** Publishes `carrier.milestone.ingested` and (when triggered) `shipment.eta_slipped` on `outboxBus`.

### 2. Reactive Subscribers & Zero-Leak Read Model
- `exception-loop.subscribers.ts` subscribes to `shipment.eta_slipped`, synthesizing strictly `PROPOSED` mitigation plans (never auto-executing) when linked to a PO and emitting `exception.opened`.
- `portal-projection.subscriber.ts` subscribes to `carrier.milestone.ingested` and `shipment.eta_slipped` to refresh `portal_po_projections` with Zero-Leak guarantees.
- `GET /api/shipments/:id/carrier-telemetry` exposes the unified chronological feed (DCSA + EDI + AIS), ETA-slip state, and active container D&D free-time clocks; external roles (`CUSTOMER`, `CONSIGNOR`, `CONSIGNEE`, `VIEWER`) receive a strictly sanitized payload with zero daily rates, accrued fees, internal risk scores, or raw vendor payloads.

### 3. Live UI & Golden-Path Verification (Phase 2)
- Modular `CarrierTelemetryPanel` in `ShipmentWorkspace360Module.tsx` + SSE React Query invalidation (`sse-query-invalidation.ts`) for `carrier.milestone.ingested` and `shipment.eta_slipped`.
- Live zero-mock Playwright E2E + `@axe-core/playwright` WCAG 2.1 AA verification (`tests/e2e/carrier-tracking-eta-slip.spec.ts`).

## Consequences

- **Zero DDL:** Reuses existing `dcsa_events_log`, `edi_status_milestones`, `shipment_event_logs`, `containers`, `equipment_lifecycle`, `scm_operational_exceptions_v2`, and `scm_outbox_messages` tables.
- **Security Preserved:** Fail-closed DCSA HMAC verification (ADR 0079), EDI HMAC replay protection (ADR 0073), AIS constant-time API key verification, and tenant isolation (ADR 0076) remain untouched and strictly enforced.
- **Zero-Leak Compliance:** Customer Portal endpoints and external callers never see D&D daily tariff rates, accrued vendor fees, or internal triage metadata.
