/**
 * @file route-rbac-policy.test.ts
 * @description Central write-role floor (audit finding H2, 2026-12-03) and real
 * request actors on audited writes (H4).
 */

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  process.env.JWT_SECRET = "atlas-route-rbac-test-jwt-secret-32chars-minimum";
}

import { describe, it, expect, beforeAll } from "vitest";
import jwt from "jsonwebtoken";
import type { FastifyRequest } from "fastify";
import app from "../../src/app.js";
import { getJWTConfig } from "../../src/config/jwt.js";
import { decideWriteAccess } from "../../src/middleware/route-rbac.js";
import {
  actorFromRequest,
  vendorPortalActor,
} from "../../src/lib/request-actor.js";

function bearer(role?: string): string {
  return `Bearer ${jwt.sign(
    { id: "usr_rbac_floor", role, companyId: "c-rbac" },
    getJWTConfig().secret,
    { expiresIn: "1h" },
  )}`;
}

describe("decideWriteAccess", () => {
  it.each([
    ["/api/financial/iso20022/payments/generate", "OPERATIONS"],
    ["/api/financial/iso20022/payments/generate", "CUSTOMER"],
    ["/api/treasury/invoices/x/match", "SALES"],
    ["/api/einvoicing/profile", "ACCOUNTING"],
    ["/api/einvoicing/profile", "MANAGEMENT"],
    ["/api/cbam/certificates/lots", "ACCOUNTING"],
    ["/api/cbam/declarations/test-declaration/status", "FINANCE_MANAGER"],
    ["/api/cbam/definitive-settlement/test-declaration/execute", "OPERATIONS"],
    ["/api/cbam/certificates/surrenders/test-surrender/payment-order", "OPERATIONS"],
    ["/api/customs/filings/submit", "SALES"],
    ["/api/customs/filings/submit", "CUSTOMER"],
    ["/api/ai/configure-key", "OPERATIONS"],
    ["/admin/queues/api/queues/q/clean", "OPERATIONS"],
    ["/api/shipments", "CUSTOMER"],
    ["/api/scm/v1/shipments", "CARRIER"],
  ])("refuses %s for %s", (path, role) => {
    expect(decideWriteAccess(path, role).allowed).toBe(false);
  });

  it.each([
    ["/api/financial/iso20022/payments/generate", "ACCOUNTING"],
    ["/api/financial/iso20022/payments/generate", "ROLE_FINANCIAL_CONTROLLER"],
    ["/api/customs/filings/submit", "CUSTOMS_BROKER"],
    ["/api/customs/filings/submit", "OPERATIONS"],
    ["/api/ai/configure-key", "ADMIN"],
    ["/api/treasury/invoices/x/match", "SUPER_ADMIN"],
    ["/api/einvoicing/profile", "COMPLIANCE"],
    ["/api/einvoicing/profile", "OPERATIONS"],
    ["/api/cbam/certificates/surrenders/test-surrender/payment-order", "ACCOUNTING"],
    ["/api/cbam/certificates/surrenders/test-surrender/payment-order", "COMPLIANCE"],
    ["/api/cbam/definitive-settlement/test-declaration/execute", "FINANCE_MANAGER"],
    ["/api/cbam/definitive-settlement/test-declaration/execute", "OPERATIONS_MANAGER"],
    ["/api/cbam/definitive-settlement/test-declaration/execute", "ESG_OFFICER"],
    ["/api/cbam/definitive-settlement/test-declaration/execute", "CUSTOMS_BROKER"],
    ["/api/shipments", "OPERATIONS"],
    ["/api/bookings", "CUSTOMER"],
    ["/api/auth/totp/setup", "CUSTOMER"],
  ])("allows %s for %s", (path, role) => {
    expect(decideWriteAccess(path, role).allowed).toBe(true);
  });

  it("refuses a write with no role", () => {
    expect(decideWriteAccess("/api/shipments", undefined)).toEqual({
      allowed: false,
      reason: "MISSING_ROLE",
    });
  });

  it("matches whole segments only", () => {
    expect(decideWriteAccess("/api/customsx/anything", "SALES").allowed).toBe(
      true,
    );
  });
});

