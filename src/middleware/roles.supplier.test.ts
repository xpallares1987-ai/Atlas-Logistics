/**
 * @file roles.supplier.test.ts
 * @description SUPPLIER is an access type equivalent to SELLER: it passes
 * SELLER-gated checks and nothing broader. Pins the alias so it cannot drift.
 * @module @atlas/middleware/roles.supplier.test
 */
import { describe, expect, it } from "vitest";
import { isRoleAuthorized } from "./roles.js";

describe("SUPPLIER access type", () => {
  it("passes checks that name SELLER", () => {
    expect(isRoleAuthorized("SUPPLIER", ["SELLER"])).toBe(true);
  });

  it("does not pass checks that name only other roles", () => {
    expect(isRoleAuthorized("SUPPLIER", ["BUYER", "CARRIER"])).toBe(false);
    expect(isRoleAuthorized("SUPPLIER", ["ADMIN", "MANAGER"])).toBe(false);
  });

  it("keeps SELLER passing SELLER checks", () => {
    expect(isRoleAuthorized("SELLER", ["SELLER"])).toBe(true);
  });
});
