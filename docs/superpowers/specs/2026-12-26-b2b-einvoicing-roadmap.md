# B2B Electronic Invoicing Roadmap

> **Status:** Draft roadmap. Each phase has its own draft spec and must go through brainstorming before a plan is written.
> **Date:** 2026-12-26
> **Tracking issues:** [#288](https://github.com/xpallares1987-ai/Atlas-Logistics/issues/288), [#289](https://github.com/xpallares1987-ai/Atlas-Logistics/issues/289), [#290](https://github.com/xpallares1987-ai/Atlas-Logistics/issues/290), [#291](https://github.com/xpallares1987-ai/Atlas-Logistics/issues/291), [#292](https://github.com/xpallares1987-ai/Atlas-Logistics/issues/292), [#293](https://github.com/xpallares1987-ai/Atlas-Logistics/issues/293)

## 1. Intent

Atlas-Logistics must issue, receive and track B2B electronic invoices for Spanish businesses under Royal Decree 238/2026 and Ministerial Order HAC/1028/2026. This roadmap orders the six open issues into phases, records the dates that drive the order, and names the decision that blocks everything else.

## 2. Regulatory anchors

Sources are listed in each tracking issue. The dates below are taken from those issues and must be re-checked against the AEAT published calendar before each phase starts.

| Date | Obligation | Applies to |
| :- | :- | :- |
| 2026-10-06 | Order HAC/1028/2026 enters into force | All |
| 2027-10-06 | Issue, send and receive e-invoices; report status and payments; copy of the original in UBL to the SPFE; PDF accompanying the invoice for the first 12 months | Entities with VAT turnover above EUR 8,000,000 in the prior year |
| 2028-10-06 | Issue, send and receive e-invoices; status and payment reporting for legal entities | All other businesses; status reporting for entities at or below EUR 8,000,000 |
| 2029-10-06 | Status and payment reporting | Individuals and entities under income attribution at or below EUR 8,000,000 |

VeriFactu (billing software records) is a separate obligation. It is out of scope for this roadmap and must not be mixed into these phases.

## 3. Phase 0: decisions and verification (blocks all phases)

- **Role decision (#293). Resolved:** Atlas consumes the SPFE and does not operate a PPI; see [ADR 0093](../../adr/0093-einvoicing-role-spfe-and-private-platform-consumer.md). Original question: choose between: (a) Atlas as a consumer of the public SPFE or third-party private platforms, or (b) Atlas as its own private exchange platform (PPI). Record the decision as an ADR under `docs/adr/`, because option (b) adds the obligations of article 13 of RD 238/2026 and a backlog that must be complete before 2027-10-06.
- **Specification version (#292).** Obtain and version the SPFE technical specifications and volume data published on the AEAT electronic headquarters. The Order refers to them, so they are the binding source for phases 3 and 4.

Exit criterion: the ADR is accepted and the SPFE specification version is recorded in issue #292.

## 4. Phases

| Phase | Scope | Issues | Depends on | Draft spec |
| :- | :- | :- | :- | :- |
| 1 | Scope, calendar and per-tenant applicability | [#288](https://github.com/xpallares1987-ai/Atlas-Logistics/issues/288) | Phase 0 | [phase 1](2026-12-26-b2b-einvoicing-phase-1-scope-design.md) |
| 2 | Structured formats: UBL, EN 16931 validation | [#289](https://github.com/xpallares1987-ai/Atlas-Logistics/issues/289) | Phase 0 | [phase 2](2026-12-26-b2b-einvoicing-phase-2-formats-design.md) |
| 3 | Issuance channel, faithful UBL copy, SPFE client | [#290](https://github.com/xpallares1987-ai/Atlas-Logistics/issues/290), [#292](https://github.com/xpallares1987-ai/Atlas-Logistics/issues/292) | Phases 1 and 2 | [phase 3](2026-12-26-b2b-einvoicing-phase-3-issuance-design.md) |
| 4 | Invoice status and payment reporting | [#291](https://github.com/xpallares1987-ai/Atlas-Logistics/issues/291) | Phase 3 | [phase 4](2026-12-26-b2b-einvoicing-phase-4-status-design.md) |
| 5 | Private exchange platform (only if decided in phase 0) | [#293](https://github.com/xpallares1987-ai/Atlas-Logistics/issues/293) | Phases 2, 3, 4 | [phase 5](2026-12-26-b2b-einvoicing-phase-5-ppi-design.md) |

Target: phases 1 to 4 ready before 2027-10-06, so the first group of companies can comply on the date. Phase 5, if chosen, must be complete before the same date.

## 5. Principles

- **No invented data.** Turnover, tenant type and establishment come from each tenant. Atlas never assumes them.
- **Dates are computed and traceable.** Each invoice records which rule set applied.
- **Provider-neutral domain.** The domain model does not depend on a single channel; channels are adapters.
- **Idempotency and audit.** Every outgoing message and status change is recorded once and can be replayed.
- **Original is the legal record.** The UBL faithful copy never replaces the original invoice.

## 6. Open questions

1. ~~Role decision in phase 0 (#293).~~ Resolved by [ADR 0093](../../adr/0093-einvoicing-role-spfe-and-private-platform-consumer.md): no PPI.
2. Whether any customer requires EDIFACT, CII or Facturae in addition to UBL (phase 2).
3. Availability of an AEAT test environment for the SPFE (phase 3).

## 7. Out of scope

- VeriFactu and billing-software record keeping.
- Capacity and cost posting, which belong to other delivery plans.
