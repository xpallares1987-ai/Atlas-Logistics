/**
 * @file openapi-response-schema-coverage.test.ts
 * @description Contract gate: every JSON `/api` operation registered on the live Fastify
 * instance documents a 2xx response schema in the generated OpenAPI spec, and the shared
 * non-stripping result envelope keeps every key the handler sends.
 * @module @atlas/tests/openapi-response-schema-coverage
 */

import { describe, it, expect, beforeAll } from "vitest";
import jwt from "jsonwebtoken";
import app from "../src/app.js";

type OpenApiOperation = {
  responses?: Record<string, { content?: Record<string, unknown> }>;
};
type OpenApiSpec = { paths?: Record<string, Record<string, OpenApiOperation>> };

const HTTP_METHODS = ["get", "post", "put", "patch", "delete"] as const;

/**
 * Operations that return files or streams instead of JSON (PDF, XML, EDI text,
 * SWIFT MT, server-sent events). They are documented separately from the JSON
 * envelope contract checked here.
 */
const NON_JSON_OPERATION =
  /(-pdf|\/pdf|-xml|\/xml|\/cargo-imp|\/swift-mt\d+|\/bol|\/carbon-certificate|\/cbam-report|\/documents\/download\/|\/documents\/hbl\/|\/lcl\/manifest\/|^GET \/api\/events$)/;

/**
 * JSON operations known to lack a response schema on main because another open
 * pull request fixes them. Each entry must still be missing: once the fix lands
 * this test fails until the entry is removed, so the list can only shrink.
 */
const KNOWN_GAPS_FIXED_ELSEWHERE = new Set<string>([
  // Fixed by PR #81 (liquid bulk ullage routes from ADR 0069).
  "GET /api/bulk-operations/liquid-ullage/tanks",
  "POST /api/bulk-operations/liquid-ullage/calculate-gsv",
  "POST /api/bulk-operations/liquid-ullage/reconcile-batch",
]);

function operationsWithoutSuccessSchema(spec: OpenApiSpec): string[] {
  const missing: string[] = [];
  for (const [path, ops] of Object.entries(spec.paths ?? {})) {
    if (!path.startsWith("/api/")) continue;
    for (const method of HTTP_METHODS) {
      const op = ops[method];
      if (!op) continue;
      const key = `${method.toUpperCase()} ${path}`;
      if (NON_JSON_OPERATION.test(key)) continue;
      const documented = Object.entries(op.responses ?? {}).some(
        ([code, response]) => code.startsWith("2") && Boolean(response.content),
      );
      if (!documented) missing.push(key);
    }
  }
  return missing.sort();
}

describe("OpenAPI response schema coverage", () => {
  let spec: OpenApiSpec;

  beforeAll(async () => {
    await app.ready();
    spec = app.swagger() as OpenApiSpec;
  });

  it("documents a 2xx response schema on every JSON /api operation", () => {
    const missing = operationsWithoutSuccessSchema(spec).filter(
      (key) => !KNOWN_GAPS_FIXED_ELSEWHERE.has(key),
    );
    expect(missing).toEqual([]);
  });

  it("keeps the known-gaps list honest", () => {
    const missing = new Set(operationsWithoutSuccessSchema(spec));
    const stale = [...KNOWN_GAPS_FIXED_ELSEWHERE].filter(
      (k) => !missing.has(k),
    );
    expect(stale, "remove these entries: they are documented now").toEqual([]);
  });

  it("serializes engine envelopes without stripping undeclared keys", async () => {
    const secret =
      process.env.JWT_SECRET ||
      "atlas-logistics-dev-secret-key-2026-min-32-chars!!";
    const token = jwt.sign(
      {
        id: "u-admin",
        email: "admin@atlaslogistics.io",
        role: "ADMIN",
        companyId: "c-1",
      },
      secret,
      { expiresIn: "1h" },
    );
    const headers = { authorization: `Bearer ${token}` };

    const jit = await app.inject({
      method: "GET",
      url: "/api/maritime/jit/benchmarks",
      headers,
    });
    expect(jit.statusCode).toBe(200);
    const jitBody = jit.json() as {
      success: boolean;
      benchmarks: Record<string, unknown>;
    };
    expect(jitBody.success).toBe(true);
    expect(Object.keys(jitBody.benchmarks).length).toBeGreaterThan(0);

    const schedules = await app.inject({
      method: "GET",
      url: "/api/reefer/cold-treatment/schedules",
      headers,
    });
    expect(schedules.statusCode).toBe(200);
    const schedulesBody = schedules.json() as { schedules: unknown };
    expect(schedulesBody.schedules).toBeTruthy();

    const corridors = await app.inject({
      method: "GET",
      url: "/api/rail/gauge-axle/corridors",
      headers,
    });
    expect(corridors.statusCode).toBe(200);
    const corridorsBody = corridors.json() as {
      data: { lineCategories: unknown; borderFacilities: unknown };
    };
    expect(corridorsBody.data.lineCategories).toBeTruthy();
    expect(corridorsBody.data.borderFacilities).toBeTruthy();
  });
});
