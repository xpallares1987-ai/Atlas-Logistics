/**
 * @file wrangler-config-contract.test.ts
 * @description Static contract guardrails for wrangler.jsonc enforcing zero-cost Workers Free + Static Assets + Tailscale Funnel secret-driven routing invariants.
 * @module @atlas/tests/wrangler-config-contract
 * @see {@link docs/deployment/cloudflare-workers-spa.md}
 */

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

function parseJsonc(raw: string): Record<string, unknown> {
  return vm.runInNewContext(`(${raw})`) as Record<string, unknown>;
}

describe("wrangler.jsonc zero-cost Tailscale Funnel deployment contract", () => {
  const wranglerPath = path.resolve(process.cwd(), "wrangler.jsonc");
  const raw = fs.readFileSync(wranglerPath, "utf8");
  const config = parseJsonc(raw);

  it("declares main worker entrypoint and forbids paid containers or superseded vpc_services", () => {
    expect(config.name).toBe("atlas-logistics");
    expect(config.main).toBe("./cloudflare/worker.ts");
    expect(config.previews).toEqual({});
    expect(
      fs.existsSync(path.resolve(process.cwd(), String(config.main))),
    ).toBe(true);
    expect(config).not.toHaveProperty("containers");
    expect(config).not.toHaveProperty("vpc_services");
    expect(config).not.toHaveProperty("vpc_networks");
    expect(raw).not.toContain("vpc_services");
    expect(raw).not.toContain("cloudflared");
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

  it("never commits placeholder ORIGIN_BASE_URL hostnames or ATLAS_ORIGIN_SECRET in plaintext vars", () => {
    const vars = (config.vars ?? {}) as Record<string, unknown>;
    expect(vars).not.toHaveProperty("ORIGIN_BASE_URL");
    expect(vars).not.toHaveProperty("ATLAS_ORIGIN_SECRET");
  });
});
