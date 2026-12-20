/**
 * @file trader.test.ts
 * @description Tests for formatTraderContracts.
 * @module @atlas/frontend/components/ShipmentFile/lib/__tests__
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import { describe, expect, it } from "vitest";
import { formatTraderContracts } from "../trader";

const labels = { buy: "Buy", sell: "Sell" };
const base = {
  incotermRule: null,
  incotermNamedPlace: null,
  purchaseIncotermRule: null,
  purchaseIncotermNamedPlace: null,
} as const;

describe("formatTraderContracts", () => {
  it("joins both contracts", () =>
    expect(
      formatTraderContracts(
        {
          incotermRule: "DAP",
          incotermNamedPlace: "Madrid",
          purchaseIncotermRule: "FOB",
          purchaseIncotermNamedPlace: "Shanghai",
        },
        labels,
      ),
    ).toBe("Buy FOB Shanghai · Sell DAP Madrid"));
  it("omits empty named places without dangling spaces", () =>
    expect(
      formatTraderContracts(
        { ...base, incotermRule: "DAP", purchaseIncotermRule: "FOB" },
        labels,
      ),
    ).toBe("Buy FOB · Sell DAP"));
  it("shows only the purchase side when there is no sale rule", () =>
    expect(
      formatTraderContracts(
        {
          ...base,
          purchaseIncotermRule: "FOB",
          purchaseIncotermNamedPlace: "Shanghai",
        },
        labels,
      ),
    ).toBe("Buy FOB Shanghai"));
  it("shows only the sale side when there is no purchase rule", () =>
    expect(
      formatTraderContracts(
        { ...base, incotermRule: "DAP", incotermNamedPlace: " Madrid " },
        labels,
      ),
    ).toBe("Sell DAP Madrid"));
  it("returns an empty string with no rules", () =>
    expect(formatTraderContracts(base, labels)).toBe(""));
});
