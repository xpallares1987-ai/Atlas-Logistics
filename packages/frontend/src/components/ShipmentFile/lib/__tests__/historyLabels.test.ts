/**
 * @file historyLabels.test.ts
 * @description Tests for the history drawer's actor and value helpers.
 * @module @atlas/frontend/components/ShipmentFile/lib/__tests__
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import { describe, expect, it } from "vitest";
import { historyActor, historyValue } from "../index";

describe("historyActor", () => {
  it("returns the email for a known user", () => {
    expect(
      historyActor({ userId: "u1", userEmail: "ops@example.test" }),
    ).toEqual({
      kind: "user",
      email: "ops@example.test",
    });
  });
  it("is a system write when there is no user id", () => {
    expect(historyActor({ userId: null, userEmail: null })).toEqual({
      kind: "system",
    });
  });
  it("is unknown when the user id has no email", () => {
    expect(historyActor({ userId: "u1", userEmail: null })).toEqual({
      kind: "unknown",
    });
  });
});

describe("historyValue", () => {
  const fmt = (iso: string) => `<${iso}>`;
  it("formats a value", () => {
    expect(historyValue("2026-01-01T00:00:00.000Z", fmt)).toBe(
      "<2026-01-01T00:00:00.000Z>",
    );
  });
  it("shows a dash for an empty value", () => {
    expect(historyValue(null, fmt)).toBe("—");
    expect(historyValue("", fmt)).toBe("—");
  });
});
