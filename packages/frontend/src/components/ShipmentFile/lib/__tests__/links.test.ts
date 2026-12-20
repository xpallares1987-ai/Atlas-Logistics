/**
 * @file links.test.ts
 * @description Unit tests for the pure link-panel helpers.
 * @module @atlas/frontend/components/ShipmentFile/lib/__tests__/links
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import { describe, expect, it } from "vitest";
import {
  LINK_ROLES,
  SEARCHABLE_LINK_ROLES,
  buildAddLinkInput,
  groupLinksByRole,
  linkErrorKey,
  linkTargetId,
} from "../links";
import type { FileLink, FileLinkRole } from "../../types/index";

function link(
  id: string,
  linkRole: FileLinkRole,
  extra: Partial<FileLink> = {},
): FileLink {
  return {
    id,
    fileId: "test_f1",
    companyId: "c-1",
    linkRole,
    shipmentId: null,
    purchaseOrderId: null,
    bookingId: null,
    airwayBillId: null,
    roadConsignmentId: null,
    customsClearanceId: null,
    commercialContractId: null,
    label: null,
    createdAt: null,
    updatedAt: null,
    ...extra,
  };
}

describe("LINK_ROLES", () => {
  it("keeps the server FILE_LINK_ROLES order", () => {
    expect(LINK_ROLES).toEqual([
      "PRIMARY_SHIPMENT",
      "HOUSE_SHIPMENT",
      "PURCHASE_ORDER",
      "BOOKING",
      "AIRWAY_BILL",
      "ROAD_CONSIGNMENT",
      "CUSTOMS_CLEARANCE",
      "COMMERCIAL_CONTRACT",
    ]);
  });

  it("searchable roles exclude the primary shipment but keep AWB", () => {
    expect(SEARCHABLE_LINK_ROLES).not.toContain("PRIMARY_SHIPMENT");
    expect(SEARCHABLE_LINK_ROLES).toContain("AIRWAY_BILL");
    expect(SEARCHABLE_LINK_ROLES).toHaveLength(7);
  });
});

describe("groupLinksByRole", () => {
  it("groups in role order and omits empty roles", () => {
    const groups = groupLinksByRole([
      link("l3", "BOOKING", { bookingId: "b1" }),
      link("l1", "PRIMARY_SHIPMENT", { shipmentId: "s1" }),
      link("l4", "BOOKING", { bookingId: "b2" }),
      link("l2", "HOUSE_SHIPMENT", { shipmentId: "s2" }),
    ]);
    expect(groups.map((g) => g.role)).toEqual([
      "PRIMARY_SHIPMENT",
      "HOUSE_SHIPMENT",
      "BOOKING",
    ]);
    expect(groups[2].links.map((l) => l.id)).toEqual(["l3", "l4"]);
  });

  it("returns an empty list for no links", () => {
    expect(groupLinksByRole([])).toEqual([]);
  });
});

describe("linkTargetId", () => {
  it("reads the id column that matches the role", () => {
    expect(
      linkTargetId(link("l", "AIRWAY_BILL", { airwayBillId: "awb1" })),
    ).toBe("awb1");
    expect(
      linkTargetId(
        link("l", "COMMERCIAL_CONTRACT", { commercialContractId: "k1" }),
      ),
    ).toBe("k1");
  });

  it("falls back to the link id when the column is empty", () => {
    expect(linkTargetId(link("l9", "BOOKING"))).toBe("l9");
  });
});

describe("buildAddLinkInput", () => {
  it.each([
    ["HOUSE_SHIPMENT", "shipmentId"],
    ["PURCHASE_ORDER", "purchaseOrderId"],
    ["BOOKING", "bookingId"],
    ["AIRWAY_BILL", "airwayBillId"],
    ["ROAD_CONSIGNMENT", "roadConsignmentId"],
    ["CUSTOMS_CLEARANCE", "customsClearanceId"],
    ["COMMERCIAL_CONTRACT", "commercialContractId"],
  ] as const)("%s sends only %s", (role, field) => {
    expect(buildAddLinkInput(role, "x1")).toEqual({
      linkRole: role,
      [field]: "x1",
    });
  });
});

describe("linkErrorKey", () => {
  it("maps known server codes", () => {
    expect(linkErrorKey("LINK_TYPE_OPERATOR_ONLY")).toBe(
      "shipmentFile.links.errors.LINK_TYPE_OPERATOR_ONLY",
    );
    expect(linkErrorKey("SHIPMENT_ALREADY_PRIMARY")).toBe(
      "shipmentFile.links.errors.SHIPMENT_ALREADY_PRIMARY",
    );
    expect(linkErrorKey("PRIMARY_LINK_REQUIRED")).toBe(
      "shipmentFile.links.errors.PRIMARY_LINK_REQUIRED",
    );
    expect(linkErrorKey("NOT_FOUND")).toBe(
      "shipmentFile.links.errors.NOT_FOUND",
    );
  });

  it("falls back to the generic key", () => {
    expect(linkErrorKey("boom")).toBe("shipmentFile.links.errors.generic");
    expect(linkErrorKey(undefined)).toBe("shipmentFile.links.errors.generic");
  });
});
