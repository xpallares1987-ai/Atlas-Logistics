# B2B E-Invoicing Phase 5: Private Exchange Platform (PPI)

> **Status:** Draft, conditional. Only proceeds if the phase 0 decision (#293) chooses to operate a private platform. Requires brainstorming and approval before planning.
> **Date:** 2026-12-26
> **Parent:** [roadmap](2026-12-26-b2b-einvoicing-roadmap.md)
> **Tracking issue:** [#293](https://github.com/xpallares1987-ai/Atlas-Logistics/issues/293)

## 1. Intent

If Atlas operates as a private exchange platform, it takes on the obligations of article 13 of RD 238/2026 from 2027-10-06. This phase lists those obligations as requirements and must be complete before that date.

## 2. Obligations to cover (from issue #293)

1. Transmit in the admitted syntaxes, with validation before sending.
2. Send a faithful UBL copy to the SPFE at the same time as the original.
3. Publish a public lookup so customers can choose Atlas as their entry point.
4. Transform between all admitted formats.
5. Exchange status messages without delay.
6. Interconnect with other platforms that ask for it.
7. Retrieve documents automatically from the SPFE for long-term retention.

## 3. Goals

- Each obligation above has a test and an owner.
- Interconnection uses the same message contracts as phase 3.

## 4. Non-goals

- Acting as a platform for non-Spanish invoices.

## 5. Gate

If phase 0 chooses option (a), this spec is closed with a pointer to the decision record and no further work is done here.

## 6. Open questions

- Scope of format transformation: all admitted syntaxes, or only those used by connected customers?
- Operating cost and hosting for a platform that must be available continuously.
