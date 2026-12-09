/**
 * @file demo-data.ts
 * @description Single switch for the demo rows some read paths insert on first use
 * (operations bookings/warehouse/LCL/demurrage, Operations Cockpit work queue).
 * Production never writes demo rows at runtime unless ATLAS_DEMO_DATA=true is set on purpose.
 * @module @atlas/api/lib/demo-data
 * @see {@link docs/adr/0080-no-runtime-demo-data-in-production.md}
 */

/**
 * True when runtime demo seeding may run: on by default in development and
 * tests, off in production. ATLAS_DEMO_DATA=true|false overrides either way.
 */
export function isRuntimeDemoDataEnabled(): boolean {
  const flag = process.env.ATLAS_DEMO_DATA?.trim().toLowerCase();
  if (flag === "true") return true;
  if (flag === "false") return false;
  return process.env.NODE_ENV !== "production";
}

/**
 * Thrown when a call would go to a simulated authority or ERP while sandbox
 * integrations are off. Routes answer it with 503 so callers see that nothing
 * was filed, instead of a made-up MRN, release or ERP document number.
 */
export class SandboxIntegrationUnavailableError extends Error {
  readonly code = "INTEGRATION_NOT_CONNECTED";
  constructor(public readonly integration: string) {
    super(
      `${integration} is not connected; only its sandbox simulator exists and sandbox integrations are disabled`,
    );
  }
}

/**
 * True when simulated external systems (customs gateway simulator, ERP
 * sandbox) may answer: on by default in development and tests, off in
 * production. ATLAS_SANDBOX_INTEGRATIONS=true|false overrides either way.
 */
export function isSandboxIntegrationEnabled(): boolean {
  const flag = process.env.ATLAS_SANDBOX_INTEGRATIONS?.trim().toLowerCase();
  if (flag === "true") return true;
  if (flag === "false") return false;
  return process.env.NODE_ENV !== "production";
}

/** Throws SandboxIntegrationUnavailableError unless sandbox answers are allowed. */
export function assertSandboxIntegrationEnabled(integration: string): void {
  if (!isSandboxIntegrationEnabled()) {
    throw new SandboxIntegrationUnavailableError(integration);
  }
}
