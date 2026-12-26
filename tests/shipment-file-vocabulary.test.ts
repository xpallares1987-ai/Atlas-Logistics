/**
 * @file shipment-file-vocabulary.test.ts
 * @description Contract tests for the shipment file vocabulary tuples and the
 * legacy-text parsers (`incotermFromLegacy`, `primaryModeFromServiceType`).
 * @module @atlas/tests/shipment-file-vocabulary
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import { describe, it, expect } from "vitest";
import {
  DOCUMENT_ALLOWED_CODES,
  LEG_ALLOWED_CODES,
} from "../src/scm/engines/file-milestone-templates.js";
import {
  FILE_USER_ROLES,
  FILE_PRINCIPALS,
  FILE_PRIMARY_MODES,
  INCOTERM_RULES,
  SEGMENT_CODES,
  SEGMENT_OWNERSHIPS,
  FILE_OPS_STATUSES,
  FILE_FINANCIAL_STATUSES,
  MILESTONE_SCOPE_TYPES,
  MILESTONE_OWNER_SIDES,
  MILESTONE_SOURCES,
  FILE_LINK_ROLES,
  MILESTONE_CODES,
  CORRECTION_FIELDS,
  TRADER_PARTIES,
  LEG_MODES,
  LEG_LOAD_TYPES,
  TRANSPORT_SEGMENT_CODES,
  TRANSPORT_DOCUMENT_LEVELS,
  TRANSPORT_DOCUMENT_TYPES,
  TRANSPORT_DOCUMENT_STATUSES,
  RELEASE_TYPES,
  FREIGHT_TERMS,
  HOUSE_DOCUMENT_TYPES,
  MASTER_DOCUMENT_TYPES,
  SEA_DOCUMENT_TYPES,
  incotermFromLegacy,
  primaryModeFromServiceType,
} from "../src/scm/engines/shipment-file.vocabulary.js";

describe("shipment file vocabulary tuples", () => {
  it("has 11 segment codes in the spec order", () => {
    expect(SEGMENT_CODES.length).toBe(11);
    expect([...SEGMENT_CODES]).toEqual([
      "COMMERCIAL_ORDER",
      "PRODUCTION",
      "ORIGIN_LOADING",
      "EXPORT_CLEARANCE",
      "PRE_CARRIAGE",
      "MAIN_CARRIAGE",
      "CARGO_INSURANCE",
      "DEST_UNLOADING",
      "IMPORT_CLEARANCE",
      "ON_CARRIAGE",
      "FINAL_UNLOADING",
    ]);
  });

  it("has 47 unique milestone codes", () => {
    expect(MILESTONE_CODES.length).toBe(47);
    expect(new Set(MILESTONE_CODES).size).toBe(47);
    expect(MILESTONE_CODES).toContain("DOCUMENT_ISSUED");
    expect(MILESTONE_CODES).toContain("DOCUMENT_RELEASED");
  });

  it("has the 11 Incoterms 2020 rules", () => {
    expect([...INCOTERM_RULES].sort()).toEqual(
      [
        "EXW",
        "FCA",
        "FAS",
        "FOB",
        "CFR",
        "CIF",
        "CPT",
        "CIP",
        "DAP",
        "DPU",
        "DDP",
      ].sort(),
    );
  });

  it("has the fixed roles, principals, statuses and link roles", () => {
    expect([...FILE_USER_ROLES]).toEqual([
      "SELLER",
      "BUYER",
      "TRADER",
      "FORWARDER",
      "CUSTOMS_BROKER",
      "CARRIER",
      "WAREHOUSE",
    ]);
    expect([...FILE_PRINCIPALS]).toEqual(["SELLER", "BUYER"]);
    expect([...FILE_PRIMARY_MODES]).toEqual([
      "SEA_FCL",
      "SEA_LCL",
      "AIR",
      "ROAD",
      "RAIL",
      "MULTIMODAL",
    ]);
    expect([...SEGMENT_OWNERSHIPS]).toEqual([
      "OWN",
      "COUNTERPARTY",
      "PROVIDER_SCOPE",
      "OUT_OF_SCOPE",
    ]);
    expect([...FILE_OPS_STATUSES]).toEqual([
      "DRAFT",
      "ORDERED",
      "PLANNED",
      "CARGO_READY",
      "HANDED_OVER",
      "EXPORT_CLEARED",
      "IN_TRANSIT",
      "ARRIVED",
      "IMPORT_CLEARED",
      "RELEASED",
      "DELIVERED",
      "EQUIPMENT_RETURNED",
      "OPS_COMPLETE",
      "CANCELLED",
    ]);
    expect([...FILE_FINANCIAL_STATUSES]).toEqual(["OPEN"]);
    expect([...MILESTONE_SCOPE_TYPES]).toEqual([
      "FILE",
      "SEGMENT",
      "LEG",
      "DOCUMENT",
      "EQUIPMENT",
    ]);
    expect([...MILESTONE_OWNER_SIDES]).toEqual([
      "SELLER",
      "BUYER",
      "CARRIER",
      "AUTHORITY",
      "PROVIDER",
    ]);
    expect([...MILESTONE_SOURCES]).toEqual([
      "MANUAL",
      "SYSTEM",
      "EDI",
      "DCSA",
      "IATA",
      "PCS",
      "AEAT",
      "IMPORT",
      "CONSOLIDATION",
    ]);
    expect([...FILE_LINK_ROLES]).toEqual([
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
});

describe("incotermFromLegacy", () => {
  it.each([
    ["FOB", "FOB"],
    ["fob", "FOB"],
    ["FOB Shanghai", "FOB"],
    [" cif ", "CIF"],
    ["DAT", "DPU"],
    ["XYZ", null],
    ["", null],
    [null, null],
  ])("maps %j to %j", (raw, expected) => {
    expect(incotermFromLegacy(raw as string | null)).toBe(expected);
  });
});

describe("primaryModeFromServiceType", () => {
  it.each([
    ["FCL", "SEA_FCL"],
    ["LCL", "SEA_LCL"],
    ["AIR", "AIR"],
    ["FTL", "ROAD"],
    ["LTL", "ROAD"],
    ["RAIL", "RAIL"],
    ["SOMETHING", "MULTIMODAL"],
    [null, "MULTIMODAL"],
  ])("maps %j to %s", (raw, expected) => {
    expect(primaryModeFromServiceType(raw as string | null)).toBe(expected);
  });
});

describe("phase 2 vocabulary tuples", () => {
  it("lists the correctable milestone fields", () => {
    expect(CORRECTION_FIELDS).toEqual(["ACTUAL", "PLANNED"]);
  });

  it("lists the trader parties", () => {
    expect(TRADER_PARTIES).toEqual([
      "SUPPLIER",
      "TRADER",
      "CUSTOMER",
      "CONFLICT",
    ]);
  });
});

describe("transport leg vocabulary", () => {
  it("lists leg modes, load types and transport segments", () => {
    expect(LEG_MODES).toEqual(["SEA", "AIR", "ROAD", "RAIL", "BARGE"]);
    expect(LEG_LOAD_TYPES).toEqual(["FCL", "LCL"]);
    expect(TRANSPORT_SEGMENT_CODES).toEqual([
      "PRE_CARRIAGE",
      "MAIN_CARRIAGE",
      "ON_CARRIAGE",
    ]);
  });

  it("allows only DEPARTED and ARRIVED on a leg", () => {
    expect(LEG_ALLOWED_CODES).toEqual(["DEPARTED", "ARRIVED"]);
  });
});

describe("transport document vocabulary", () => {
  it("lists levels, types, statuses, release types and freight terms", () => {
    expect(TRANSPORT_DOCUMENT_LEVELS).toEqual(["HOUSE", "MASTER", "SUBMASTER"]);
    expect(TRANSPORT_DOCUMENT_TYPES).toEqual([
      "HBL",
      "FBL",
      "HAWB",
      "CMR",
      "CIM",
      "MBL",
      "SWB",
      "MAWB",
    ]);
    expect(TRANSPORT_DOCUMENT_STATUSES).toEqual([
      "DRAFT",
      "ISSUED",
      "RELEASED",
      "VOID",
    ]);
    expect(RELEASE_TYPES).toEqual(["ORIGINAL", "TELEX", "SEAWAY", "EBL"]);
    expect(FREIGHT_TERMS).toEqual(["PREPAID", "COLLECT"]);
    expect(HOUSE_DOCUMENT_TYPES).toEqual(["HBL", "FBL", "HAWB", "CMR", "CIM"]);
    expect(MASTER_DOCUMENT_TYPES).toEqual(["MBL", "SWB", "MAWB"]);
    expect(SEA_DOCUMENT_TYPES).toEqual(["HBL", "FBL", "MBL", "SWB"]);
  });

  it("allows only the two document milestones on a document", () => {
    expect(DOCUMENT_ALLOWED_CODES).toEqual([
      "DOCUMENT_ISSUED",
      "DOCUMENT_RELEASED",
    ]);
  });
});
