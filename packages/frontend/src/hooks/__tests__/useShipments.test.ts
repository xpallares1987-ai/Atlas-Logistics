/**
 * @file useShipments.test.ts
 * @description Unit tests for dynamic entity default resolution and shipment option formatting (T-126).
 * @module @atlas/frontend/hooks/__tests__/useShipments
 * @see {@link AGENTS.md}
 */

import { describe, it, expect } from "vitest";
import {
  CANONICAL_FALLBACK_BOOKING_ID,
  CANONICAL_FALLBACK_SHIPMENT_ID,
  formatShipmentOptionLabel,
  resolveDefaultEntityId,
} from "../useShipments";

describe("useShipments dynamic entity resolution helpers (T-126)", () => {
  it("picks the first live shipment instead of hardcoded sh_demo_01 when DB records exist", () => {
    const shipments = [
      { id: "sh_live_999" },
      { id: CANONICAL_FALLBACK_SHIPMENT_ID },
    ];
    expect(resolveDefaultEntityId(shipments, "")).toBe("sh_live_999");
    expect(resolveDefaultEntityId(shipments, "nonexistent_id")).toBe(
      "sh_live_999",
    );
  });

  it("preserves an existing user-selected shipment id when present in loaded items", () => {
    const shipments = [{ id: "sh_live_101" }, { id: "sh_live_202" }];
    expect(resolveDefaultEntityId(shipments, "sh_live_202")).toBe(
      "sh_live_202",
    );
  });

  it("falls back to canonical IDs only when loaded list is empty and no custom ID is set", () => {
    expect(resolveDefaultEntityId([], "")).toBe(CANONICAL_FALLBACK_SHIPMENT_ID);
    expect(resolveDefaultEntityId([], "", CANONICAL_FALLBACK_BOOKING_ID)).toBe(
      CANONICAL_FALLBACK_BOOKING_ID,
    );
    expect(resolveDefaultEntityId([], "sh_manual_override")).toBe(
      "sh_manual_override",
    );
  });

  it("formats shipment selector labels cleanly with route when available", () => {
    expect(
      formatShipmentOptionLabel({
        id: "sh_1",
        trackingNumber: "ATLS-2026-1001",
        origin: "ESVLC",
        destination: "USNYC",
      }),
    ).toBe("ATLS-2026-1001 · ESVLC → USNYC");

    expect(
      formatShipmentOptionLabel({
        id: "sh_2",
        trackingNumber: "",
        origin: "",
        destination: "",
      }),
    ).toBe("sh_2");
  });
});
