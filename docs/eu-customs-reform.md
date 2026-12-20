# EU customs reform — distance sales

Implementation: `src/modules/customs/eu-distance-sales.ts` (pure logic +
tests). Verified against official sources on 2026-12-20.

## Already in force

| Obligation | Amount / fields | Conditions | From | Official source |
|---|---|---|---|---|
| Temporary customs duty | EUR 3 per item | Consignment intrinsic value ≤ EUR 150; IOSS VAT-exempt importation or postal consignment | 2026-07-01 until 2028-07-01 | Council Regulation (EU) 2026/382, Art. 2 — https://eur-lex.europa.eu/eli/reg/2026/382/oj/eng |
| Union handling fee | EUR 2 per item | Distance sales to an EU customer; **no value threshold** (also above EUR 150) | 2026-11-01 | Regulation (EU) 2026/2108, Art. 20(2); Commission Delegated Regulation (EU) 2026/2152, Arts. 1–2 — https://eur-lex.europa.eu/eli/reg_del/2026/2152/oj |
| Product identifiers (PID) | M-PID (C127) + NS-PID (C128) mandatory; S-PID (C129) where one exists, else exemption Y081 | Goods sold in distance sales; voluntary from 2026-07-01, mandatory and enforced from 2026-11-01 | 2026-11-01 | Commission Delegated Regulation (EU) 2026/1022 — https://eur-lex.europa.eu/eli/reg_del/2026/1022/oj/eng ; DG TAXUD — https://taxation-customs.ec.europa.eu/news/product-identifiers-e-commerce-imports-mandatory-1-november-2026-2026-11-03_en |

An **item** groups goods sharing the same tariff classification,
description and, where declared, origin. Quantity alone does not
multiply either charge: five identical T-shirts on one line are one item.

## Future milestones (not yet applicable)

| Date | Milestone | Official source |
|---|---|---|
| 2028-07-01 | EU Customs Data Hub operational for e-commerce goods; temporary EUR 3 duty ends, normal tariffs apply | Council press release 2026-03-26 — https://www.consilium.europa.eu/en/press/press-releases/2026/03/26/eu-customs-council-and-parliament-agree-on-landmark-reform/ |
| 2034-03-01 | All movements of goods brought into the EU Customs Data Hub scope | Same Council press release |

## Notes

- The EUR 2 handling fee is **not** limited to consignments up to
  EUR 150; that threshold belongs only to the temporary EUR 3 duty.
- A lower handling fee for goods released from customs warehouses for
  distance sales is foreseen from 2028-07-01 (Regulation (EU) 2026/2108,
  Art. 20(4)); its amount is not set yet, so it is not modelled.
- Legislative state: the reform regulation (EU) 2026/2108 was adopted
  (16 September 2026); the amounts above are set by adopted regulations,
  not by a political agreement alone.
