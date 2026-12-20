/**
 * @file scope.test.ts
 * @description Tests for the service-scope and override decision helpers.
 * @module @atlas/frontend/components/ShipmentFile/lib/__tests__
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import { describe, expect, it } from "vitest";
import {
  effectiveArranges,
  hasOverride,
  isScopable,
  scopeNotePrincipal,
  showScopeToggle,
} from "../index";
import type { FileSegment, ShipmentFileRow } from "../../types/index";

const seg = (p: Partial<FileSegment>) => p as FileSegment;
const file = (p: Partial<ShipmentFileRow>) => p as ShipmentFileRow;

describe("isScopable", () => {
  it("rejects the commercial phases", () => {
    expect(isScopable("COMMERCIAL_ORDER")).toBe(false);
    expect(isScopable("PRODUCTION")).toBe(false);
  });
  it("accepts transport phases", () =>
    expect(isScopable("MAIN_CARRIAGE")).toBe(true));
});

describe("effectiveArranges / hasOverride", () => {
  it("override wins over the Incoterm value", () => {
    const s = seg({ arranges: "SELLER", overrideArranges: "BUYER" });
    expect(effectiveArranges(s)).toBe("BUYER");
    expect(hasOverride(s)).toBe(true);
  });
  it("falls back to the Incoterm value", () => {
    const s = seg({ arranges: "SELLER", overrideArranges: null });
    expect(effectiveArranges(s)).toBe("SELLER");
    expect(hasOverride(s)).toBe(false);
  });
});

describe("showScopeToggle", () => {
  it("only on provider files", () => {
    expect(showScopeToggle(file({ userRole: "FORWARDER" }))).toBe(true);
    expect(showScopeToggle(file({ userRole: "SELLER" }))).toBe(false);
    expect(showScopeToggle(file({ userRole: "TRADER" }))).toBe(false);
  });
});

describe("scopeNotePrincipal", () => {
  const f = file({ userRole: "FORWARDER", actingFor: "BUYER" });
  it("names the arranger when in scope and it is not the principal", () =>
    expect(
      scopeNotePrincipal(
        f,
        seg({
          inServiceScope: true,
          arranges: "SELLER",
          overrideArranges: null,
        }),
      ),
    ).toBe("SELLER"));
  it("uses the override as the effective arranger", () =>
    expect(
      scopeNotePrincipal(
        f,
        seg({
          inServiceScope: true,
          arranges: "SELLER",
          overrideArranges: "BUYER",
        }),
      ),
    ).toBeNull());
  it("null when out of scope", () =>
    expect(
      scopeNotePrincipal(
        f,
        seg({
          inServiceScope: false,
          arranges: "SELLER",
          overrideArranges: null,
        }),
      ),
    ).toBeNull());
  it("null when the arranger is unknown", () =>
    expect(
      scopeNotePrincipal(
        f,
        seg({ inServiceScope: true, arranges: null, overrideArranges: null }),
      ),
    ).toBeNull());
});
