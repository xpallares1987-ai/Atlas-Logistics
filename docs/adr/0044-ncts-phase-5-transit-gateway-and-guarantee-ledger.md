# 0044. Sovereign NCTS Phase 5 Transit Gateway & Comprehensive Guarantee Ledger

- **Status**: Accepted
- **Date**: 2026-11-29
- **Context**: Atlas Logistics Architecture, Regulatory Compliance, Customs Brokerage, Common Transit Convention (CTC), Union Customs Code (UCC)
- **Quadrant**: Explanation & Architectural Decisions (`docs/adr/`)
- **See Also**: [ADR 0004](0004-zero-cost-local-architecture.md), [ADR 0009](0009-sqlite-wal-mandatory-foreign-keys.md), [ADR 0010](0010-zero-mock-live-persistence-standard.md), [ADR 0028](0028-customs-brokerage-dua-mrn-disbursements-and-cbam-compliance.md), [ADR 0037](0037-sqlite-wal-concurrency-and-monorepo-invariants.md), [ADR 0038](0038-customs-mtls-and-regulatory-filing-gateway.md)

---

## 1. Context & Problem Statement

Cross-border freight logistics across the European Union, the European Free Trade Association (EFTA), the United Kingdom, and Common Transit Convention (CTC) partner countries mandates electronic declaration and tracking of customs transit operations through **NCTS Phase 5** (New Computerised Transit System Phase 5):

1. **Mandatory Transit Regimes**:
   - **T1 Procedure (External Union Transit)**: Governs the customs-supervised movement of non-Union goods within the customs territory of the Union without payment of import customs duties or other commercial charges.
   - **T2 Procedure (Internal Union Transit)**: Governs Union goods moving from one point to another within the customs territory through a non-EU common transit country (e.g. Switzerland or the United Kingdom) without losing their Union status.
2. **Transition from NCTS Phase 4 to Phase 5**:
   - Modernized under the EU Union Customs Code (Regulation (EU) 2015/2446 and Delegated/Implementing Acts).
   - Introduces strict XSD schema validation, hierarchical multi-item goods data models, mandatory digital signatures (XMLDSig), and precise message types (`CC015C` Transit Declaration, `CC029C` Release for Transit, `CC007A` Arrival Advice at Destination, and `CC025A` Transit Discharge).
3. **Comprehensive Guarantee Monitoring (`customs_guarantees`)**:
   - In accordance with UCC Article 89, every transit movement requires an active customs guarantee (Individual or Comprehensive with Guarantee Reference Number - GRN).
   - Guarantee liability must be automatically reserved upon departure declaration (`CC015C`) and immediately liberated upon destination arrival verification and customs discharge (`CC025A`).

Under Atlas Logistics' **$0.00 zero-cost infrastructure mandate**, the NCTS Phase 5 gateway must operate without commercial third-party EDI providers or paid cloud microservices, utilizing an embedded pure TypeScript XML synthesis engine, SQLite WAL persistence, and local cryptographic mTLS simulation.

---

## 2. Decision Drivers

- **Regulatory Compliance**: Full adherence to UCC Art. 226-236, CTC guidelines, and DG TAXUD NCTS Phase 5 technical specifications.
- **Zero-Mocks Standard (ADR 0010)**: All UI views, state transitions, and background jobs must operate on physical SQLite WAL records.
- **Financial Risk Mitigation**: Real-time guarantee tracking prevents fiscal penalties and blockage of corporate customs bonds (GRN).
- **Cryptographic Auditability**: SHA-256 message digests for every outbound and inbound XML document ensure tamper-proof evidentiary records.
- **Modular Maintainability**: Pure domain calculations isolated from Fastify controllers and React components, maintaining modules strictly under 1,000 lines (ADR 0020).

---

## 3. Considered Options

- **Option 1: Outsource NCTS Messaging to SaaS EDI Broker**:
  - *Pros*: Ready-made connections to national customs administrations.
  - *Cons*: Violates the $0.00 zero-cost architectural mandate and introduces external vendor lock-in.
- **Option 2: Internal Monolithic Fastify Route Handlers**:
  - *Pros*: Quick initial implementation.
  - *Cons*: Tightly couples XML synthesis, cryptographic signing, and database persistence, violating single responsibility and test isolation.
- **Option 3: Pure Domain Engine with Typed SQLite Schema & Fastify Gateway (Chosen)**:
  - *Pros*: Clean separation of concerns, zero dependencies for XML generation, 100% testable via unit tests, deterministic SQLite WAL guarantee tracking, and zero infrastructure cost.

