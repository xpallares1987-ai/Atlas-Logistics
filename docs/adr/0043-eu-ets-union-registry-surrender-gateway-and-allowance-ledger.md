# 0043. EU ETS Maritime Union Registry Surrender Gateway & Allowance Ledger

- **Status**: Accepted
- **Date**: 2026-11-28
- **Context**: Directive (EU) 2023/959, Directive 2003/87/EC (Articles 12 & 16), Commission Delegated Regulation (EU) 2019/1122 (Union Registry functioning), Maritime Operator Holding Accounts (MOHA), European Union Allowances (EUA) Surrender Obligations.
- **Quadrant**: Explanation & Architectural Decisions (`docs/adr/`)
- **See Also**: [ADR 0004](0004-zero-cost-local-architecture.md), [ADR 0009](0009-sqlite-wal-mandatory-foreign-keys.md), [ADR 0010](0010-zero-mock-live-persistence-standard.md), [ADR 0017](0017-fueleu-maritime-ets-carbon-insetting.md), [ADR 0020](0020-frontend-modular-decomposition-and-file-size-guardrails.md), [ADR 0037](0037-sqlite-wal-concurrency-and-monorepo-invariants.md), [ADR 0042](0042-maritime-decarbonization-and-cbam-financial-ledger.md)

---

## 1. Context & Problem Statement

Pursuant to **Directive (EU) 2023/959** amending **Directive 2003/87/EC**, the European Union Emissions Trading System (EU ETS) has formally expanded to encompass maritime transport emissions from commercial ships of 5,000 gross tonnage (GT) and above entering, departing from, or berthing within ports of call in the European Economic Area (EEA):

1. **Statutory Surrender Mandate & Maritime Operator Holding Accounts (MOHA)**:
   Under **Commission Delegated Regulation (EU) 2019/1122**, shipping companies operating qualifying vessels must register and maintain an active Maritime Operator Holding Account (MOHA) within the Union Registry, administered by their assigned Administering Member State (AMS) (e.g. MITECO in Spain, DEHSt in Germany). Shipping companies are legally bound to surrender general European Union Allowances (EUA) equivalent to their verified voyage emissions by **September 30** of year $N+1$.

2. **Statutory Phase-in Obligations**:
   The ETS surrender scope follows the statutory phase-in schedule:
   - **2024**: 40% of verified emissions.
   - **2025**: 70% of verified emissions.
   - **2026 onwards**: 100% of verified emissions.
   For voyages between an EU port and a non-EU port (extra-EU), exactly 50% of emissions are covered; for voyages between two EU ports (intra-EU) or at berth within an EU port, 100% of emissions are covered.

3. **Transaction Identifiers & European Commission XML Integrity**:
   Every surrender, transfer, or acquisition of EUAs must generate a globally unique **Union Registry Transaction Identifier (URTI)** adhering to the Commission standard format (`URTI-[ISO2]-[YEAR]-[TYPE]-[SEQUENCE]`). Surrenders require exportable, cryptographically signed XML audit payloads verifying the unit blocks surrendered against verified voyage MRV dossiers.

4. **Zero-Cost Sovereign Architectural Mandate**:
   Consistent with [ADR 0004](0004-zero-cost-local-architecture.md) and [ADR 0037](0037-sqlite-wal-concurrency-and-monorepo-invariants.md), the system must operate without paid third-party carbon brokers, external registry SaaS APIs, or cloud subscription fees, maintaining an embedded, deterministic SQLite WAL double-entry ledger.

---

## 2. Decision Drivers

- **Regulatory Compliance**: Exhaustive alignment with Directive (EU) 2023/959, Directive 2003/87/EC (Articles 12 & 16), and Delegated Regulation (EU) 2019/1122.
- **Transactional Atomicity (ACID)**: Guaranteed atomic settlement of EUA allowance surrenders, decrementing available MOHA balance and incrementing cumulative surrendered allowances in a single SQLite WAL transaction.
- **Auditability & Traceability**: Automated calculation of SHA-256 message digests for every Union Registry Commission XML document.
- **Pre-flight Emission Validation**: Automated calculation of voyage surrender obligations before executing registry debits, preventing non-compliance and excess surrender.
- **Live Data Binding & Zero Mocks**: Full adherence to [ADR 0010](0010-zero-mock-live-persistence-standard.md) by binding UI views directly to Fastify endpoints backed by SQLite Drizzle schemas.

---

## 3. Considered Options

1. **Option A: External Carbon Registry Broker SaaS (e.g., Vertis, ACT Financial Solutions)**:
   - *Pros*: Out-of-the-box market trading connectivity.
   - *Cons*: Violates the $0.00 zero-cost infrastructure mandate; high transaction commissions; introduces third-party dependency for statutory compliance filings.
2. **Option B: Manual Spreadsheet Logging & Union Registry Web Portal Submissions**:
   - *Pros*: No custom code implementation.
   - *Cons*: High operational risk of human error; lack of automated voyage-to-surrender reconciliation; vulnerability to late surrender penalties (€100/tCO2e + inflation indexation).
3. **Option C: Native Embedded SQLite WAL Union Registry Gateway & MOHA Ledger (Selected)**:
   - *Pros*: Completely sovereign, offline-capable double-entry ledger; automated pre-flight voyage verification; native Commission Delegated Regulation (EU) 2019/1122 XML payload generation with SHA-256 digests; 100% zero-cost.

---

## 4. Decision & Architectural Realization

We have designed, implemented, and verified the native **EU ETS Union Registry Surrender Gateway & MOHA Allowance Ledger**:

### 4.1 Database Modeling (`src/db/schema/fueleu_maritime.ts`)

Two dedicated relational tables manage MOHA balances and statutory transactions:

