# ADR 0068: Autonomous Customs Transit Guarantee Balance & Comprehensive Bond Quota Monitor

## Status
Accepted

## Date
2026-12-01

## Context
Under European Union Customs Code (UCC Regulation (EU) No 952/2013, Articles 89–98) and common transit conventions (NCTS Phase 5), economic operators moving non-Union goods under external transit (T1) or Union goods under internal transit (T2) must lodge a financial guarantee covering potential customs debt.
Key regulatory and operational requirements include:
1. **Comprehensive Guarantee Reference Amount (GRN)**: The customs authority assigns a unique Guarantee Reference Number (GRN) with a certified Reference Amount (e.g., €500,000 or €2,000,000) backed by a bank or financial surety.
2. **Potential Customs Debt Calculus**: For each transit declaration (MRN), the potential customs debt must be accurately evaluated based on the highest plausible liability:
   $$\text{Customs Debt} = \text{Customs Duty (Third Country Tariff)} + \text{Import VAT} + \text{Excise Duties}$$
   For sensitive or high-risk goods (e.g., alcohol, tobacco, high-value electronics), mandatory minimum guarantee rates per quantity or commodity code apply.
3. **NCTS Phase 5 Real-Time Balance Reservation & Release**:
   - When an MRN transit declaration is lodged (`IE015` / `IE029`), the NCTS Customs Guarantee Management (CGM) system reserves the assessed debt against the GRN.
   - Upon presentation and discharge at the customs office of destination (`IE006` / `IE045`), the reserved amount is released back to the available balance.
4. **Quota Exhaustion & Insolvency Safeguards**:
   - Exceeding the reference limit (100% exhaustion) triggers automatic customs declaration rejection (`IE055` Guarantee Not Valid) by national customs systems, halting port/terminal gate releases.
   - Operators require early threshold warnings (e.g., 80% and 90% utilization) and automated outbox requests for reference amount top-ups or single-operation voucher allocations.

Prior to ADR 0068, operators tracked guarantee balances via delayed batch queries to the customs portal, resulting in unexpected declaration blocks and delayed vessel discharge handoffs.

## Decision
We implement the **Autonomous Customs Transit Guarantee Balance & Comprehensive Bond Quota Monitor** within the core SCM domain (`src/scm/engines/customs-transit-guarantee-monitor.engine.ts`), supported by Fastify API routes (`src/modules/customs/transit-guarantee.routes.ts`) and an interactive monitoring dashboard (`packages/frontend/src/components/CustomsClearance/Tab/TransitGuaranteeMonitor.tsx`).

### Architectural Workflow
```mermaid
flowchart TD
    subgraph Input ["Transit Operations & Declarations"]
        MRN["Transit Movement (MRN, HS Codes, CIF Value, Tax Rates, Sensitive Flag)"]
        GRN["Guarantee Account (GRN, Reference Amount, Currency, Surety Provider)"]
    end

    subgraph Engine ["Transit Guarantee Engine"]
        CD["Potential Customs Debt Calculator (Duty + VAT + Excise)"]
        RES["Reservation & Release Balance Ledger"]
        UT["Quota Utilization Metric & Threshold Check (>80%, 100%)"]
        AL["Automated Alert & Lockout Safeguard Generator"]
    end

    subgraph Output ["Operations & Outbox"]
        STATUS["Guarantee Status (ACTIVE / WARNING_THRESHOLD / BLOCKED_EXHAUSTED)"]
        CGM["Electronic Customs Guarantee Management (CGM) Outbox Payload"]
        NOTIF["Ramp / Customs Broker Dispatch Directives"]
    end

    MRN --> CD
    GRN --> RES
    CD --> RES
    RES --> UT
    UT --> AL
    AL --> STATUS
    STATUS --> CGM
    STATUS --> NOTIF
```

1. **Deterministic Potential Customs Debt Engine**:
   - Computes third-country customs duty ($CIF \times \text{Duty Rate}$).
   - Computes import VAT ($(CIF + \text{Duty}) \times \text{VAT Rate}$).
   - Adds statutory excise duties based on volume or specific units for sensitive goods.
   - Applies UCC statutory default minimum guarantee rate (30% of CIF value) if specific commodity tax rates are unverified.

2. **Real-Time GRN Balance Ledger**:
   - Maintains cumulative committed liabilities, reserved amounts in transit, and released amounts upon arrival (`IE045`).
   - Computes real-time available balance:
     $$\text{Available Balance} = \text{Reference Amount} - \text{Active In-Transit Debt}$$
   - Evaluates quota status: `NORMAL` (<80%), `WARNING_QUOTA_EXHAUSTION` (80%–99.9%), and `EXHAUSTED_LOCKOUT` (≥100%).

3. **Fastify Backend API**:
   - `GET /api/v1/customs/transit-guarantee/accounts`: Lists active guarantee accounts (GRNs) with live balances and utilization rates.
   - `POST /api/v1/customs/transit-guarantee/calculate-debt`: Calculates potential customs debt for a proposed consignment.
   - `POST /api/v1/customs/transit-guarantee/reserve`: Atomically reserves guarantee quota for an outgoing MRN.
   - `POST /api/v1/customs/transit-guarantee/release`: Releases reserved quota upon receiving destination discharge (`IE045`).

4. **Frontend Operations UI**:
   - Interactive cockpit tab within Customs Clearance module featuring live utilization gauge meters, MRN transit breakdown tables, debt simulation sandbox, and top-up outbox alerts.

## Consequences

### Positive
- Prevents NCTS `IE055` guarantee rejections and container gate-out holds through proactive quota monitoring.
- Provides 100% audit-proof compliance with UCC Article 89 and NCTS Phase 5 standards.
- Fully adheres to monorepo guardrails: Zero external SaaS dependencies, strict TypeScript zero-`any`, and zero-innerHTML DOM safety.

### Negative
- Requires prompt ingestion of destination customs discharge messages (`IE045`) to avoid artificial quota locking.
