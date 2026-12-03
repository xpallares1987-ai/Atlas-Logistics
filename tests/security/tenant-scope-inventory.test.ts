/**
 * @file tenant-scope-inventory.test.ts
 * @description Ratchet for tenant isolation (ADR 0076). Every route file must
 * either scope its queries with the tenancy helpers, be listed as holding no
 * tenant data, or be listed as still pending list-endpoint scoping. The
 * pending list may only shrink: a file that adopts the helpers must leave it,
 * and a new route file fails until it is classified.
 * @module @atlas/tests/security/tenant-scope-inventory
 * @see {@link docs/adr/0076-central-tenant-isolation-guard.md}
 */

import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

// ============================================================================
// 1. CLASSIFICATION
// ============================================================================

/** Route files that hold no tenant-owned data, with the reason. */
const NO_TENANT_DATA: Readonly<Record<string, string>> = {
  "src/routes/admin.routes.ts": "ADMIN-only plugin hook",
  "src/routes/admin-db.routes.ts": "ADMIN-only plugin hook",
  "src/routes/admin-seed.routes.ts": "ADMIN-only plugin hook (outside tests)",
  "src/routes/health.routes.ts": "liveness and readiness probes",
  "src/routes/auth.routes.ts": "the caller's own identity and sessions",
  "src/modules/passkeys/passkeys.routes.ts":
    "the caller's own WebAuthn credentials",
};

/** Route files whose list queries are scoped inside the service they call. */
const SCOPED_IN_SERVICE: Readonly<Record<string, string>> = {
  "src/modules/claims/claims.routes.ts":
    "src/modules/claims/cargo-claim.service.ts",
};

/**
 * Route files whose by-id access is covered by the central guard but whose
 * list endpoints are not yet scoped to the caller's company. Remove a file
 * from this list in the PR that scopes it.
 */
const PENDING_LIST_SCOPING: readonly string[] = [
  "src/modules/aeo-security/aeo-security.routes.ts",
  "src/modules/air-cargo/air-cargo.routes.ts",
  "src/modules/air-freight/uld-dispatch.routes.ts",
  "src/modules/bulk-operations/bulk-operations.routes.ts",
  "src/modules/bulk-operations/liquid-ullage.routes.ts",
  "src/modules/carbon-insetting/carbon-insetting.routes.ts",
  "src/modules/carbon/carbon-insetting-glec.routes.ts",
  "src/modules/cargo-insurance/cargo-insurance.routes.ts",
  "src/modules/cbam/cbam.routes.ts",
  "src/modules/chartering/chartering-laytime.routes.ts",
  "src/modules/cold-chain/cold-chain.routes.ts",
  "src/modules/cross-border/cross-border.routes.ts",
  "src/modules/customs-warehouse/customs-warehouse.routes.ts",
  "src/modules/customs/customs-pca.routes.ts",
  "src/modules/customs/customs-valuation.routes.ts",
  "src/modules/customs/dual-use-control.routes.ts",
  "src/modules/customs/ftz-optimizer.routes.ts",
  "src/modules/customs/in-bond.routes.ts",
  "src/modules/customs/transit-guarantee.routes.ts",
  "src/modules/dangerous-goods/dangerous-goods.routes.ts",
  "src/modules/dangerous-goods/marine-pollutant-spill.routes.ts",
  "src/modules/demurrage-dispute/demurrage-dispute.routes.ts",
  "src/modules/demurrage-dispute/demurrage-ocr-auditor.routes.ts",
  "src/modules/demurrage-dispute/fmc-demurrage.routes.ts",
  "src/modules/efirma/efirma.routes.ts",
  "src/modules/erp-integrations/erp-integrations.routes.ts",
  "src/modules/fueleu/fueleu.routes.ts",
  "src/modules/general-average/general-average.routes.ts",
  "src/modules/iata-one-record/iata-one-record.routes.ts",
  "src/modules/incoterms/incoterms.routes.ts",
  "src/modules/intermodal/dry-port-allocator.routes.ts",
  "src/modules/intermodal/inland-barge.routes.ts",
  "src/modules/maritime/feeder-stowage-lashing.routes.ts",
  "src/modules/maritime/port-call-jit.routes.ts",
  "src/modules/notifications/notifications.routes.ts",
  "src/modules/ocean-booking/ocean-booking.routes.ts",
  "src/modules/port-congestion/port-congestion.routes.ts",
  "src/modules/rail/cim-smgs.routes.ts",
  "src/modules/rail/rail-gauge-axle.routes.ts",
  "src/modules/rail/rail.routes.ts",
  "src/modules/reefer/reefer-cold-treatment.routes.ts",
  "src/modules/road-freight/road-freight.routes.ts",
  "src/modules/smart-contracts/smart-contracts.routes.ts",
  "src/modules/stowage/stowage.routes.ts",
  "src/modules/trade-finance/trade-finance.routes.ts",
  "src/modules/treasury/treasury.routes.ts",
  "src/routes/addresses.routes.ts",
  "src/routes/ai.routes.ts",
  "src/routes/air-cargo/air-cargo-clearing.routes.ts",
  "src/routes/bpmn.routes.ts",
  "src/routes/carbon.routes.ts",
  "src/routes/carrier-telemetry.routes.ts",
  "src/routes/carrier/carrier-integrations.routes.ts",
  "src/routes/commercial/spot-marketplace.routes.ts",
  "src/routes/control-tower.routes.ts",
  "src/routes/crdt-sync.routes.ts",
  "src/routes/customs-filing.routes.ts",
  "src/routes/customs/customs-brokerage.routes.ts",
  "src/routes/customs/ncts.routes.ts",
  "src/routes/dcsa-vgm.routes.ts",
  "src/routes/dcsa.routes.ts",
  "src/routes/drayage.routes.ts",
  "src/routes/edi-reconciliation.routes.ts",
  "src/routes/edi.routes.ts",
  "src/routes/events.routes.ts",
  "src/routes/exceptions.routes.ts",
  "src/routes/external-governance.routes.ts",
  "src/routes/financial.routes.ts",
  "src/routes/financial/freight-matching.routes.ts",
  "src/routes/financial/iso20022.routes.ts",
  "src/routes/financial/settlements.routes.ts",
  "src/routes/marine-telemetry.routes.ts",
  "src/routes/operations.routes.ts",
  "src/routes/operations/crossdock-cfs.routes.ts",
  "src/routes/operations/demurrage.routes.ts",
  "src/routes/operations/intermodal.routes.ts",
  "src/routes/operations/lcl.routes.ts",
  "src/routes/operations/warehouse-traffic.routes.ts",
  "src/routes/organization.routes.ts",
  "src/routes/portal-vendor.routes.ts",
  "src/routes/purchase-orders.routes.ts",
  "src/routes/schedules.routes.ts",
  "src/routes/scm-v1.routes.ts",
  "src/routes/scm/resolution-plans.routes.ts",
  "src/routes/settings.routes.ts",
  "src/routes/supply-chain-visibility.routes.ts",
  "src/routes/tasks.routes.ts",
  "src/routes/telemetry.routes.ts",
  "src/routes/tracking.routes.ts",
  "src/routes/unece-transport.routes.ts",
  "src/routes/warehouse.routes.ts",
];

