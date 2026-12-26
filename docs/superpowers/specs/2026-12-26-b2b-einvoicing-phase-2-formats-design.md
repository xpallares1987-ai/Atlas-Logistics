# B2B E-Invoicing Phase 2: Structured Formats (EN 16931)

> **Status:** Draft. Requires brainstorming and approval before planning.
> **Date:** 2026-12-26
> **Parent:** [roadmap](2026-12-26-b2b-einvoicing-roadmap.md)
> **Tracking issue:** [#289](https://github.com/xpallares1987-ai/Atlas-Logistics/issues/289)

## 1. Intent

Produce and read structured electronic invoices that follow the EN 16931 semantic model in one of the syntaxes the regulation admits: UBL, CII, EDIFACT or Facturae. A PDF alone does not comply. This phase supplies the document that phases 3 and 4 transmit.

## 2. Goals

- Generate UBL invoices that pass EN 16931 and the Spanish profile validation.
- Validate every generated and received document, with actionable errors.
- Keep the mandatory content of the invoicing regulation on every document.

## 3. Non-goals

- Transmission to any platform (phase 3).
- Support for every syntax on day one. Additional syntaxes are added only when a customer requires them.

## 4. Anti-goals

- Never send a document that failed validation. A validation failure blocks issuance and says which rule failed.

## 5. Approach to decide in brainstorming

- **A. Build a UBL generator and validator in-house** from the schema and EN 16931 rules.
- **B. Use an established validation library or service** for the rule checks, and keep generation in-house.

Recommendation: decide after comparing licensing and offline use; both options must keep the validator running locally in CI.

## 6. Requirements

1. UBL is the primary syntax; the schema and rule-set versions are recorded per document.
2. Validation against the EN 16931 rules and the Spanish profile, using official example files as test fixtures.
3. Receiving: parse the admitted syntaxes supported in this phase, and reject unsupported ones with a clear error.
4. The file keeps its original bytes and a hash, so later copies can prove integrity.
5. No business logic inside the parser; mapping to the invoice model is a separate step.

## 7. Open questions

- Which customers need EDIFACT, CII or Facturae in addition to UBL?
- Does Atlas need format conversion (for example UBL to CII) for the PPI case in phase 5?
