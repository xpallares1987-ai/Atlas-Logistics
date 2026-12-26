/**
 * @file transport-documents-engine.test.ts
 * @description Unit tests of the pure transport documents engine: level/type and
 * type/mode matching, release-type rule, actions per status, numbering and the
 * leg range.
 * @module @atlas/tests/transport-documents-engine
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { describe, it, expect } from "vitest";
import {
  levelAllowsType,
  isSeaDocument,
  modesForPrimaryMode,
  documentModeMatches,
  releaseTypeError,
  documentActions,
  canIssueOnRole,
  documentOwnerSide,
  formatDocumentNumber,
  companySeriesCode,
  defaultSeriesPrefix,
  legRange,
  eblTransferFor,
  type DocumentActions,
} from "../src/scm/engines/transport-documents.engine.js";
import {
  FILE_USER_ROLES,
  TRANSPORT_DOCUMENT_STATUSES,
  type TransportDocumentStatus,
} from "../src/scm/engines/shipment-file.vocabulary.js";

describe("levelAllowsType", () => {
  it.each(["HBL", "FBL", "HAWB", "CMR", "CIM"] as const)(
    "HOUSE accepts %s only",
    (type) => {
      expect(levelAllowsType("HOUSE", type)).toBe(true);
      expect(levelAllowsType("MASTER", type)).toBe(false);
      expect(levelAllowsType("SUBMASTER", type)).toBe(false);
    },
  );
  it.each(["MBL", "SWB", "MAWB"] as const)(
    "MASTER and SUBMASTER accept %s, HOUSE does not",
    (type) => {
      expect(levelAllowsType("MASTER", type)).toBe(true);
      expect(levelAllowsType("SUBMASTER", type)).toBe(true);
      expect(levelAllowsType("HOUSE", type)).toBe(false);
    },
  );
});

describe("isSeaDocument", () => {
  it("is true for bills of lading and sea waybills only", () => {
    expect(
      ["HBL", "FBL", "MBL", "SWB"].map((t) => isSeaDocument(t as "HBL")),
    ).toEqual([true, true, true, true]);
    expect(
      ["HAWB", "CMR", "CIM", "MAWB"].map((t) => isSeaDocument(t as "CMR")),
    ).toEqual([false, false, false, false]);
  });
});

describe("modesForPrimaryMode", () => {
  it.each([
    ["SEA_FCL", ["SEA"]],
    ["SEA_LCL", ["SEA"]],
    ["AIR", ["AIR"]],
    ["ROAD", ["ROAD"]],
    ["RAIL", ["RAIL"]],
    ["MULTIMODAL", ["SEA", "AIR", "ROAD", "RAIL", "BARGE"]],
  ] as const)("maps %s", (mode, expected) => {
    expect(modesForPrimaryMode(mode)).toEqual(expected);
  });
});

describe("documentModeMatches", () => {
  it.each([
    ["HBL", ["ROAD", "BARGE"], true],
    ["HBL", ["AIR"], false],
    ["MBL", ["SEA"], true],
    ["SWB", ["BARGE"], true],
    ["HAWB", ["AIR"], true],
    ["MAWB", ["AIR"], true],
    ["MAWB", ["SEA"], false],
    ["CMR", ["ROAD"], true],
    ["CMR", ["RAIL"], false],
    ["CIM", ["RAIL"], true],
    ["FBL", [], true],
    ["HBL", [], false],
  ] as const)("%s over %j is %s", (type, modes, expected) => {
    expect(documentModeMatches(type, modes)).toBe(expected);
  });
});

describe("releaseTypeError", () => {
  it.each([
    ["HBL", null, true, "ISSUED", "RELEASE_TYPE_REQUIRED"],
    ["MBL", null, false, "RELEASED", "RELEASE_TYPE_REQUIRED"],
    ["HBL", null, true, "DRAFT", null],
    ["HBL", null, true, "VOID", null],
    ["HBL", "TELEX", true, "ISSUED", null],
    ["HAWB", "TELEX", true, "ISSUED", "RELEASE_TYPE_NOT_ALLOWED"],
    ["CMR", "ORIGINAL", false, "DRAFT", "RELEASE_TYPE_NOT_ALLOWED"],
    ["HAWB", null, true, "ISSUED", null],
    ["MBL", "EBL", false, "ISSUED", null],
    ["HBL", "EBL", true, "ISSUED", null],
    ["HBL", "EBL", false, "ISSUED", "RELEASE_TYPE_NOT_ALLOWED"],
    ["MBL", "EBL", true, "DRAFT", "RELEASE_TYPE_NOT_ALLOWED"],
    ["SWB", "EBL", false, "ISSUED", "RELEASE_TYPE_NOT_ALLOWED"],
  ] as const)(
    "%s with %s (atlas %s) to %s gives %s",
    (type, releaseType, issuedByAtlas, targetStatus, expected) => {
      expect(
        releaseTypeError({ type, releaseType, issuedByAtlas, targetStatus }),
      ).toBe(expected);
    },
  );
});

describe("documentActions", () => {
  const actions = (on: (keyof DocumentActions)[]): DocumentActions => ({
    edit: on.includes("edit"),
    issue: on.includes("issue"),
    amend: on.includes("amend"),
    release: on.includes("release"),
    void: on.includes("void"),
    endorse: on.includes("endorse"),
    surrender: on.includes("surrender"),
  });

  it.each([
    ["DRAFT", true, ["edit", "issue", "void"]],
    ["DRAFT", false, ["edit", "issue", "void"]],
    ["ISSUED", true, ["amend", "release", "void"]],
    ["ISSUED", false, ["edit", "release", "void"]],
    ["RELEASED", true, ["void"]],
    ["RELEASED", false, ["void"]],
    ["VOID", true, []],
    ["VOID", false, []],
  ] as const)("%s (atlas %s) allows %j", (status, issuedByAtlas, expected) => {
    expect(
      documentActions({
        status,
        issuedByAtlas,
        canEdit: true,
        canIssue: true,
        ebl: null,
      }),
    ).toEqual(actions([...expected]));
  });

  it("allows nothing without edit and issue rights", () => {
    for (const status of TRANSPORT_DOCUMENT_STATUSES) {
      expect(
        documentActions({
          status,
          issuedByAtlas: true,
          canEdit: false,
          canIssue: false,
          ebl: null,
        }),
      ).toEqual(actions([]));
    }
  });

  it("gates issue and amend on canIssue, the rest on canEdit", () => {
    const run = (status: TransportDocumentStatus, canEdit: boolean) =>
      documentActions({
        status,
        issuedByAtlas: true,
        canEdit,
        canIssue: !canEdit,
        ebl: null,
      });
    expect(run("DRAFT", true)).toEqual(actions(["edit", "void"]));
    expect(run("DRAFT", false)).toEqual(actions(["issue"]));
    expect(run("ISSUED", true)).toEqual(actions(["release", "void"]));
    expect(run("ISSUED", false)).toEqual(actions(["amend"]));
  });
});

describe("documentActions — eBL", () => {
  const base = {
    status: "ISSUED",
    issuedByAtlas: true,
    canEdit: true,
    canIssue: true,
  } as const;
  it("without a record, endorse and surrender are off", () =>
    expect(documentActions({ ...base, ebl: null })).toMatchObject({
      endorse: false,
      surrender: false,
      release: true,
    }));
  it("ISSUED record: endorse, surrender, amend, void on; release off", () =>
    expect(documentActions({ ...base, ebl: { status: "ISSUED" } })).toEqual({
      edit: false,
      issue: false,
      amend: true,
      release: false,
      void: true,
      endorse: true,
      surrender: true,
    }));
  it("ENDORSED record: amend off", () =>
    expect(
      documentActions({ ...base, ebl: { status: "ENDORSED" } }).amend,
    ).toBe(false));
  it("SURRENDERED record on a RELEASED document: everything off", () =>
    expect(
      documentActions({
        ...base,
        status: "RELEASED",
        ebl: { status: "SURRENDERED" },
      }),
    ).toEqual({
      edit: false,
      issue: false,
      amend: false,
      release: false,
      void: false,
      endorse: false,
      surrender: false,
    }));
  it("a caller who cannot issue cannot endorse or surrender", () =>
    expect(
      documentActions({ ...base, canIssue: false, ebl: { status: "ISSUED" } }),
    ).toMatchObject({ endorse: false, surrender: false }));
});

describe("eblTransferFor", () => {
  it("maps roles", () => {
    expect(eblTransferFor("BANK")).toBe("PLEDGE_TO_BANK");
    expect(eblTransferFor("CONSIGNEE")).toBe("SPECIAL_ENDORSEMENT");
    expect(eblTransferFor("SHIPPER")).toBe("SPECIAL_ENDORSEMENT");
  });
});

describe("canIssueOnRole", () => {
  it("is true for FORWARDER and CARRIER only", () => {
    expect(FILE_USER_ROLES.filter(canIssueOnRole)).toEqual([
      "FORWARDER",
      "CARRIER",
    ]);
  });
});

describe("documentOwnerSide", () => {
  it("is PROVIDER for house and CARRIER for master levels", () => {
    expect(documentOwnerSide("HOUSE")).toBe("PROVIDER");
    expect(documentOwnerSide("MASTER")).toBe("CARRIER");
    expect(documentOwnerSide("SUBMASTER")).toBe("CARRIER");
  });
});

describe("formatDocumentNumber", () => {
  it("pads to the width and never truncates", () => {
    expect(formatDocumentNumber("HBL-2026-", 7, 5)).toBe("HBL-2026-00007");
    expect(formatDocumentNumber("X-", 123456, 5)).toBe("X-123456");
  });
});

describe("companySeriesCode", () => {
  it.each([
    [{ id: "comp_atlas_01", groupCode: null }, "COMPAT"],
    [{ id: "x", groupCode: " ac-me " }, "ACME"],
    [{ id: "comp_atlas_01", groupCode: " - " }, "COMPAT"],
  ])("derives %j as %s", (company, expected) => {
    expect(companySeriesCode(company)).toBe(expected);
  });
});

describe("defaultSeriesPrefix", () => {
  it("adds the company code for HAWB and MAWB", () => {
    expect(defaultSeriesPrefix("HBL", 2026, "ACME")).toBe("HBL-2026-");
    expect(defaultSeriesPrefix("HAWB", 2026, "ACME")).toBe("HAWB-ACME-2026-");
    // AWB numbers are global, so both air types carry the company code.
    expect(defaultSeriesPrefix("MAWB", 2026, "ACME")).toBe("MAWB-ACME-2026-");
  });

  it("numbers consolidations CONS-<year>-", () => {
    expect(defaultSeriesPrefix("CONSOLIDATION", 2026, "ATL")).toBe(
      "CONS-2026-",
    );
  });
});

describe("legRange", () => {
  const legs = [
    { id: "c", sequence: 3 },
    { id: "a", sequence: 1 },
    { id: "d", sequence: 4 },
    { id: "b", sequence: 2 },
  ];
  it("returns the legs between both ends in sequence order, either way", () => {
    expect(legRange(legs, "c", "a")?.map((l) => l.id)).toEqual(["a", "b", "c"]);
    expect(legRange(legs, "a", "c")?.map((l) => l.id)).toEqual(["a", "b", "c"]);
    expect(legRange(legs, "d", "d")?.map((l) => l.id)).toEqual(["d"]);
  });
  it("is null when either end is missing", () => {
    expect(legRange(legs, "a", "zz")).toBeNull();
    expect(legRange(legs, "zz", "a")).toBeNull();
  });
});
