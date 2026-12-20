/**
 * @file roleChange.test.ts
 * @description Tests for the role-change payload helpers (re-seeding and buildRoleChangeBody).
 * @module @atlas/frontend/components/ShipmentFile/lib/__tests__
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import { describe, expect, it } from "vitest";
import {
  buildRoleChangeBody,
  fileContract,
  reseedDrafts,
  toDraft,
} from "../roleChange";
import type { FileUserRole, ShipmentFileRow } from "../../types/index";

function makeFile(over: Partial<ShipmentFileRow>): ShipmentFileRow {
  return {
    userRole: "SELLER",
    actingFor: null,
    incotermRule: "FOB",
    incotermNamedPlace: "Shanghai",
    namedPlaceIsSellerPremises: false,
    purchaseIncotermRule: null,
    purchaseIncotermNamedPlace: null,
    purchaseNamedPlaceIsSellerPremises: null,
    ...over,
  } as ShipmentFileRow;
}

/** The state the modal holds after picking `role` on `file`, with no further edits. */
function picked(file: ShipmentFileRow, role: FileUserRole) {
  const seeded = reseedDrafts(role, file);
  return {
    role,
    actingFor: "" as const,
    sale: seeded?.sale ?? toDraft(fileContract(file)),
    purchase:
      seeded?.purchase ??
      toDraft({
        rule: file.purchaseIncotermRule,
        namedPlace: file.purchaseIncotermNamedPlace,
        namedPlaceIsSellerPremises: file.purchaseNamedPlaceIsSellerPremises,
      }),
  };
}

describe("buildRoleChangeBody", () => {
  it("(a) SELLER -> TRADER keeps the sale contract and sends no empty purchase keys", () => {
    const file = makeFile({});
    const body = buildRoleChangeBody(file, picked(file, "TRADER"));
    expect(body).toEqual({ role: "TRADER", actingFor: null });
  });

  it("(a) SELLER -> TRADER sends purchase fields once the user fills them", () => {
    const file = makeFile({});
    const state = picked(file, "TRADER");
    state.purchase = { rule: "EXW", place: " Ningbo ", premises: true };
    expect(buildRoleChangeBody(file, state)).toEqual({
      role: "TRADER",
      actingFor: null,
      purchaseIncotermRule: "EXW",
      purchaseIncotermNamedPlace: "Ningbo",
      purchaseNamedPlaceIsSellerPremises: true,
    });
  });

  it("(b) BUYER -> TRADER moves the contract to purchase and nulls the sale side", () => {
    const file = makeFile({ userRole: "BUYER" });
    const body = buildRoleChangeBody(file, picked(file, "TRADER"));
    expect(body).toEqual({
      role: "TRADER",
      actingFor: null,
      incotermRule: null,
      incotermNamedPlace: null,
      purchaseIncotermRule: "FOB",
      purchaseIncotermNamedPlace: "Shanghai",
      // the moved contract keeps its explicit "not seller premises" flag
      purchaseNamedPlaceIsSellerPremises: false,
    });
  });

  it("(c) editing a TRADER file sends only the changed fields", () => {
    const file = makeFile({
      userRole: "TRADER",
      purchaseIncotermRule: "FOB",
      purchaseIncotermNamedPlace: "Shanghai",
      purchaseNamedPlaceIsSellerPremises: false,
      incotermRule: "DAP",
      incotermNamedPlace: "Madrid",
    });
    const state = picked(file, "TRADER");
    state.purchase = { ...state.purchase, place: "Ningbo" };
    expect(buildRoleChangeBody(file, state)).toEqual({
      role: "TRADER",
      actingFor: null,
      purchaseIncotermNamedPlace: "Ningbo",
    });
  });

  it("(d) TRADER -> FORWARDER sends all three purchase fields as null", () => {
    const file = makeFile({
      userRole: "TRADER",
      purchaseIncotermRule: "FOB",
      purchaseIncotermNamedPlace: "Shanghai",
      purchaseNamedPlaceIsSellerPremises: true,
    });
    const state = {
      ...picked(file, "FORWARDER"),
      actingFor: "SELLER" as const,
    };
    expect(buildRoleChangeBody(file, state)).toEqual({
      role: "FORWARDER",
      actingFor: "SELLER",
      purchaseIncotermRule: null,
      purchaseIncotermNamedPlace: null,
      purchaseNamedPlaceIsSellerPremises: null,
    });
  });

  it("(e) a non-trader to non-trader change carries no purchase keys", () => {
    const file = makeFile({});
    const body = buildRoleChangeBody(file, picked(file, "BUYER"));
    expect(body).toEqual({ role: "BUYER", actingFor: null });
    expect(Object.keys(body).some((k) => k.startsWith("purchase"))).toBe(false);
  });
});

describe("reseedDrafts", () => {
  it("returns null on a TRADER file so edits are kept", () =>
    expect(
      reseedDrafts("SELLER", makeFile({ userRole: "TRADER" })),
    ).toBeNull());
  it("restores the stored contract between non-trader roles", () =>
    expect(reseedDrafts("BUYER", makeFile({}))).toEqual({
      sale: { rule: "FOB", place: "Shanghai", premises: false },
    }));
});

describe("null premises flag (review fix: null means the seller's premises)", () => {
  it("toDraft shows a null flag as checked", () => {
    expect(
      toDraft({
        rule: "FCA",
        namedPlace: "Ningbo",
        namedPlaceIsSellerPremises: null,
      }).premises,
    ).toBe(true);
    expect(
      toDraft({
        rule: "FCA",
        namedPlace: "Ningbo",
        namedPlaceIsSellerPremises: false,
      }).premises,
    ).toBe(false);
  });

  it("an untouched draft of a null-flag contract produces no diff", () => {
    const file = makeFile({
      userRole: "TRADER",
      incotermRule: "FCA",
      namedPlaceIsSellerPremises: null,
      purchaseIncotermRule: "FCA",
      purchaseIncotermNamedPlace: "Ningbo",
      purchaseNamedPlaceIsSellerPremises: null,
    });
    const state = picked(file, "TRADER");
    expect(state.sale.premises).toBe(true);
    expect(state.purchase.premises).toBe(true);
    expect(buildRoleChangeBody(file, state)).toEqual({
      role: "TRADER",
      actingFor: null,
    });
  });

  it("sends an explicit boolean when an EXW/FCA contract with a null flag changes", () => {
    const file = makeFile({
      userRole: "TRADER",
      purchaseIncotermRule: "FCA",
      purchaseIncotermNamedPlace: "Ningbo",
      purchaseNamedPlaceIsSellerPremises: null,
    });
    const state = picked(file, "TRADER");
    state.purchase = { ...state.purchase, place: "Shanghai" };
    expect(buildRoleChangeBody(file, state)).toMatchObject({
      purchaseIncotermNamedPlace: "Shanghai",
      purchaseNamedPlaceIsSellerPremises: true,
    });
  });
});
