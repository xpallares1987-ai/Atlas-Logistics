/**
 * @file exemptions.test.ts
 * @description Unit tests for RD 238/2026 arts. 3-4 exemptions and per-invoice B2B e-invoicing scope evaluation (recipient establishment, PE in Spain, threshold, and date boundaries).
 * @module @atlas/modules/einvoicing/exemptions.test
 * @see docs/superpowers/specs/2026-12-26-b2b-einvoicing-phase-1-scope-design.md
 */
import { describe, expect, it } from "vitest";
import {
  EINVOICING_EXEMPTIONS,
  evaluateInvoiceEinvoicingScope,
  RULESET_VERSION,
} from "./exemptions.js";

const OVER_8M = { priorYearVatTurnoverEur: 8_000_000.01, entityKind: null };
const EXACT_8M_LEGAL = {
  priorYearVatTurnoverEur: 8_000_000,
  entityKind: "LEGAL_ENTITY" as const,
};
const REST_INDIVIDUAL = {
  priorYearVatTurnoverEur: 500_000,
  entityKind: "INDIVIDUAL" as const,
};
const INCOMPLETE = { priorYearVatTurnoverEur: null, entityKind: null };
const ES_B2B = { isBusiness: true, establishmentCountry: "ES" };

describe("evaluateInvoiceEinvoicingScope", () => {
  it("requires e-invoicing and companion PDF for >8M on 2027-10-06 through 2028-10-05", () => {
    const start = evaluateInvoiceEinvoicingScope(
      OVER_8M,
      ES_B2B,
      undefined,
      "2027-10-06",
    );
    expect(start.rulesetVersion).toBe(RULESET_VERSION);
    expect(start.status).toBe("REQUIRED");
    expect(start.pdfCompanionRequired).toBe(true);
    expect(start.statusReportingRequired).toBe(true);
    expect(start.ruleId).toBe("EINV-SCOPE-OVER-8M");

    const lastPdf = evaluateInvoiceEinvoicingScope(
      OVER_8M,
      ES_B2B,
      undefined,
      "2028-10-05",
    );
    expect(lastPdf.pdfCompanionRequired).toBe(true);

    const afterPdf = evaluateInvoiceEinvoicingScope(
      OVER_8M,
      ES_B2B,
      undefined,
      "2028-10-06",
    );
    expect(afterPdf.status).toBe("REQUIRED");
    expect(afterPdf.pdfCompanionRequired).toBe(false);
  });

  it("returns NOT_YET_DUE before the effective date for exact EUR 8,000,000", () => {
    const before = evaluateInvoiceEinvoicingScope(
      EXACT_8M_LEGAL,
      ES_B2B,
      undefined,
      "2028-10-05",
    );
    expect(before.status).toBe("NOT_YET_DUE");
    expect(before.issueReceiveFrom).toBe("2028-10-06");
    expect(before.pdfCompanionRequired).toBe(false);
    expect(before.statusReportingRequired).toBe(false);

    const onDay = evaluateInvoiceEinvoicingScope(
      EXACT_8M_LEGAL,
      ES_B2B,
      undefined,
      "2028-10-06",
    );
    expect(onDay.status).toBe("REQUIRED");
    expect(onDay.statusReportingRequired).toBe(true);
  });

  it("splits issuance (2028) and status reporting (2029) for individuals <=8M", () => {
    const in2028 = evaluateInvoiceEinvoicingScope(
      REST_INDIVIDUAL,
      ES_B2B,
      undefined,
      "2028-10-06",
    );
    expect(in2028.status).toBe("REQUIRED");
    expect(in2028.statusReportingRequired).toBe(false);

    const in2029 = evaluateInvoiceEinvoicingScope(
      REST_INDIVIDUAL,
      ES_B2B,
      undefined,
      "2029-10-06",
    );
    expect(in2029.status).toBe("REQUIRED");
    expect(in2029.statusReportingRequired).toBe(true);
  });

  it("exempts non-ES recipients without permanent establishment in Spain, but includes those with PE in Spain", () => {
    const abroad = evaluateInvoiceEinvoicingScope(
      OVER_8M,
      { isBusiness: true, establishmentCountry: "fr" },
      undefined,
      "2028-01-10",
    );
    expect(abroad.status).toBe("EXEMPT");
    expect(abroad.exemptionCode).toBe("RECIPIENT_NOT_ESTABLISHED_ES");
    expect(abroad.articleRef).toBe(
      EINVOICING_EXEMPTIONS.RECIPIENT_NOT_ESTABLISHED_ES.articleRef,
    );

    const withPe = evaluateInvoiceEinvoicingScope(
      OVER_8M,
      {
        isBusiness: true,
        establishmentCountry: "FR",
        hasPermanentEstablishmentInSpain: true,
      },
      undefined,
      "2028-01-10",
    );
    expect(withPe.status).toBe("REQUIRED");
    expect(withPe.exemptionCode).toBeNull();
  });

  it("exempts B2C, simplified invoices, and explicit art. 4 exemptions with traceable articleRef", () => {
    const b2c = evaluateInvoiceEinvoicingScope(
      OVER_8M,
      { isBusiness: false, establishmentCountry: "ES" },
      undefined,
      "2028-01-10",
    );
    expect(b2c.exemptionCode).toBe("NON_B2B_OPERATION");
    expect(b2c.articleRef).toBe("RD 238/2026 art. 3.1");

    const simplified = evaluateInvoiceEinvoicingScope(
      OVER_8M,
      ES_B2B,
      { isSimplifiedInvoice: true },
      "2028-01-10",
    );
    expect(simplified.exemptionCode).toBe("SIMPLIFIED_INVOICE");
    expect(simplified.articleRef).toBe("RD 238/2026 art. 3.2");

    const art4 = evaluateInvoiceEinvoicingScope(
      OVER_8M,
      ES_B2B,
      { explicitExemptionCode: "VOLUNTARY_EXEMPT_ART_4" },
      "2028-01-10",
    );
    expect(art4.exemptionCode).toBe("VOLUNTARY_EXEMPT_ART_4");
    expect(art4.articleRef).toBe("RD 238/2026 art. 4");
    expect(art4.ruleId).toBe("EINV-EXEMPT-VOLUNTARY_EXEMPT_ART_4");
  });

  it("returns INCOMPLETE when issuer profile is missing, never guessing turnover", () => {
    const r = evaluateInvoiceEinvoicingScope(
      INCOMPLETE,
      ES_B2B,
      undefined,
      "2028-01-10",
    );
    expect(r.status).toBe("INCOMPLETE");
    expect(r.pdfCompanionRequired).toBe(false);
    expect(r.statusReportingRequired).toBe(false);
  });

  it("rejects malformed country codes with RangeError", () => {
    expect(() =>
      evaluateInvoiceEinvoicingScope(
        OVER_8M,
        { isBusiness: true, establishmentCountry: "ESP" },
        undefined,
        "2028-01-10",
      ),
    ).toThrow(RangeError);
  });
});
