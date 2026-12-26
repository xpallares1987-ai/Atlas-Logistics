# B2B E-Invoicing Phase 4: Invoice Status and Payment Reporting

> **Status:** Draft. Requires brainstorming and approval before planning.
> **Date:** 2026-12-26
> **Parent:** [roadmap](2026-12-26-b2b-einvoicing-roadmap.md)
> **Tracking issue:** [#291](https://github.com/xpallares1987-ai/Atlas-Logistics/issues/291)

## 1. Intent

Report to the issuer the commercial acceptance or rejection of an invoice and the full payment, and report to the SPFE the full payment, its date and the due date. The message format is the one in Annex II of Order HAC/1028/2026, in UBL.

## 2. Goals

- Invoice state machine for issued and received invoices: accepted, rejected, due, fully paid, with the date and the actor of each transition.
- Outgoing status messages to the issuer and to the SPFE.
- Receipt of status messages for issued invoices, with idempotency and ordering.
- Screens for acceptance or rejection and for recording payment.

## 3. Non-goals

- Debt collection workflows or dunning letters.
- Any status the regulation does not define.

## 4. Anti-goals

- Never infer acceptance or payment from silence. Only an explicit message or an explicit user action changes the state.

## 5. Approach to decide in brainstorming

- **A. Derive state only from messages**, the regulatory view, simplest to audit.
- **B. Keep a user-facing state** that combines messages and manual payment entries, with each change tagged by its source.

Recommendation: B, with the source stored on every transition.

## 6. Requirements

1. Transitions are stored with date, actor and source (message, user, system).
2. Messages are sent once per transition and retried on failure.
3. Rules tested per group and due date: 2027, 2028 and 2029 calendars.
4. Received status messages are applied in order, and an out-of-order message is stored and applied when its predecessor arrives.

## 7. Open questions

- Which party owns payment recording when the buyer pays through another system?
- Can a rejected invoice be corrected, and does the correction create a new invoice code?
