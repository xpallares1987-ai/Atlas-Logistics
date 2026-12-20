/**
 * @file party.test.ts
 * @description Tests for partyTone, partyLabelKey and prefillContracts.
 * @module @atlas/frontend/components/ShipmentFile/lib/__tests__
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import { describe, expect, it } from "vitest";
import { partyLabelKey, partyTone, prefillContracts } from "../index";
import type { ShipmentFileRow } from "../../types/index";

const file = {
  incotermRule: "FOB",
  incotermNamedPlace: "Shanghai",
  namedPlaceIsSellerPremises: false,
} as ShipmentFileRow;

describe("partyTone", () => {
  it("maps TRADER to own", () => expect(partyTone("TRADER")).toBe("own"));
  it.each(["SUPPLIER", "CUSTOMER", "CONFLICT"] as const)(
    "maps %s to counterparty",
    (p) => expect(partyTone(p)).toBe("counterparty"),
  );
  it("maps null to unknown", () => expect(partyTone(null)).toBe("unknown"));
});

describe("partyLabelKey", () => {
  it("lowercases the party", () =>
    expect(partyLabelKey("SUPPLIER")).toBe("shipmentFile.party.supplier"));
  it("falls back to unknown", () =>
    expect(partyLabelKey(null)).toBe("shipmentFile.party.unknown"));
});

describe("prefillContracts", () => {
  it("moves a BUYER contract to purchase", () => {
    const r = prefillContracts("BUYER", file);
    expect(r.purchase.rule).toBe("FOB");
    expect(r.purchase.namedPlace).toBe("Shanghai");
    expect(r.sale).toEqual({
      rule: null,
      namedPlace: null,
      namedPlaceIsSellerPremises: null,
    });
  });
  it.each(["SELLER", "FORWARDER"] as const)(
    "moves a %s contract to sale",
    (role) => {
      const r = prefillContracts(role, file);
      expect(r.sale.rule).toBe("FOB");
      expect(r.sale.namedPlaceIsSellerPremises).toBe(false);
      expect(r.purchase.rule).toBeNull();
      expect(r.purchase.namedPlace).toBeNull();
    },
  );
});