```typescript
export const unionRegistryAccounts = sqliteTable("union_registry_accounts", {
  id: text("id").primaryKey(), // e.g. "moha_es_atlas_med"
  accountIdentifier: text("account_identifier").notNull().unique(), // e.g. "EU-100-7412-0-88-MOHA-ES"
  accountType: text("account_type").notNull(), // MARITIME_OPERATOR_HOLDING_ACCOUNT, SURRENDER_ACCOUNT
  operatorCompanyId: text("operator_company_id").references(() => companies.id),
  administeringMemberState: text("administering_member_state").notNull(), // ISO-2: ES, DE, FR, IT
  authorizedRepresentativeName: text("authorized_representative_name").notNull(),
  authorizedRepresentativeEmail: text("authorized_representative_email").notNull(),
  euaActiveBalanceTonnes: real("eua_active_balance_tonnes").notNull().default(0),
  euaReservedBalanceTonnes: real("eua_reserved_balance_tonnes").notNull().default(0),
  euaSurrenderedTotalTonnes: real("eua_surrendered_total_tonnes").notNull().default(0),
  complianceStatus: text("compliance_status").notNull().default("COMPLIANT"),
  registryStatus: text("registry_status").notNull().default("ACTIVE_OPEN"),
  ...commonAuditFields,
});

export const unionRegistryTransactions = sqliteTable("union_registry_transactions", {
  id: text("id").primaryKey(), // e.g. "ur_tx_2026_01"
  transactionReference: text("transaction_reference").notNull().unique(), // URTI
  transactionType: text("transaction_type").notNull(), // SURRENDER_COMPLIANCE, ALLOCATION_PURCHASE
  sourceAccountId: text("source_account_id").references(() => unionRegistryAccounts.id),
  destinationAccountId: text("destination_account_id").notNull(),
  voyageId: text("voyage_id").references(() => marineVoyages.id),
  reportingYear: integer("reporting_year").notNull(),
  euaAmountTonnes: real("eua_amount_tonnes").notNull(),
  euaUnitPriceEur: real("eua_unit_price_eur").notNull(),
  totalFinancialValueEur: real("total_financial_value_eur").notNull(),
  executionStatus: text("execution_status").notNull(), // EXECUTED_SETTLED, REJECTED_INSUFFICIENT_FUNDS
  xmlAuditDigestSha256: text("xml_audit_digest_sha256").notNull(),
  xmlPayloadContent: text("xml_payload_content").notNull(),
  settledAt: text("settled_at").notNull(),
  ...commonAuditFields,
});
```

### 4.2 Domain Services & Commission XML Engine

1. **`UnionRegistrySurrenderService` (`src/modules/fueleu/union-registry-surrender.service.ts`)**:
   - `getAccounts` / `getAccountById`: Live MOHA account queries with compliance status resolution.
   - `depositEua`: Ingests allowance top-ups (market purchases / auction allocations).
   - `preflightVoyageSurrender`: Evaluates voyage route (intra-EU 100%, extra-EU 50%), reporting year phase-in percentage (40% in 2024, 70% in 2025, 100% in 2026+), verifies sufficiency of MOHA active balance, and flags deficit risks.
   - `executeSurrender`: Executes atomic deduction from `euaActiveBalanceTonnes`, increments `euaSurrenderedTotalTonnes`, stamps voyage as `SURRENDERED`, generates official URTI, builds Delegated Regulation 2019/1122 compliant XML, and records SHA-256 digest.

2. **`UnionRegistryXmlService` (`src/modules/fueleu/union-registry-xml.service.ts`)**:
   - Formats official XML conforming to Annex II of Commission Delegated Regulation (EU) 2019/1122 containing `<UnionRegistryTransaction>`, `<TransferringAccount>`, `<AcquiringAccount>`, `<UnitBlockDetails>`, and `<MaritimeComplianceDetails>`.

### 4.3 Fastify OpenAPI REST Endpoints (`src/modules/fueleu/fueleu.routes.ts`)

- `GET /api/fueleu/registry/accounts`: List all MOHA accounts and balances.
- `GET /api/fueleu/registry/accounts/:id`: MOHA statement with active, reserved, and surrendered balances.
- `POST /api/fueleu/registry/accounts/:id/deposit`: Top up EUA holdings with purchase valuation.
- `POST /api/fueleu/registry/preflight-surrender`: Validate voyage emission surrender eligibility.
- `POST /api/fueleu/registry/surrender`: Execute atomic allowance surrender and emit signed XML.
- `GET /api/fueleu/registry/transactions`: Query transaction ledger with filters by account and type.
- `GET /api/fueleu/registry/transactions/:id/xml`: Download official Commission XML document.

### 4.4 Frontend Live Data Binding (`packages/frontend/src/components/FuelEu/Tab/UnionRegistry.tsx`)

- Dynamic MOHA account KPI cards (Active Allowances, Total Surrendered, Estimated EUA Valuation).
- Pre-flight Surrender modal calculating statutory coverage, voyage distance, and verified emissions.
- Allowance Deposit dialog with live market price indexation.
- Transaction history table with one-click XML audit download and SHA-256 digest copy.

---

## 5. Consequences

### Positive
- **100% Legal Certainty**: Complete coverage of statutory EU ETS maritime surrender requirements under Directive (EU) 2023/959 and Delegated Regulation (EU) 2019/1122.
- **Double-Entry Accuracy**: Atomic updates prevent split-brain states or phantom allowance surrenders.
- **Zero Cost**: Eliminates recurring SaaS fees while providing native, offline-capable verification.
- **Audit-Ready Evidence**: Immutable SHA-256 digests ensure full traceability during accredited verifier audits (ISO 14065).

### Negative / Trade-offs
- Requires keeping statutory phase-in tables and member state national administrator catalogs up to date as regulations evolve.