const TENANCY_HELPERS =
  /\b(scopeByTenant|scopeToTenantShipments|assertTenantAccess)\b/;

// ============================================================================
// 2. DISCOVERY
// ============================================================================

const ROOT = path.resolve(__dirname, "../..");

function listRouteFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listRouteFiles(full));
    else if (entry.name.endsWith(".routes.ts")) out.push(full);
  }
  return out;
}

/** Thin backwards-compatible re-export modules declare no routes. */
function isReExportStub(source: string): boolean {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").trim();
  return code
    .split("\n")
    .filter((line) => line.trim() !== "")
    .every((line) => /^export\s/.test(line.trim()) && /\sfrom\s/.test(line));
}

const routeFiles = listRouteFiles(path.join(ROOT, "src"))
  .map((f) => path.relative(ROOT, f).split(path.sep).join("/"))
  .sort();

function read(file: string): string {
  return fs.readFileSync(path.join(ROOT, file), "utf8");
}

// ============================================================================
// 3. ASSERTIONS
// ============================================================================

describe("Tenant scope inventory (ADR 0076)", () => {
  it("classifies every route file", () => {
    const unclassified = routeFiles.filter((file) => {
      const source = read(file);
      if (isReExportStub(source)) return false;
      if (TENANCY_HELPERS.test(source)) return false;
      return (
        !(file in NO_TENANT_DATA) &&
        !(file in SCOPED_IN_SERVICE) &&
        !PENDING_LIST_SCOPING.includes(file)
      );
    });
    expect(
      unclassified,
      "Scope these route files with scopeByTenant / scopeToTenantShipments, " +
        "or classify them in tests/security/tenant-scope-inventory.test.ts",
    ).toEqual([]);
  });

  it("keeps the pending list honest: no stale or already-scoped entries", () => {
    const stale = PENDING_LIST_SCOPING.filter(
      (file) => !routeFiles.includes(file) || TENANCY_HELPERS.test(read(file)),
    );
    expect(
      stale,
      "Remove these files from PENDING_LIST_SCOPING: they were deleted or now use the tenancy helpers",
    ).toEqual([]);
  });

  it("checks that services named as scoping a route file really do", () => {
    const unscoped = Object.entries(SCOPED_IN_SERVICE)
      .filter(([, service]) => !TENANCY_HELPERS.test(read(service)))
      .map(([route]) => route);
    expect(unscoped).toEqual([]);
  });

  it("never lists a file both as pending and as holding no tenant data", () => {
    expect(
      PENDING_LIST_SCOPING.filter(
        (file) => file in NO_TENANT_DATA || file in SCOPED_IN_SERVICE,
      ),
    ).toEqual([]);
  });
});
