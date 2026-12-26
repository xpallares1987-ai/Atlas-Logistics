# B2B E-Invoicing Phase 3: Issuance Channel, Faithful Copy and SPFE Client

> **Status:** Draft. Requires brainstorming and approval before planning. Blocked on the SPFE specification version (roadmap phase 0).
> **Date:** 2026-12-26
> **Parent:** [roadmap](2026-12-26-b2b-einvoicing-roadmap.md)
> **Tracking issues:** [#290](https://github.com/xpallares1987-ai/Atlas-Logistics/issues/290), [#292](https://github.com/xpallares1987-ai/Atlas-Logistics/issues/292)

## 1. Intent

Issue invoices through the channel each tenant chooses: the public SPFE, a private platform, or both. When the issuer does not use the SPFE, a faithful UBL copy must be sent to it at the same moment as issuance. This phase also builds the SPFE client for issuance, interconnection, repository and retrieval.

## 2. Goals

- Idempotent issuance queue with retries, acknowledgements and audit.
- Faithful UBL copy sent together with the original; the copy never replaces the original.
- Unique invoice code: issuer tax ID, series, number and issue date.
- SPFE client with per-tenant authentication and representation, without storing credentials in clear text.

## 3. Non-goals

- Status and payment reporting (phase 4).
- Operating as a private exchange platform (phase 5).

## 4. Anti-goals

- No channel-specific logic in the invoice domain. Channels are adapters behind one interface.
- No send without a recorded acknowledgement or a retry state.

## 5. Approach to decide in brainstorming

- **A. Synchronous issuance** with immediate result, simpler but blocks the user on SPFE latency.
- **B. Queued issuance** with a worker and status polling, more moving parts but resilient to outages.

Recommendation: B, because the regulation requires the copy and retries must not produce duplicates.

## 6. Requirements

1. Channel per tenant: SPFE, private platform or both. Stored with the tenant, not hard-coded.
2. Outbox table with a unique key on the invoice code; a repeated send returns the existing result.
3. Faithful copy generated from the same bytes as the original (phase 2), and linked to it.
4. Acknowledgements and rejections stored with the SPFE message identifier.
5. SPFE client: issuance, interconnection, repository, query and download. Contract tests against recorded responses; live tests only in the AEAT test environment.
6. Observability: latency, retries and reconciliation between Atlas records and SPFE records.

## 7. Open questions

- Is an AEAT test environment available, and under which conditions?
- How is representation (a third party acting for the issuer) granted and revoked?
