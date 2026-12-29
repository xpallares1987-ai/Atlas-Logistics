/**
 * @file docker-compose-prod-contract.test.ts
 * @description Static contract guardrails for docker-compose.prod.yml and retired GitHub Pages
 * enforcing sovereign 24/7 Linux homelab security invariants (loopback-only binding,
 * origin-secret healthcheck, persistent /app/uploads volume, optional nginx frontend profile,
 * retired pages-deploy.yml workflow, and retained verify-spa-bundle.mjs CI gate).
 * @module @atlas/tests/docker-compose-prod-contract
 * @see {@link docs/runbooks/homelab-linux-migration.md}
 */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("docker-compose.prod.yml sovereign 24/7 homelab contract", () => {
  const composePath = path.resolve(process.cwd(), "docker-compose.prod.yml");
  const raw = fs.readFileSync(composePath, "utf8");

  it("binds backend port 3001 strictly to loopback (127.0.0.1:3001:3001) behind native Tailscale Funnel", () => {
    expect(raw).toContain('"127.0.0.1:3001:3001"');
    expect(raw).not.toMatch(/^\s*-\s*"3001:3001"\s*$/m);
  });

  it("sends X-Atlas-Origin-Secret in backend healthcheck and requires ATLAS_ORIGIN_SECRET and COOKIE_SECRET", () => {
    expect(raw).toContain("x-atlas-origin-secret");
    expect(raw).toContain("ATLAS_ORIGIN_SECRET");
    expect(raw).toMatch(/ATLAS_ORIGIN_SECRET:\s*"\$\{ATLAS_ORIGIN_SECRET:\?/);
    expect(raw).toMatch(/COOKIE_SECRET:\s*"\$\{COOKIE_SECRET:\?/);
  });

  it("mounts a persistent uploads volume at /app/uploads and declares it in top-level volumes", () => {
    expect(raw).toContain("uploads_data:/app/uploads");
    expect(raw).toMatch(/^\s{2}uploads_data:\s*$/m);
  });

  it("places nginx frontend behind an optional Compose profile so headless homelab runs backend, worker, and redis", () => {
    expect(raw).toMatch(/^\s{4}profiles:\s*\r?\n\s{6}-\s*nginx-frontend\s*$/m);
  });

  it("defaults reverse-proxy and cookie settings for single-origin Cloudflare Worker + Tailscale Funnel", () => {
    expect(raw).toContain("TRUST_PROXY: ${TRUST_PROXY:-loopback}");
    expect(raw).toContain("ENFORCE_HTTPS: ${ENFORCE_HTTPS:-false}");
    expect(raw).toContain(
      "SESSION_COOKIE_SAMESITE: ${SESSION_COOKIE_SAMESITE:-lax}",
    );
  });
});

describe("GitHub Pages retirement and retained SPA bundle gate", () => {
  const workflowPath = path.resolve(
    process.cwd(),
    ".github/workflows/pages-deploy.yml",
  );
  const ciPath = path.resolve(process.cwd(), ".github/workflows/ci.yml");

  it("keeps pages-deploy.yml retired so workers.dev remains the sole canonical target", () => {
    expect(fs.existsSync(workflowPath)).toBe(false);
  });

  it("retains the verify-spa-bundle.mjs gate inside ci.yml", () => {
    const ciRaw = fs.readFileSync(ciPath, "utf8");
    expect(ciRaw).toContain("node ./scripts/verify-spa-bundle.mjs");
  });
});
