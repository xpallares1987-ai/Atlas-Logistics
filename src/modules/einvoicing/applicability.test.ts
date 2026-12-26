/**
 * @file applicability.test.ts
 * @description Boundary tests of the e-invoicing applicability rules: the EUR 8,000,000 threshold, the 2027, 2028 and 2029 dates, the companion PDF window and the incomplete-input cases.
 * @module @atlas/modules/einvoicing/applicability.test
 * @see docs/superpowers/specs/2026-12-26-b2b-einvoicing-phase-1-scope-design.md
 */
import { describe, expect, it } from "vitest";
import {
  evaluateEinvoicingApplicability,
  obligationsOn,
} from "./applicability.js";

// ==== 1. OVER THE THRESHOLD ====

describe("evaluateEinvoicingApplicability: over EUR 8,000,000", () => {
  it("applies the 2027-10-06 dates regardless of entity kind", () => {
    const r = evaluateEinvoicingApplicability(
      { priorYearVatTurnoverEur: 8_000_000.01, entityKind: null },
      "2026-12-26",
    );
    expect(r.status).toBe("DETERMINED");
    expect(r.group).toBe("OVER_THRESHOLD");
    expect(r.issueReceiveFrom).toBe("2027-10-06");
    expect(r.statusReportingFrom).toBe("2027-10-06");
    expect(r.pdfCompanionUntil).toBe("2028-10-05");
    expect(r.ruleId).toBe("EINV-SCOPE-OVER-8M");
  });
});

// ==== 2. AT OR BELOW THE THRESHOLD ====

describe("evaluateEinvoicingApplicability: at or below EUR 8,000,000", () => {
  it("treats exactly EUR 8,000,000 as the rest group", () => {
    const r = evaluateEinvoicingApplicability(
      { priorYearVatTurnoverEur: 8_000_000, entityKind: "LEGAL_ENTITY" },
      "2026-12-26",
    );
    expect(r.group).toBe("AT_OR_BELOW_THRESHOLD");
    expect(r.issueReceiveFrom).toBe("2028-10-06");
    expect(r.statusReportingFrom).toBe("2028-10-06");
    expect(r.pdfCompanionUntil).toBeNull();
    expect(r.ruleId).toBe("EINV-SCOPE-REST-LEGAL-ENTITY");
  });

  it("gives legal entities status reporting in 2028", () => {
    const r = evaluateEinvoicingApplicability(
      { priorYearVatTurnoverEur: 1_000, entityKind: "LEGAL_ENTITY" },
      "2026-12-26",
    );
    expect(r.statusReportingFrom).toBe("2028-10-06");
  });

  it("gives individuals status reporting in 2029", () => {
    const r = evaluateEinvoicingApplicability(
      { priorYearVatTurnoverEur: 1_000, entityKind: "INDIVIDUAL" },
      "2026-12-26",
    );
    expect(r.issueReceiveFrom).toBe("2028-10-06");
    expect(r.statusReportingFrom).toBe("2029-10-06");
    expect(r.ruleId).toBe("EINV-SCOPE-REST-INDIVIDUAL");
  });

  it("gives income-attribution entities status reporting in 2029", () => {
    const r = evaluateEinvoicingApplicability(
      { priorYearVatTurnoverEur: 0, entityKind: "INCOME_ATTRIBUTION" },
      "2026-12-26",
    );
    expect(r.statusReportingFrom).toBe("2029-10-06");
    expect(r.ruleId).toBe("EINV-SCOPE-REST-INCOME-ATTRIBUTION");
  });
});

// ==== 3. INCOMPLETE INPUTS ====

describe("evaluateEinvoicingApplicability: incomplete inputs", () => {
  it("returns INCOMPLETE with no dates when turnover is unknown", () => {
    const r = evaluateEinvoicingApplicability(
      { priorYearVatTurnoverEur: null, entityKind: "LEGAL_ENTITY" },
      "2026-12-26",
    );
    expect(r.status).toBe("INCOMPLETE");
    expect(r.group).toBeNull();
    expect(r.issueReceiveFrom).toBeNull();
    expect(r.statusReportingFrom).toBeNull();
    expect(r.ruleId).toBeNull();
  });

  it("returns INCOMPLETE for a rest-group tenant without entity kind", () => {
    const r = evaluateEinvoicingApplicability(
      { priorYearVatTurnoverEur: 100, entityKind: null },
      "2026-12-26",
    );
    expect(r.status).toBe("INCOMPLETE");
    expect(r.issueReceiveFrom).toBeNull();
  });

  it("rejects negative, non-finite turnover and malformed reference dates", () => {
    expect(() =>
      evaluateEinvoicingApplicability(
        { priorYearVatTurnoverEur: -1, entityKind: "LEGAL_ENTITY" },
        "2026-12-26",
      ),
    ).toThrow(RangeError);
    expect(() =>
      evaluateEinvoicingApplicability(
        { priorYearVatTurnoverEur: Number.NaN, entityKind: "LEGAL_ENTITY" },
        "2026-12-26",
      ),
    ).toThrow(RangeError);
    expect(() =>
      evaluateEinvoicingApplicability(
        { priorYearVatTurnoverEur: 1, entityKind: "LEGAL_ENTITY" },
        "26/12/2026",
      ),
    ).toThrow(RangeError);
  });
});

// ==== 4. OBLIGATIONS ON A DATE ====

describe("obligationsOn", () => {
  const over = evaluateEinvoicingApplicability(
    { priorYearVatTurnoverEur: 9_000_000, entityKind: null },
    "2026-12-26",
  );
  const restLegal = evaluateEinvoicingApplicability(
    { priorYearVatTurnoverEur: 1, entityKind: "LEGAL_ENTITY" },
    "2026-12-26",
  );

  it("has no obligation before the first date", () => {
    expect(obligationsOn(over, "2027-10-05")).toEqual({
      issueReceive: false,
      statusReporting: false,
      pdfCompanion: false,
    });
  });

  it("starts issuance, reporting and the companion PDF on 2027-10-06 for the over group", () => {
    expect(obligationsOn(over, "2027-10-06")).toEqual({
      issueReceive: true,
      statusReporting: true,
      pdfCompanion: true,
    });
  });

  it("ends the companion PDF after 2028-10-05", () => {
    expect(obligationsOn(over, "2028-10-05").pdfCompanion).toBe(true);
    expect(obligationsOn(over, "2028-10-06").pdfCompanion).toBe(false);
  });

  it("keeps the rest group without obligations until 2028-10-06", () => {
    expect(obligationsOn(restLegal, "2028-10-05")).toEqual({
      issueReceive: false,
      statusReporting: false,
      pdfCompanion: false,
    });
    expect(obligationsOn(restLegal, "2028-10-06").issueReceive).toBe(true);
  });

  it("returns no obligations for an INCOMPLETE result", () => {
    const incomplete = evaluateEinvoicingApplicability(
      { priorYearVatTurnoverEur: null, entityKind: null },
      "2026-12-26",
    );
    expect(obligationsOn(incomplete, "2030-01-01")).toEqual({
      issueReceive: false,
      statusReporting: false,
      pdfCompanion: false,
    });
  });
});