describe("decideWriteAccess file progress writes for external roles", () => {
  it.each([
    ["POST", "/api/files/sh_demo_01/milestones"],
    ["PATCH", "/api/files/sh_demo_01/milestones/ms_1"],
    ["PATCH", "/api/files/sh_demo_01/legs/leg_1"],
  ])("allows %s %s for CARRIER", (method, path) => {
    expect(decideWriteAccess(path, "CARRIER", method).allowed).toBe(true);
  });

  it.each([
    ["DELETE", "/api/files/sh_demo_01/legs/leg_1"],
    ["POST", "/api/files/sh_demo_01/legs/bulk"],
    ["POST", "/api/files/sh_demo_01/legs/order"],
    ["POST", "/api/files/sh_demo_01/legs"],
    ["POST", "/api/files/sh_demo_01/links"],
    ["POST", "/api/files/sh_demo_01/cancel"],
    ["PATCH", "/api/files/sh_demo_01"],
  ])("refuses %s %s for SUPPLIER", (method, path) => {
    expect(decideWriteAccess(path, "SUPPLIER", method)).toMatchObject({
      allowed: false,
      reason: "EXTERNAL_ROLE_WRITE_DENIED",
    });
  });

  it.each([
    ["POST", "/api/files/sh_demo_01/milestones", "CUSTOMER"],
    ["PATCH", "/api/files/sh_demo_01/legs/leg_1", "CONSIGNEE"],
    ["POST", "/api/files/sh_demo_01/milestones", "VIEWER"],
  ])("refuses %s %s for non-party role %s", (method, path, role) => {
    expect(decideWriteAccess(path, role, method).allowed).toBe(false);
  });

  it.each([
    ["POST", "/api/files"],
    ["POST", "/api/files/sh_demo_01/cancel"],
    ["PATCH", "/api/files/sh_demo_01"],
    ["POST", "/api/files/sh_demo_01/legs"],
  ])(
    "refuses %s %s for forwarder, trader and customs broker",
    (method, path) => {
      for (const role of ["FORWARDER", "TRADER", "CUSTOMS_BROKER"]) {
        expect(decideWriteAccess(path, role, method).allowed).toBe(false);
      }
    },
  );

  it("keeps progress writes open to forwarder, trader and customs broker", () => {
    expect(
      decideWriteAccess("/api/files/sh_demo_01/milestones", "FORWARDER", "POST")
        .allowed,
    ).toBe(true);
    expect(
      decideWriteAccess("/api/files/sh_demo_01/legs/leg_1", "TRADER", "PATCH")
        .allowed,
    ).toBe(true);
  });

  it("leaves file writes to internal roles alone", () => {
    expect(decideWriteAccess("/api/files", "SALES", "POST").allowed).toBe(true);
    expect(
      decideWriteAccess("/api/files/sh_demo_01/cancel", "OPERATIONS", "POST")
        .allowed,
    ).toBe(true);
  });

  it("refuses a progress write when no method is supplied", () => {
    expect(
      decideWriteAccess("/api/files/sh_demo_01/milestones", "CARRIER").allowed,
    ).toBe(false);
  });
});

describe("routeRbacGuard on the real app", () => {
  beforeAll(async () => {
    await app.ready();
  }, 120_000);

  it("returns 403 for a customer generating ISO 20022 payments", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/financial/iso20022/payments/generate",
      headers: { authorization: bearer("CUSTOMER") },
      payload: {},
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe("INSUFFICIENT_ROLE");
  });

  it("returns 403 for an operator setting the AI provider key", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/ai/configure-key",
      headers: { authorization: bearer("OPERATIONS") },
      payload: { apiKey: "x" },
    });
    expect(res.statusCode).toBe(403);
  });

  it("leaves reads alone", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/health",
    });
    expect(res.statusCode).not.toBe(403);
  });
});

describe("request actors", () => {
  it("names the authenticated user", () => {
    const actor = actorFromRequest({
      user: { id: "u-42", role: "CUSTOMS", companyId: "c-9" },
      headers: {},
    } as unknown as FastifyRequest);
    expect(actor.userId).toBe("u-42");
    expect(actor.organizationId).toBe("c-9");
    expect(actor.roles).toEqual(["CUSTOMS"]);
  });

  it("names the vendor token, not a staff operator", () => {
    const actor = vendorPortalActor({
      vendorCompanyId: "comp_supplier",
      tokenRecord: { id: "tok_1" },
    });
    expect(actor.userId).toBe("vendor_token:tok_1");
    expect(actor.organizationId).toBe("comp_supplier");
    expect(actor.roles).toEqual(["VENDOR"]);
  });
});
