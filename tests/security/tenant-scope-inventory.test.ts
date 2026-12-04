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
  "src/routes/exceptions.routes.ts":
    "development stub that echoes the requested update and never returns stored data",
  "src/modules/intermodal/dry-port-allocator.routes.ts":
    "stateless calculator over the request body and built-in reference data",
  "src/modules/rail/rail-gauge-axle.routes.ts":
    "stateless calculator over the request body and built-in reference data",
  "src/modules/maritime/feeder-stowage-lashing.routes.ts":
    "stateless calculator over the request body and built-in reference data",
  "src/modules/rail/cim-smgs.routes.ts":
    "stateless calculator over the request body and built-in reference data",
  "src/modules/customs/dual-use-control.routes.ts":
    "stateless calculator over the request body and built-in reference data",
  "src/modules/dangerous-goods/marine-pollutant-spill.routes.ts":
    "stateless calculator over the request body and built-in reference data",
  "src/modules/air-freight/uld-dispatch.routes.ts":
    "stateless calculator over the request body and built-in reference data",
  "src/modules/reefer/reefer-cold-treatment.routes.ts":
    "stateless calculator over the request body and built-in reference data",
  "src/modules/maritime/port-call-jit.routes.ts":
    "stateless calculator over the request body and built-in reference data",
  "src/modules/bulk-operations/liquid-ullage.routes.ts":
    "stateless calculator over the request body and built-in reference data",
  "src/modules/intermodal/inland-barge.routes.ts":
    "stateless calculator over the request body and built-in reference data",
  "src/routes/operations/crossdock-cfs.routes.ts":
    "stateless calculator over the request body and built-in reference data",
  "src/modules/carbon/carbon-insetting-glec.routes.ts":
    "stateless calculator over the request body and built-in reference data",
  "src/routes/admin.routes.ts": "ADMIN-only plugin hook",
  "src/routes/admin-db.routes.ts": "ADMIN-only plugin hook",
  "src/routes/admin-seed.routes.ts": "ADMIN-only plugin hook (outside tests)",
  "src/routes/health.routes.ts": "liveness and readiness probes",
  "src/routes/auth.routes.ts": "the caller's own identity and sessions",
  "src/modules/passkeys/passkeys.routes.ts":
    "the caller's own WebAuthn credentials",
  "src/routes/operations.routes.ts":
    "only registers operations sub-plugins that scope themselves",
  "src/routes/financial.routes.ts":
    "only registers finance sub-plugins that scope themselves",
  "src/routes/settings.routes.ts":
    "the caller's own profile, password and company",
  "src/routes/schedules.routes.ts":
    "shared carrier sailing schedules and lane rates",
};

/** Route files whose list queries are scoped inside the service they call. */
const SCOPED_IN_SERVICE: Readonly<Record<string, string>> = {
  "src/modules/claims/claims.routes.ts":
    "src/modules/claims/cargo-claim.service.ts",
  "src/modules/incoterms/incoterms.routes.ts":
    "src/modules/incoterms/contract.service.ts",
  "src/modules/customs/customs-pca.routes.ts":
    "src/services/engine-evaluation.service.ts",
  "src/modules/customs/customs-valuation.routes.ts":
    "src/services/engine-evaluation.service.ts",
  "src/modules/customs/ftz-optimizer.routes.ts":
    "src/services/engine-evaluation.service.ts",
  "src/modules/demurrage-dispute/demurrage-ocr-auditor.routes.ts":
    "src/services/engine-evaluation.service.ts",
  "src/modules/demurrage-dispute/fmc-demurrage.routes.ts":
    "src/services/engine-evaluation.service.ts",
};

/**
 * Route files whose services keep their own tenantId column and are always
 * called with the caller's organization from getCurrentTenant(), never with a
 * tenant id the client sends.
 */
const SCOPED_BY_CALLER_ORGANIZATION: Readonly<Record<string, string>> = {
  "src/routes/purchase-orders.routes.ts": "purchase orders by tenantId",
  "src/routes/supply-chain-visibility.routes.ts":
    "PO timelines and supply chain exceptions by tenantId",
  "src/routes/events.routes.ts":
    "live events delivered only to subscribers of the owning company",
};

/**
 * Route files whose by-id access is covered by the central guard but whose
 * list endpoints are not yet scoped to the caller's company. Remove a file
 * from this list in the PR that scopes it.
 */
const PENDING_LIST_SCOPING: readonly string[] = [
  "src/modules/air-cargo/air-cargo.routes.ts",
  "src/modules/bulk-operations/bulk-operations.routes.ts",
  "src/modules/cargo-insurance/cargo-insurance.routes.ts",
  "src/modules/chartering/chartering-laytime.routes.ts",
  "src/modules/fueleu/fueleu.routes.ts",
  "src/modules/general-average/general-average.routes.ts",
  "src/modules/iata-one-record/iata-one-record.routes.ts",
  "src/modules/notifications/notifications.routes.ts",
  "src/modules/port-congestion/port-congestion.routes.ts",
  "src/modules/smart-contracts/smart-contracts.routes.ts",
  "src/routes/addresses.routes.ts",
  "src/routes/bpmn.routes.ts",
  "src/routes/carbon.routes.ts",
  "src/routes/carrier-telemetry.routes.ts",
  "src/routes/carrier/carrier-integrations.routes.ts",
  "src/routes/commercial/spot-marketplace.routes.ts",
  "src/routes/control-tower.routes.ts",
  "src/routes/crdt-sync.routes.ts",
  "src/routes/dcsa.routes.ts",
  "src/routes/external-governance.routes.ts",
  "src/routes/marine-telemetry.routes.ts",
  "src/routes/organization.routes.ts",
  "src/routes/scm-v1.routes.ts",
  "src/routes/telemetry.routes.ts",
  "src/routes/unece-transport.routes.ts",
];

const TENANCY_HELPERS =
  /\b(scopeByTenant|scopeToTenantShipments|assertTenantAccess|refuseTenantBoundCaller|isTenantBoundCaller)\b/;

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
        !(file in SCOPED_BY_CALLER_ORGANIZATION) &&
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

  it("checks that organization-scoped files take the tenant from the caller", () => {
    const unpinned = Object.keys(SCOPED_BY_CALLER_ORGANIZATION).filter(
      (file) =>
        !/getCurrentTenant\(\)|resolveTenantFromRequest\(/.test(read(file)) ||
        /request\.(query|body)\??\.tenantId/.test(read(file)),
    );
    expect(unpinned).toEqual([]);
  });

  it("never lists a file both as pending and as holding no tenant data", () => {
    expect(
      PENDING_LIST_SCOPING.filter(
        (file) => file in NO_TENANT_DATA || file in SCOPED_IN_SERVICE,
      ),
    ).toEqual([]);
  });
});
