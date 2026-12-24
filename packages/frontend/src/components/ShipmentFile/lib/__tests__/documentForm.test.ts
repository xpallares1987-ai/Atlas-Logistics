/**
 * @file documentForm.test.ts
 * @description Unit tests for the document drawer's form-state helpers.
 * @module @atlas/frontend/components/ShipmentFile/lib/__tests__/documentForm
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { describe, expect, it } from "vitest";
import {
  documentFormFromView,
  documentFormToAmendBody,
  documentFormToCreateBody,
  documentFormToPatchBody,
  emptyDocumentForm,
  validateDocumentForm,
} from "../documentForm";
import type { TransportDocument } from "../../types/index";

// ==== 1. FIXTURES ====

const saved = {
  id: "test_tdoc_1",
  level: "HOUSE",
  documentType: "HBL",
  issuedByAtlas: false,
  status: "ISSUED",
  number: "TEST-HBL-1",
  issuedAt: "2026-12-01T10:30:45.000Z",
  releaseType: "TELEX",
  issuerAddressId: null,
  shipperAddressId: "test_shipper",
  shipperLabel: "Test Shipper, Singapore",
  consigneeAddressId: null,
  notifyAddressId: null,
  fromLegId: "test_leg_1",
  toLegId: "test_leg_2",
  packages: 10,
  packageType: "PX",
  grossWeightKg: 1250.5,
  volumeCbm: 0,
  goodsDescription: "Test goods",
  marksAndNumbers: null,
  freightTerms: "PREPAID",
  placeOfIssue: null,
  numberOfOriginals: 3,
  airwayBillId: null,
  roadConsignmentId: null,
} as TransportDocument;

// ==== 2. BUILDERS ====

describe("emptyDocumentForm", () => {
  it("starts on the first type of the level with nothing filled", () => {
    expect(emptyDocumentForm("HOUSE").documentType).toBe("HBL");
    expect(emptyDocumentForm("MASTER").documentType).toBe("MBL");
    expect(documentFormToCreateBody(emptyDocumentForm("MASTER"), true)).toEqual(
      { level: "MASTER", documentType: "MBL", issuedByAtlas: true },
    );
  });
});

describe("documentFormToCreateBody", () => {
  it("sends the filled fields with numbers as numbers", () => {
    const state = {
      ...emptyDocumentForm("HOUSE"),
      number: " TEST-1 ",
      issuedAt: "2026-12-01T10:30",
      releaseType: "ORIGINAL" as const,
      grossWeightKg: "12.5",
      volumeCbm: "0",
      goodsDescription: "  ",
    };
    expect(documentFormToCreateBody(state, false)).toEqual({
      level: "HOUSE",
      documentType: "HBL",
      issuedByAtlas: false,
      number: "TEST-1",
      issuedAt: new Date("2026-12-01T10:30").toISOString(),
      releaseType: "ORIGINAL",
      grossWeightKg: 12.5,
      volumeCbm: 0,
    });
  });

  it("never gives a draft a number or an issue date", () => {
    const state = {
      ...emptyDocumentForm("HOUSE"),
      number: "TEST-1",
      issuedAt: "2026-12-01T10:30",
    };
    expect(documentFormToCreateBody(state, true)).toEqual({
      level: "HOUSE",
      documentType: "HBL",
      issuedByAtlas: true,
    });
  });
});

describe("documentFormToPatchBody", () => {
  it("is empty when nothing changed", () => {
    expect(documentFormToPatchBody(documentFormFromView(saved), saved)).toEqual(
      {},
    );
  });

  it("sends only the changed keys, with null for a cleared field", () => {
    const state = {
      ...documentFormFromView(saved),
      number: "TEST-HBL-2",
      packages: "",
      goodsDescription: " ",
      releaseType: null,
      shipperAddressId: null,
    };
    expect(documentFormToPatchBody(state, saved)).toEqual({
      number: "TEST-HBL-2",
      packages: null,
      goodsDescription: null,
      releaseType: null,
      shipperAddressId: null,
    });
  });
});

// ==== 3. VALIDATION ====

const key = (name: string) => `shipmentFile.documents.validation.${name}`;

describe("validateDocumentForm", () => {
  const registered = () => documentFormFromView(saved);

  it("accepts a complete registration and an empty draft", () => {
    expect(validateDocumentForm(registered(), "register")).toEqual({});
    expect(validateDocumentForm(emptyDocumentForm("HOUSE"), "draft")).toEqual(
      {},
    );
  });

  it("requires a number to register", () => {
    expect(
      validateDocumentForm({ ...registered(), number: " " }, "register"),
    ).toEqual({ number: key("numberRequired") });
  });

  it("requires a release type to register a sea document only", () => {
    const hbl = { ...registered(), releaseType: null };
    expect(validateDocumentForm(hbl, "register")).toEqual({
      releaseType: key("releaseTypeRequired"),
    });
    expect(
      validateDocumentForm({ ...hbl, documentType: "CMR" }, "register"),
    ).toEqual({});
  });

  it("wants both range ends or none, on the empty one", () => {
    expect(
      validateDocumentForm({ ...registered(), toLegId: null }, "register"),
    ).toEqual({ toLegId: key("rangeIncomplete") });
    expect(
      validateDocumentForm({ ...registered(), fromLegId: null }, "draft"),
    ).toEqual({ fromLegId: key("rangeIncomplete") });
  });

  it("rejects negative, unreadable and fractional counts", () => {
    expect(
      validateDocumentForm(
        {
          ...registered(),
          packages: "1.5",
          grossWeightKg: "-1",
          volumeCbm: "abc",
          numberOfOriginals: "11",
        },
        "register",
      ),
    ).toEqual({
      packages: key("wholeNumber"),
      grossWeightKg: key("nonNegative"),
      volumeCbm: key("nonNegative"),
      numberOfOriginals: key("originalsRange"),
    });
  });
});

describe("documentFormToAmendBody", () => {
  it("sends only the changed fields, never number, issue date or AWB", () => {
    const state = {
      ...documentFormFromView(saved),
      number: "TEST-OTHER",
      issuedAt: "2026-12-02T09:00",
      airwayBillId: "test_awb",
      packages: "12",
    };
    expect(documentFormToAmendBody(state, saved)).toEqual({ packages: 12 });
  });

  it("is empty for an unchanged form", () => {
    expect(documentFormToAmendBody(documentFormFromView(saved), saved)).toEqual(
      {},
    );
  });
});
