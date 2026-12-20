/**
 * @file roles.test.ts
 * @description Tests for isProviderRole.
 * @module @atlas/frontend/components/ShipmentFile/lib/__tests__
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import { describe, expect, it } from "vitest";
import { isProviderRole } from "../index";

describe("isProviderRole", () => {
  it.each(["FORWARDER", "CUSTOMS_BROKER", "CARRIER", "WAREHOUSE"] as const)(
    "%s is a provider",
    (role) => expect(isProviderRole(role)).toBe(true),
  );
  it.each(["SELLER", "BUYER", "TRADER"] as const)("%s is not", (role) =>
    expect(isProviderRole(role)).toBe(false),
  );
  it("TRADER is explicitly excluded", () =>
    expect(isProviderRole("TRADER")).toBe(false));
});
