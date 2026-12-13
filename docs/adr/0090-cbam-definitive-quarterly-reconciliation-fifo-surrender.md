# ADR 0090: EU CBAM Definitive Quarterly Reconciliation, 50 t De Minimis Guard, FIFO Certificate Surrender & NCA Settlement Cohesion

- **Status**: Accepted
- **Date**: 2026-12-13
- **Deciders**: Atlas Logistics ESG, Customs & Treasury Engineering
- **Supersedes**: None
- **Related**: [ADR 0042](0042-maritime-decarbonization-and-cbam-financial-ledger.md), [ADR 0082](0082-unified-operational-cohesion-event-backbone.md), [ADR 0086](0086-customs-cbam-duty-accrual-and-cargo-release-cohesion.md)

---

## 1. Context

ADR 0086 introduced the statutory **EU Reg. 2023/956 Annex I & II** sector classifier (`resolveCbamAnnexISector`) and certificate formula (`calculateCbamCertificatesAndLiability`) inside `customs-cbam-release.engine.ts`. However, quarterly CBAM settlement still lacked a unified reconciliation and surrender gate that:

1. Re-audits every `cbam_declaration_lines` row under Annex I & II rules (direct vs. direct+indirect scope, `3105 60 00` exclusion, 1% Fertilizer default mark-up, 2026–2034 EU ETS FAA phase-in, and `CP_origin` deduction).
2. Enforces the **50 t/year de minimis exemption** while automatically disqualifying declarations containing **Hydrogen (`2804 10 00`)** or **Electricity (`2716 00 00`)**.
3. Plans deterministic **FIFO certificate lot allocation** across `cbam_certificate_inventory`, blocking surrender with `409 CBAM_CERTIFICATE_SHORTFALL` and an actionable **NCA Purchase Quote** (`shortfall × latestEexPriceEur`) when inventory is short.
4. Atomically deducts FIFO lots, records an immutable `cbam_certificate_surrenders` row with an **Article 8 Verifier SHA-256 non-repudiation seal**, updates `cbam_declarations.status = 'CERTIFICATES_SURRENDERED'`, and publishes `cbam.certificates_surrendered` on `outboxBus`.

---

## 2. Decision (Zero-DDL Cohesion)

All required tables already exist in SQLite WAL (307 canonical operational tables: `cbam_declarations`, `cbam_declaration_lines`, `cbam_eex_quotes`, `cbam_certificate_inventory`, `cbam_certificate_surrenders`, `scm_outbox_messages`). ADR 0090 introduces **zero DDL changes**:

1. **Pure CBAM Definitive Settlement Engine (`src/scm/engines/cbam-definitive-settlement.engine.ts`)**:
   - Framework-independent (zero Drizzle, libSQL, or Fastify imports); delegates sector & certificate math to ADR 0086's `resolveCbamAnnexISector` and `calculateCbamCertificatesAndLiability`.
   - Evaluates the 50 t/year de minimis rule (strictly disabled when Hydrogen or Electricity lines are present).
   - Allocates `ACTIVE` certificate lots in strict FIFO order (`purchaseDate ASC`) and returns one of four deterministic verdicts: `READY_TO_SURRENDER`, `DE_MINIMIS_EXEMPT`, `SHORTFALL_BLOCKED`, or `ALREADY_SURRENDERED`.
2. **Orchestrator Service & Fastify v5 Routes (`src/services/cbam/cbam-definitive-settlement.service.ts`, `src/modules/cbam/definitive-settlement.routes.ts`)**:
   - Mounted under `/api/cbam/definitive-settlement` in `src/routes/index.ts`:
     - `GET /api/cbam/definitive-settlement/:declarationId/readiness` — live Annex I/II reconciliation, de minimis verdict, FIFO lot plan, and NCA shortfall quote.
     - `POST /api/cbam/definitive-settlement/:declarationId/execute` — enforces strict FIFO (`409 CBAM_CERTIFICATE_SHORTFALL` if short), deducts FIFO lots in `cbam_certificate_inventory`, inserts `cbam_certificate_surrenders` with SHA-256 payload seal, updates `cbam_declarations.status = 'CERTIFICATES_SURRENDERED'`, and publishes `cbam.certificates_surrendered` on `outboxBus`.
   - Enforces `authMiddleware`, ADR 0076 tenant scoping, 100% OpenAPI schema parity, and `route-auth-coverage`.
3. **Frontend Panel & SSE Sync**:
   - Modular `packages/frontend/src/components/Cbam/Panel/DefinitiveSettlement.tsx` wired into `CbamModule.tsx` as the **Definitive Settlement (ADR 0090)** tab.
   - Extended `sse-query-invalidation.ts` to invalidate `["cbam-declarations"]`, `["cbam-definitive-settlement"]`, and `["cbam-inventory"]` on `cbam.*` SSE events.

---

## 3. Flow

```mermaid
flowchart LR
    Decl["cbam_declarations + declaration_lines"] --> Engine["CBAM Definitive Settlement Engine (Annex I & II)"]
    Inv["cbam_certificate_inventory (FIFO Lots)"] --> Engine
    Eex["cbam_eex_quotes (Weekly EUA Price)"] --> Engine
    Engine -->|"Shortfall > 0"| Short["409 CBAM_CERTIFICATE_SHORTFALL + NCA Purchase Quote"]
    Engine -->|"<= 50t & No H2/Elec"| Exempt["DE_MINIMIS_EXEMPT (0 Certs)"]
    Engine -->|"FIFO Covered"| Surrender["Deduct FIFO Lots + SHA-256 Seal -> cbam_certificate_surrenders"]
    Surrender --> Bus["outboxBus (cbam.certificates_surrendered) -> SSE"]
```
