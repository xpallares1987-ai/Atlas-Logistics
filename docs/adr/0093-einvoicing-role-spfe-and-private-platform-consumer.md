# ADR 0093: E-Invoicing Role: SPFE Consumer, Not a Private Exchange Platform

- **Status**: Accepted
- **Date**: 2026-12-26
- **Deciders**: Atlas Logistics product owner
- **Supersedes**: None
- **Related**: [B2B e-invoicing roadmap](../superpowers/specs/2026-12-26-b2b-einvoicing-roadmap.md), [phase 5 draft spec](../superpowers/specs/2026-12-26-b2b-einvoicing-phase-5-ppi-design.md), issues [#292](https://github.com/xpallares1987-ai/Atlas-Logistics/issues/292) and [#293](https://github.com/xpallares1987-ai/Atlas-Logistics/issues/293)

---

## Context and Problem Statement

Royal Decree 238/2026 and Order HAC/1028/2026 make B2B electronic invoicing mandatory in Spain, starting 2027-10-06 for businesses with prior-year VAT turnover above EUR 8,000,000. Invoices are exchanged either through the AEAT public solution (SPFE) or through private exchange platforms (PPI). The roadmap (§3, phase 0) blocks every phase on one question: does Atlas act as its own PPI, or does it consume an exchange channel?

## Decision Drivers

- A PPI carries the extra obligations of article 13 of RD 238/2026: a simultaneous faithful copy to the SPFE, public lookup, conversion between formats and interconnection with other platforms.
- That backlog would have to be complete before 2027-10-06.
- The SPFE is free, accepts UBL / EN 16931 and keeps the universal repository of originals or faithful copies.

## Considered Options

1. Atlas consumes the SPFE as its exchange channel.
2. Atlas operates its own private exchange platform (PPI).

## Decision Outcome

Chosen option: **1, Atlas consumes the SPFE**. The owner decided this in issue #293 on 2026-12-26 and closed the issue as not planned. A PPI implies investment and additional obligations that belong to the businesses themselves, while the SPFE is free. If that reasoning changes, #293 is reopened and this ADR is superseded.

### Consequences

- **Good**: Phase 5 (PPI) is dropped. The article 13 obligations do not apply to Atlas. Phases 1 to 4 are the full path to 2027-10-06.
- **Good**: Phase 3 builds the SPFE client behind a provider-neutral channel port (roadmap §5), so a third-party private platform can be added later as another adapter without changing the domain model.
- **Bad**: Atlas depends on the availability of the SPFE and on the publication of its technical specifications (see References).

## References

- BOE, Real Decreto 238/2026: <https://boe.es/boe/dias/2026/03/31/pdfs/BOE-A-2026-7295.pdf>
- BOE, Orden HAC/1028/2026: <https://www.boe.es/buscar/act.php?id=BOE-A-2026-20587>
- AEAT, public solution page: <https://sede.agenciatributaria.gob.es/Sede/iva/factura-electronica/cuestiones-generales/solucion-publica-facturacion-electronica.html>
- **SPFE technical specification: not yet published as of 2026-12-29.** The AEAT public solution page (last updated 2026-10-13) names UBL and EN 16931 but links to no versioned technical specification and mentions no test environment. Issue #292 stays open until a version is published and recorded here.
