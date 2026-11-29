# ADR 0047: DCSA Electronic Bill of Lading (eBL) Title Transfer & Decentralized Trust Engine

- **Status**: Accepted
- **Date**: 2026-11-29
- **Deciders**: Architecture Council, Maritime Operations Lead, Legal & Trade Compliance Officer
- **Tags**: `dcsa`, `ebl`, `mletr`, `smart-contracts`, `trade-finance`, `decentralized-identity`, `zero-cost`

---

## 1. Context and Problem Statement

Ocean bills of lading (B/L) are foundational negotiable instruments representing legal title to global freight. Historically, paper bills of lading have introduced immense friction: courier delays (3 to 10 days), documentation loss, demurrage accumulation at destination ports, and susceptibility to paper forgery. 

To eliminate paper, the Digital Container Shipping Association (DCSA) released the **DCSA eBL Standard v3.0**, aligned with the **UNCITRAL Model Law on Electronic Transferable Records (MLETR)** and the UK Electronic Trade Documents Act 2023. However, practical enterprise adoption faces severe challenges:

1. **Vendor Lock-In & Interoperability Barriers**: Existing commercial eBL solutions (CargoX, Wave BL, Bolero, edoxOnline) operate as closed proprietary networks, requiring recurring per-document SaaS fees ($25 to $100 per B/L issued) and charging counter-parties to transfer title.
2. **Blockchain Gas Cost & Volatility**: Public blockchain-based eBL solutions suffer from gas price volatility and network latency, violating Atlas-Logistics' zero-cost sovereign infrastructure mandate.
3. **Decentralized Custody & Endorsement State Validation**: Negotiable eBLs require a rigorous cryptographic state machine guaranteeing that only the legitimate current title holder can endorse, pledge to a financing bank (under documentary Letter of Credit UCP 600 / eUCP), or surrender the e-title to the carrier for cargo release.

Atlas-Logistics requires an in-house, zero-cost, sovereign DCSA eBL Title Transfer & Decentralized Trust Engine operating in SQLite WAL mode with SHA-256 Merkle hash-linked DAGs and W3C Decentralized Identifiers (DIDs).

---

## 2. Decision Drivers

- **Zero-Cost Sovereign Infrastructure**: $0.00 external SaaS or blockchain gas costs; all cryptographic hashing and state verification run in local TypeScript engines.
- **Strict DCSA eBL v3.0 State Machine**: Full adherence to DCSA document statuses (`DRAFT`, `ISSUED`, `SURRENDERED_FOR_AMENDMENT`, `SURRENDERED_FOR_DELIVERY`, `ACCOMPLISHED`, `VOID`).
- **UNCITRAL MLETR Functional Equivalence**: Ensure singularity (no double-spending of title), control (exclusive holder custody), and integrity (tamper-evident hash-linked endorsement blocks).
- **Decentralized Identity (W3C DID)**: Represent carriers, shippers, banks, and consignees with standard DIDs (e.g., `did:ebl:carrier:mscu`, `did:ebl:bank:santander`).
- **Fastify & Relational Parity**: Native REST APIs and live SQLite WAL tables seamlessly integrated into the operations cockpit.

---

## 3. Considered Options

- **Option 1**: Commercial Closed-Loop eBL SaaS Integration (Wave BL / CargoX API).
  - *Rejected*: Incurs per-document fees, forces trading partners to subscribe to proprietary networks, and violates sovereign architecture.
- **Option 2**: Public Permissionless Blockchain (Ethereum / Polygon Smart Contracts).
  - *Rejected*: Unpredictable gas fees, fiat on-ramp regulatory overhead, and unnecessary external dependency.
- **Option 3 (Selected)**: Sovereign DCSA eBL Title Transfer & Decentralized Trust Engine.
  - *Accepted*: Utilizes local SQLite WAL storage, Merkle hash-linked blocks (`previousHash` -> `txHash`), W3C DIDs, and pure TypeScript validation engines.

---

## 4. Decision Outcome

We implement a sovereign, zero-cost **DCSA Electronic Bill of Lading (eBL) Title Transfer & Decentralized Trust Engine** comprising:
1. **Drizzle Relational Schema (`mletr_transferable_records` & `mletr_endorsements_ledger`)**: Relational tables modeling transferable titles, W3C DIDs, block sequences, and cryptographic signatures.
2. **Pure Domain Lifecycle Engine (`src/scm/engines/dcsa-ebl-lifecycle.engine.ts`)**: Enforces legal state machine transitions, computes canonical SHA-256 eBL hashes, and validates 100% cryptographic integrity across the endorsement chain.
3. **Backend Service & Fastify REST API (`src/services/dcsa/dcsa-ebl.service.ts` & `src/routes/carrier/dcsa-ebl.routes.ts`)**: Exposes endpoints for issuance, special endorsements, bank pledges, surrenders, and carrier accomplishments.
4. **Frontend Operations Cockpit Tab (`packages/frontend/src/components/SmartContracts/Tab/EblTitleTransfer.tsx`)**: High-contrast operations tab in `SmartContractsModule.tsx` providing real-time title tracking, DID inspection, and one-click endorsement workflows.

