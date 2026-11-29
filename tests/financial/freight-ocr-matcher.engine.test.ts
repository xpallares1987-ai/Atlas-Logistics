import { describe, it, expect } from "vitest";
import {
  classifyChargeCode,
  parseFreightInvoiceText,
  reconcileThreeWayMatch,
} from "../../src/scm/engines/freight-ocr-matcher.engine.js";

describe("Freight Invoice OCR & 3-Way Match Domain Engine", () => {
  it("classifies heterogeneous carrier descriptions into canonical 25-code taxonomy", () => {
    expect(classifyChargeCode("Basic Ocean Freight")).toBe("BAS_FREIGHT");
    expect(classifyChargeCode("Bunker Adjustment Factor (BAF)")).toBe(
      "BAF_FUEL",
    );
    expect(classifyChargeCode("Emergency Fuel Surcharge EBS")).toBe("BAF_FUEL");
    expect(classifyChargeCode("Terminal Handling Origin OTHC")).toBe(
      "THC_ORIGIN",
    );
    expect(
      classifyChargeCode("Terminal Handling Charge Destination DTHC"),
    ).toBe("THC_DESTINATION");
    expect(classifyChargeCode("Container Demurrage Fee")).toBe("DEMURRAGE");
    expect(classifyChargeCode("Overtime Container Detention")).toBe(
      "DETENTION",
    );
    expect(classifyChargeCode("ISPS Security Surcharge")).toBe("SECURITY_ISPS");
    expect(classifyChargeCode("Customs Clearance Suplidos DUA")).toBe(
      "CUSTOMS_CLEARANCE",
    );
  });

  it("extracts itemized charges, containers, and carrier metadata from unstructured text", () => {
    const rawInvoiceSample = `
MAERSK LINE A/S
Invoice Number: MSK-INV-2026-98104
Invoice Date: 2026-11-20
Vessel / Voyage: MAERSK MC-KINNEY MOLLER / 2601W
MBL: MSKU981042891
Container: MSKU9284712

Charges:
Ocean Freight 2,400.00 EUR
Bunker Adjustment Factor 380.00 EUR
Terminal Handling Destination 210.00 EUR
ISPS Security 45.00 EUR
`;

    const extracted = parseFreightInvoiceText(rawInvoiceSample);

    expect(extracted.carrierName).toBe("Maersk Line A/S");
    expect(extracted.carrierInvoiceNumber).toBe("MSK-INV-2026-98104");
    expect(extracted.mblReference).toBe("MSKU981042891");
    expect(extracted.lines.length).toBeGreaterThanOrEqual(4);
    expect(extracted.lines[0].chargeCode).toBe("BAS_FREIGHT");
    expect(extracted.lines[0].billedAmountEur).toBe(2400.0);
    expect(extracted.lines[1].chargeCode).toBe("BAF_FUEL");
    expect(extracted.lines[1].billedAmountEur).toBe(380.0);
  });

  it("reconciles exact match with 0 discrepancies and APPROVED_AUTO verdict", () => {
    const extractedLines = [
      {
        lineIndex: 1,
        chargeCode: "BAS_FREIGHT" as const,
        chargeDescription: "Ocean Freight",
        billedAmount: 2000.0,
        billedCurrency: "EUR",
        exchangeRateToEur: 1.0,
        billedAmountEur: 2000.0,
        containerNumber: "MSKU9284712",
      },
      {
        lineIndex: 2,
        chargeCode: "BAF_FUEL" as const,
        chargeDescription: "BAF Fuel Surcharge",
        billedAmount: 300.0,
        billedCurrency: "EUR",
        exchangeRateToEur: 1.0,
        billedAmountEur: 300.0,
        containerNumber: "MSKU9284712",
      },
    ];

    const expectedLines = [
      {
        chargeCode: "BAS_FREIGHT" as const,
        expectedAmountEur: 2000.0,
        containerNumber: "MSKU9284712",
      },
      {
        chargeCode: "BAF_FUEL" as const,
        expectedAmountEur: 300.0,
        containerNumber: "MSKU9284712",
      },
    ];

    const match = reconcileThreeWayMatch(extractedLines, expectedLines, 25.0);

    expect(match.netVarianceEur).toBe(0.0);
    expect(match.toleranceExceeded).toBe(false);
    expect(match.verdict).toBe("APPROVED_AUTO");
    expect(match.discrepancyCount).toBe(0);
    expect(match.reconciledLines[0].matchingStatus).toBe("MATCH_EXACT");
  });

  it("detects unbilled demurrage surcharge discrepancy exceeding tolerance and flags DISPUTED_REJECTED", () => {
    const extractedLines = [
      {
        lineIndex: 1,
        chargeCode: "BAS_FREIGHT" as const,
        chargeDescription: "Ocean Freight",
        billedAmount: 2000.0,
        billedCurrency: "EUR",
        exchangeRateToEur: 1.0,
        billedAmountEur: 2000.0,
      },
      {
        lineIndex: 2,
        chargeCode: "DEMURRAGE" as const,
        chargeDescription: "Port Demurrage 5 Days",
        billedAmount: 750.0,
        billedCurrency: "EUR",
        exchangeRateToEur: 1.0,
        billedAmountEur: 750.0,
      },
    ];

    const expectedLines = [
      { chargeCode: "BAS_FREIGHT" as const, expectedAmountEur: 2000.0 },
    ];

    const match = reconcileThreeWayMatch(extractedLines, expectedLines, 25.0);

    expect(match.netVarianceEur).toBe(750.0);
    expect(match.toleranceExceeded).toBe(true);
    expect(match.verdict).toBe("DISPUTED_REJECTED");
    expect(match.discrepancyCount).toBe(1);
    expect(match.reconciledLines[1].matchingStatus).toBe("UNEXPECTED_CHARGE");
  });
});
