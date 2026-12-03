import { describe, expect, it } from "vitest";
import {
  assertFeedStatusChange,
  normalizeShipmentStatus,
  ShipmentStatusError,
} from "../../src/lib/shipment-status.js";

describe("shipment status guard", () => {
  it("normalizes case and whitespace", () => {
    expect(normalizeShipmentStatus(" in_transit ")).toBe("IN_TRANSIT");
  });

  it("accepts a known status change", () => {
    expect(assertFeedStatusChange("BOOKED", "in_transit")).toBe("IN_TRANSIT");
  });

  it("rejects an unknown status", () => {
    expect(() => assertFeedStatusChange("BOOKED", "TELEPORTED")).toThrow(
      ShipmentStatusError,
    );
  });

  it("refuses to reopen a terminal shipment", () => {
    expect(() => assertFeedStatusChange("DELIVERED", "IN_TRANSIT")).toThrow(
      ShipmentStatusError,
    );
  });

  it("allows a missing previous status", () => {
    expect(assertFeedStatusChange(undefined, "PLANNED")).toBe("PLANNED");
  });
});