```mermaid
sequenceDiagram
    autonumber
    actor Carrier as Ocean Carrier (did:ebl:carrier:mscu)
    actor Shipper as Exporter / Shipper (did:ebl:shipper:c-1)
    actor Bank as Financing Bank (did:ebl:bank:santander)
    actor Consignee as Consignee / Buyer (did:ebl:consignee:c-2)
    
    Carrier->>Shipper: 1. Issue DCSA eBL v3.0 (Block #0, Status: ISSUED)
    Shipper->>Bank: 2. Pledge Title under L/C UCP 600 (Block #1, PLEDGE_TO_BANK)
    Bank->>Consignee: 3. Special Endorsement upon Payment (Block #2, SPECIAL_ENDORSEMENT)
    Consignee->>Carrier: 4. Surrender for Delivery at POD (Block #3, SURRENDER_FOR_DELIVERY)
    Carrier->>Consignee: 5. Container Released & eBL Accomplished (Status: ACCOMPLISHED)
```

---

## 5. System Architecture & Component Specifications

### A. DCSA eBL Lifecycle State Machine

| Current Status | Permitted Action | Target Status | Required Actor |
|---|---|---|---|
| `DRAFT` | `ISSUE` | `ISSUED` | Ocean Carrier |
| `ISSUED` | `ENDORSE` | `ENDORSED` | Legitimate Title Holder (Shipper) |
| `ISSUED` / `ENDORSED` | `PLEDGE` | `PLEDGED` | Legitimate Title Holder |
| `PLEDGED` | `RELEASE_PLEDGE` / `ENDORSE` | `ENDORSED` | Financing Bank |
| `ISSUED` / `ENDORSED` | `SURRENDER_DELIVERY` | `SURRENDERED` | Final Title Holder (Consignee) |
| `SURRENDERED` | `ACCOMPLISH` | `ACCOMPLISHED` | Ocean Carrier Release Desk |
| Any (pre-accomplished) | `VOID` | `VOIDED` | Carrier (Switch to paper B/L) |

### B. Pure Domain Calculation Engine (`src/scm/engines/dcsa-ebl-lifecycle.engine.ts`)

- **`validateEblTransition`**: Asserts that only the current legitimate title holder can initiate an endorsement or surrender.
- **`computeCanonicalEblHash`**: Produces deterministic SHA-256 genesis hashes over DCSA v3.0 JSON payloads (standardizing key order and eliminating whitespace drift).
- **`verifyEndorsementChainIntegrity`**: Validates the sequential Merkle chain across all blocks (`previousHash === parent.txHash` and recomputes block hash), detecting any out-of-order manipulation or tampering.

### C. Fastify REST Endpoints (`/api/dcsa/ebl`)

- `POST /issue`: Issues DCSA eBL v3.0 document with genesis block.
- `POST /:id/endorse`: Transfers title via special endorsement or bank pledge.
- `POST /:id/surrender`: Surrenders title to carrier for cargo delivery.
- `POST /:id/accomplish`: Carrier authorizes cargo discharge and accomplishes eBL.
- `GET /records`: Lists all transferable eBLs with optional shipment filtering.
- `GET /records/:id`: Retrieves complete eBL record with full endorsement blocks.
- `GET /records/:id/verify`: Returns cryptographic chain integrity verification report.

---

## 6. Consequences & Compliance

### Positive:
- **Cost Elimination**: Operates at $0.00 SaaS cost, saving forwarders substantial fees per bill of lading.
- **Transit Velocity**: Enables instant, zero-latency digital title transfer, eliminating courier wait times and port demurrage.
- **UNCITRAL MLETR & DCSA Compliance**: Ensures global legal enforceability and adherence to open international transport standards.
- **Cryptographic Auditability**: Immutable SHA-256 Merkle chain provides non-repudiable legal evidence for trade finance disputes.

### Negative / Trade-Offs:
- Requires trading partners to understand and adopt decentralized identifiers (DIDs) for automated key exchange.

---

## 7. References
- [AGENTS.md: Development Guidelines and Repository Guardrails](../../AGENTS.md)
- [ADR 0020: Modular Frontend Architecture & File Size Guardrails](0020-frontend-modular-decomposition-and-file-size-guardrails.md)
- [ADR 0038: Customs Filings & DCSA v3.0 Container Lifecycles](0038-customs-mtls-and-regulatory-filing-gateway.md)
- [ADR 0046: Intermodal Rail & Barge Corridor Dispatch Engine](0046-intermodal-rail-and-barge-corridor-dispatch-engine.md)