---

## 4. Architectural Decision & System Design

```mermaid
flowchart TD
    Declarant["Customs Declarant / Operator"] -->|Create T1/T2| Cockpit["NctsTransit Cockpit UI"]
    Cockpit -->|POST /api/customs/ncts/operations| FastifyRouter["NCTS Fastify Router"]
    
    subgraph Engine ["Pure Domain Engine (src/scm/engines/ncts-p5.engine.ts)"]
        CC015C["buildCc015cXml()"]
        CC007A["buildCc007aXml()"]
        Parser["parseNctsResponseXml()"]
    end
    
    subgraph Storage ["SQLite WAL Persistence"]
        Ops["ncts_transit_operations"]
        Msgs["ncts_message_transmissions"]
        Guar["customs_guarantees (GRN)"]
    end
    
    FastifyRouter --> CC015C
    FastifyRouter --> Ops
    FastifyRouter --> Guar
    
    FastifyRouter -->|Simulated/Live mTLS| CustomsHub["National Customs Authority (AEAT / DG TAXUD)"]
    CustomsHub -->|CUSRES XML (CC029C / CC025A)| FastifyRouter
    FastifyRouter --> Parser
    Parser --> Msgs
    Parser --> Ops
    Ops -->|Liberate Bond| Guar
```

### A. Data Modeling (`src/db/schema/ncts_transit.ts`)

1. **`ncts_transit_operations`**:
   - `id`: Unique identifier (`ncts_op_...`).
   - `tenantId`: Application multi-tenancy discriminator.
   - `shipmentId`: Reference to parent freight shipment.
   - `clearanceId`: Optional reference to customs clearance dossier.
   - `lrn`: Local Reference Number (`LRN-YYYY-OFFICE-SEQ`).
   - `mrn`: 18-character official Movement Reference Number (`26ES...`).
   - `declarationType`: `"T1"`, `"T2"`, `"T2F"`, or `"TIR"`.
   - `transitStatus`: State machine (`DRAFT`, `SUBMITTED`, `RELEASED_FOR_TRANSIT`, `ARRIVED_AT_DESTINATION`, `UNDER_INSPECTION`, `DISCHARGED_COMPLETED`, `REJECTED`).
   - `customsOfficeOfDeparture`: E.g., `ES000801` (Port of Barcelona).
   - `customsOfficeOfDestination`: E.g., `FR000240` (Paris CDG).
   - `guaranteeReferenceNumber`: Foreign key referencing active `customs_guarantees`.
   - `guaranteeAmountEur`: Financial bond coverage reserved.
   - `holderOfTransitEori`, `consigneeEori`, `carrierEori`: Official trader identification codes.
   - `totalGrossMassKg`, `numberOfPackages`, `containerNumber`, `sealNumber`.
   - `expectedArrivalDate`, `actualArrivalDate`, `dischargeDate`.

2. **`ncts_message_transmissions`**:
   - Itemized audit log storing full XML payloads, message type (`CC015C`, `CC029C`, `CC007A`, `CC025A`), SHA-256 digests, and response status codes.

### B. Pure Calculation Engine (`src/scm/engines/ncts-p5.engine.ts`)

- **`buildCc015cXml`**: Generates DG TAXUD compliant XML for departure declaration.
- **`buildCc007aXml`**: Generates arrival notification XML for authorized consignee / destination office.
- **`parseNctsResponseXml`**: Parses official responses, extracting assigned MRN, routing status, and discharge confirmations.

### C. Guarantee Lifecycle & Invariants

1. **Reservation Invariant**: A transit declaration cannot transition to `SUBMITTED` unless the associated guarantee has `balanceEur >= guaranteeAmountEur`.
2. **Atomic Deduction**: Upon `CC015C` transmission, the guarantee balance is decremented and `transit_operations.guaranteeAmountEur` is locked.
3. **Liberation Invariant**: Upon destination arrival verification and `CC025A` discharge, the guarantee amount is restored to the active guarantee facility.

---

## 5. Consequences & Compliance

### Positive:
- **Full UCC / CTC Compliance**: Atlas Logistics can orchestrate European multimodal bonded corridors seamlessly.
- **Financial Protection**: Real-time guarantee balance ledger eliminates risk of over-allocating customs bonds.
- **Auditable & Tamper-Proof**: Immutable message logs with SHA-256 signatures satisfy the 5-year statutory audit retention requirement.

### Negative / Trade-Offs:
- Requires continuous maintenance of customs office reference tables (UN/LOCODE to customs office codes).
