/**
 * @file check-api-contracts.test.ts
 * @description Unit tests for scripts/check-api-contracts.mjs: URL normalization, static
 * extraction of frontend /api calls (method detection, ignore marker, concatenation) and the
 * comparison against a backend route table.
 * @module @atlas/tests/check-api-contracts
 */

import { describe, it, expect } from "vitest";
import {
  compareContracts,
  extractApiCalls,
  normalizePath,
} from "../scripts/check-api-contracts.mjs";

describe("normalizePath", () => {
  it("drops query, hash and trailing slash and turns placeholders into params", () => {
    expect(normalizePath("/api/shipments/${id}/docs?x=1")).toBe(
      "/api/shipments/:param/docs",
    );
    expect(normalizePath("/api/shipments/:shipmentId/")).toBe(
      "/api/shipments/:param",
    );
    expect(normalizePath("/api/x/${a}-pdf#top")).toBe("/api/x/:param");
  });
});

describe("extractApiCalls", () => {
  it("reads the method of direct fetch/authFetch calls and defaults to GET", () => {
    const src = [
      'await fetch("/api/quotes");',
      "await authFetch(`/api/quotes/${id}/accept`, {",
      '  method: "POST",',
      "});",
    ].join("\n");
    const calls = extractApiCalls(src, "a.tsx");
    expect(calls).toEqual([
      {
        file: "a.tsx",
        line: 1,
        method: "GET",
        path: "/api/quotes",
        raw: "/api/quotes",
      },
      {
        file: "a.tsx",
        line: 2,
        method: "POST",
        path: "/api/quotes/:param/accept",
        raw: "/api/quotes/${id}/accept",
      },
    ]);
  });

  it("checks only the path of literals that are not passed straight to a request", () => {
    const src = [
      'const url = resolveApiUrl("/api/events/ticket");',
      'const ep = cond ? "/api/a" : "/api/b";',
      "await authFetch(ep, { method: 'POST' });",
    ].join("\n");
    expect(extractApiCalls(src).map((c) => c.method)).toEqual([
      null,
      null,
      null,
    ]);
  });

  it("skips ignored lines, bare /api/ prefixes and concatenations", () => {
    const src = [
      "// api-contract-ignore",
      'fetch("/api/legacy");',
      'if (url.includes("/api/")) {}',
      'fetch("/api/items/" + id);',
      'fetch("/api/kept"); // still checked',
    ].join("\n");
    expect(extractApiCalls(src).map((c) => c.path)).toEqual(["/api/kept"]);
  });

  it("does not read a method from a later, unrelated call", () => {
    const src = [
      'fetch("/api/one");',
      'fetch("/api/two", { method: "DELETE" });',
    ].join("\n");
    expect(extractApiCalls(src).map((c) => c.method)).toEqual([
      "GET",
      "DELETE",
    ]);
  });
});

describe("compareContracts", () => {
  const routes = [
    { method: "GET", url: "/api/quotes" },
    { method: "POST", url: "/api/quotes/:id/accept" },
    { method: "GET", url: "/api/files/*" },
    { method: "GET", url: "/health" },
  ];
  const call = (method: string | null, path: string) => ({
    file: "f.tsx",
    line: 1,
    method,
    path,
    raw: path,
  });

  it("accepts matching paths and methods, params and wildcards", () => {
    const result = compareContracts(
      [
        call("GET", "/api/quotes"),
        call("POST", "/api/quotes/:param/accept"),
        call("POST", "/api/quotes/q_1/accept"),
        call("GET", "/api/files/a/b.pdf"),
        call(null, "/api/quotes"),
      ],
      routes,
    );
    expect(result).toEqual({ checked: 5, mismatches: [] });
  });

  it("reports unknown paths and methods the backend does not allow", () => {
    const result = compareContracts(
      [call("GET", "/api/quotes/:param/accept"), call(null, "/api/nope")],
      routes,
    );
    expect(result.mismatches).toEqual([
      expect.objectContaining({
        kind: "method-not-allowed",
        path: "/api/quotes/:param/accept",
        allowed: ["POST"],
      }),
      expect.objectContaining({
        kind: "unknown-path",
        path: "/api/nope",
        allowed: [],
      }),
    ]);
  });
});
