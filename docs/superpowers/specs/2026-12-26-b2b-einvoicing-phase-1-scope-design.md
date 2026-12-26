# B2B E-Invoicing Phase 1: Scope, Calendar and Per-Tenant Applicability

> **Status:** Draft. Requires brainstorming and approval before planning.
> **Date:** 2026-12-26
> **Parent:** [roadmap](2026-12-26-b2b-einvoicing-roadmap.md)
> **Tracking issue:** [#288](https://github.com/xpallares1987-ai/Atlas-Logistics/issues/288)

## 1. Intent

Determine, for each tenant, whether and from when the mandatory e-invoicing obligation applies, and apply the transitional rules. The result drives every later phase: which invoices must be issued electronically, in which format and with which PDF companion.

## 2. Goals

- Store the inputs that decide applicability: prior-year VAT turnover, entity type, and the establishment of the buyer.
- Compute the applicable date and the obligation set from those inputs, with the rule that produced it.
- Show each tenant its applicable date and what it means, without assuming any value.

## 3. Non-goals

- Issuing or sending invoices (phase 3).
- Status and payment reporting (phase 4).
- VeriFactu record keeping.

## 4. Anti-goals

- No default turnover value. A tenant without an entered turnover sees "not determined", never a guessed category.
- No silent change of applicable date when turnover changes; the change is recorded with its effective year.

## 5. Approach to decide in brainstorming

- **A. Rules table in code**, versioned, with one test per boundary date and threshold (EUR 8,000,000 exactly falls under "rest").
- **B. Rules table in the database**, editable by an administrator. Easier to update after an AEAT change; needs an audit trail.

Recommendation: A for the first delivery, because the regulation is fixed and changes need a code review anyway.

## 6. Requirements

1. Per-tenant record: prior-year VAT turnover, legal form or entity type, income-attribution flag, establishment of the buyer.
2. Applicability function: input record plus reference date returns the obligation set and the rule identifier.
3. Companion PDF: required only for the EUR 8M+ group from 2027-10-06 to 2028-10-05.
4. Tests: boundaries at 2027-10-06, 2028-10-06, 2029-10-06 and at EUR 8,000,000 exactly.
5. Dashboard notice per tenant with its applicable date, shown only when the inputs are complete.

## 7. Open questions

- Who maintains the turnover figure, and how often is it refreshed?
- How are establishments in more than one Member State or group entities treated? To confirm against RD 238/2026 articles 3 and 4.
