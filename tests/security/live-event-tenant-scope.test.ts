/**
 * @file live-event-tenant-scope.test.ts
 * @description Live SSE/WebSocket events reach only the owning company, super
 * admins, or everyone when explicitly global (audit finding H1, 2026-12-03).
 */

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  process.env.JWT_SECRET = "atlas-live-event-test-jwt-secret-32chars-minimum";
}

import { describe, it, expect } from "vitest";
import { canReceiveEvent } from "../../src/routes/events.routes.js";
import type { TenantContext } from "../../src/lib/tenancy/tenancy-context.js";

const companyA: TenantContext = {
  organizationId: "c-a",
  role: "CUSTOMER",
  isSuperAdmin: false,
};
const admin: TenantContext = {
  organizationId: "c-a",
  role: "ADMIN",
  isSuperAdmin: true,
};

describe("canReceiveEvent", () => {
  it("delivers a company's own events", () => {
    expect(canReceiveEvent(companyA, { companyId: "c-a", global: false })).toBe(
      true,
    );
  });

  it("withholds another company's events", () => {
    expect(canReceiveEvent(companyA, { companyId: "c-b", global: false })).toBe(
      false,
    );
  });

  it("withholds events with no known owner from tenant users", () => {
    expect(canReceiveEvent(companyA, { companyId: null, global: false })).toBe(
      false,
    );
  });

  it("delivers global events to everyone", () => {
    expect(canReceiveEvent(companyA, { companyId: null, global: true })).toBe(
      true,
    );
  });

  it("delivers every event to super admins", () => {
    expect(canReceiveEvent(admin, { companyId: "c-b", global: false })).toBe(
      true,
    );
    expect(canReceiveEvent(admin, { companyId: null, global: false })).toBe(
      true,
    );
  });

  it("does not let an empty org match an ownerless event", () => {
    const noOrg: TenantContext = { ...companyA, organizationId: "" };
    expect(canReceiveEvent(noOrg, { companyId: "", global: false })).toBe(
      false,
    );
  });
});
