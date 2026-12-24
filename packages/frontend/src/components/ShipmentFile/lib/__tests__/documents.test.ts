/**
 * @file documents.test.ts
 * @description Unit tests for the transport-document helpers and their copy in the four locales.
 * @module @atlas/frontend/components/ShipmentFile/lib/__tests__/documents
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { createInstance, type TFunction } from "i18next";
import { beforeAll, describe, expect, it } from "vitest";
import de from "../../../../locales/de";
import en from "../../../../locales/en";
import es from "../../../../locales/es";
import fr from "../../../../locales/fr";
import {
  DOCUMENT_ERROR_CODES,
  documentErrorKey,
  groupDocumentsByLevel,
  isSeaDocumentType,
  legRangeText,
  typesForLevel,
} from "../documents";
import type {
  FileLeg,
  TransportDocument,
  TransportDocumentLevel,
} from "../../types/index";

// ==== 1. FIXTURES ====

const leg = (
  sequence: number,
  fromLabel: string | null,
  toLabel: string | null,
) => ({ id: `test_leg_${sequence}`, sequence, fromLabel, toLabel }) as FileLeg;

const legs = [
  leg(3, "Colombo", "Valencia"),
  leg(1, "Factory", "Singapore"),
  leg(2, "Singapore", "Colombo"),
];

const doc = (id: string, level: TransportDocumentLevel) =>
  ({ id, level }) as TransportDocument;

let t: TFunction;

beforeAll(async () => {
  const i18n = createInstance();
  t = await i18n.init({
    lng: "en",
    resources: { en: { translation: en } },
    interpolation: { escapeValue: false },
  });
});

/** Every leaf key of a copy tree, with its placeholders. */
function shape(tree: object, prefix = ""): string[] {
  return Object.entries(tree)
    .flatMap(([key, value]) =>
      typeof value === "string"
        ? [`${prefix}${key} ${(value.match(/{{\w+}}/g) ?? []).sort().join("")}`]
        : shape(value as object, `${prefix}${key}.`),
    )
    .sort();
}

// ==== 2. RANGE TEXT ====

describe("legRangeText", () => {
  it("names the sequences and the ends of a range", () => {
    expect(legRangeText(legs, "test_leg_2", "test_leg_3", t)).toBe(
      "Legs 2–3: Singapore → Valencia",
    );
  });

  it("names one leg when both ends are the same", () => {
    expect(legRangeText(legs, "test_leg_2", "test_leg_2", t)).toBe(
      "Leg 2: Singapore → Colombo",
    );
  });

  it("orders a reversed range by sequence", () => {
    expect(legRangeText(legs, "test_leg_3", "test_leg_2", t)).toBe(
      "Legs 2–3: Singapore → Valencia",
    );
  });

  it("is null without a range or with an unknown leg", () => {
    expect(legRangeText(legs, null, null, t)).toBeNull();
    expect(legRangeText(legs, "test_leg_2", null, t)).toBeNull();
    expect(legRangeText(legs, "test_leg_2", "test_leg_9", t)).toBeNull();
  });

  it("shows ? for a missing place", () => {
    expect(
      legRangeText([leg(1, null, null)], "test_leg_1", "test_leg_1", t),
    ).toBe("Leg 1: ? → ?");
  });
});

// ==== 3. GROUPS AND TYPES ====

describe("groupDocumentsByLevel", () => {
  it("orders house, master, submaster and keeps the order inside", () => {
    const groups = groupDocumentsByLevel([
      doc("test_s", "SUBMASTER"),
      doc("test_m", "MASTER"),
      doc("test_h1", "HOUSE"),
      doc("test_h2", "HOUSE"),
    ]);
    expect(groups.map((g) => [g.level, g.docs.map((d) => d.id)])).toEqual([
      ["HOUSE", ["test_h1", "test_h2"]],
      ["MASTER", ["test_m"]],
      ["SUBMASTER", ["test_s"]],
    ]);
  });

  it("leaves empty groups out", () => {
    expect(
      groupDocumentsByLevel([doc("test_m", "MASTER")]).map((g) => g.level),
    ).toEqual(["MASTER"]);
    expect(groupDocumentsByLevel([])).toEqual([]);
  });
});

describe("document types", () => {
  it("offers the house types to houses and the master types to the rest", () => {
    expect(typesForLevel("HOUSE")).toEqual([
      "HBL",
      "FBL",
      "HAWB",
      "CMR",
      "CIM",
    ]);
    expect(typesForLevel("MASTER")).toEqual(["MBL", "SWB", "MAWB"]);
    expect(typesForLevel("SUBMASTER")).toEqual(["MBL", "SWB", "MAWB"]);
  });

  it("knows the sea types", () => {
    expect(["HBL", "FBL", "MBL", "SWB"].every((x) => isSea(x))).toBe(true);
    expect(["HAWB", "CMR", "CIM", "MAWB"].some((x) => isSea(x))).toBe(false);
  });
});

const isSea = (type: string) =>
  isSeaDocumentType(type as TransportDocument["documentType"]);

// ==== 4. COPY ====

describe("document copy", () => {
  it("maps the document error codes and falls back to the file error", () => {
    expect(documentErrorKey("AWB_NUMBER_TAKEN")).toBe(
      "shipmentFile.documents.errors.AWB_NUMBER_TAKEN",
    );
    expect(documentErrorKey("Internal Server Error")).toBe(
      "shipmentFile.error",
    );
  });

  it("has a message for every error code", () => {
    expect(Object.keys(en.shipmentFile.documents.errors).sort()).toEqual(
      [...DOCUMENT_ERROR_CODES].sort(),
    );
  });

  it.each([
    ["es", es],
    ["de", de],
    ["fr", fr],
  ])("has the same keys and placeholders in %s", (_lng, locale) => {
    expect(shape(locale.shipmentFile.documents)).toEqual(
      shape(en.shipmentFile.documents),
    );
  });

  it("asks to confirm the number before issuing", () => {
    expect(
      t("shipmentFile.documents.confirmIssue", {
        type: "HBL",
        number: "HBL-2026-00001",
      }),
    ).toBe("Issue HBL number HBL-2026-00001? The number cannot be reused.");
  });
});
