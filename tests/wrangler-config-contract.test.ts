/**
 * @file wrangler-config-contract.test.ts
 * @description Static contract guardrails for wrangler.jsonc enforcing zero-cost Workers Free + Static Assets + VPC routing invariants.
 * @module @atlas/tests/wrangler-config-contract
 * @see {@link docs/superpowers/specs/2026-12-21-cloudflare-workers-vpc-tunnel-design.md}
 */

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

function parseJsonc(raw: string): Record<string, unknown> {
  return vm.runInNewContext(`(${raw})`) as Record<string, unknown>;
}

describe("wrangler.jsonc zero-cost deployment contract", () => {
  const wranglerPath = path.resolve(process.cwd(), "wrangler.jsonc");
  const raw = fs.readFileSync(wranglerPath, "utf8");
  const config = parseJsonc(raw);

  it("declares main worker entrypoint and forbids paid containers configuration", () => {
    expect(config.name).toBe("atlas-logistics");
    expect(config.main).toBe("./cloudflare/worker.ts");
    expect(
      fs.existsSync(path.resolve(process.cwd(), String(config.main))),
    ).toBe(true);
    expect(config).not.toHaveProperty("containers");
  });

  it("enables Workers logs, distributed traces, and query string redaction", () => {
    const observability = config.observability as
      | {
          enabled?: boolean;
          redact_query_string?: boolean;
          traces?: { enabled?: boolean };
        }
      | undefined;
    expect(observability?.enabled).toBe(true);
    expect(observability?.redact_query_string).toBe(true);
    expect(observability?.traces?.enabled).toBe(true);
  });

  it("binds static assets as ASSETS with SPA fallback and run_worker_first carve-outs", () => {
    const assets = config.assets as {
      directory?: string;
      binding?: string;
      not_found_handling?: string;
      run_worker_first?: string[];
    };
    expect(assets.directory).toBe("./packages/frontend/dist");
    expect(assets.binding).toBe("ASSETS");
    expect(assets.not_found_handling).toBe("single-page-application");
    expect(assets.run_worker_first).toEqual([
      "/api",
      "/api/*",
      "/ws",
      "/ws/*",
      "/health",
      "/healthz",
      "/ready",
      "/readyz",
    ]);
  });

  it("documents or binds ATLAS_BACKEND vpc_services without placeholder UUIDs in active config", () => {
    expect(raw).toContain("ATLAS_BACKEND");
    expect(raw).toContain("vpc_services");
    if (Array.isArray(config.vpc_services)) {
      for (const svc of config.vpc_services as Array<{
        binding?: string;
        service_id?: string;
      }>) {
        expect(svc.binding).toBe("ATLAS_BACKEND");
        expect(svc.service_id).toMatch(
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
        );
      }
    }
  });
});
