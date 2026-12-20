/**
 * @file focusTrap.test.ts
 * @description Tests for the drawer focus-trap decision helper.
 * @module @atlas/frontend/components/ShipmentFile/lib/__tests__
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import { describe, expect, it } from "vitest";
import { trapTarget } from "../index";

describe("trapTarget", () => {
  it("does nothing when there is nothing focusable", () => {
    expect(trapTarget(0, -1, false)).toBeNull();
  });
  it("pulls outside focus to the first item on Tab", () => {
    expect(trapTarget(3, -1, false)).toBe(0);
  });
  it("pulls outside focus to the last item on Shift+Tab", () => {
    expect(trapTarget(3, -1, true)).toBe(2);
  });
  it("wraps from the last item on Tab", () => {
    expect(trapTarget(3, 2, false)).toBe(0);
  });
  it("wraps from the first item on Shift+Tab", () => {
    expect(trapTarget(3, 0, true)).toBe(2);
  });
  it("leaves inner moves to the browser", () => {
    expect(trapTarget(3, 1, false)).toBeNull();
    expect(trapTarget(3, 1, true)).toBeNull();
  });
});
