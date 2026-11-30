/**
 * @file demurrage-ocr-auditor.engine.test.ts
 * @description Unit tests for ocean carrier Demurrage & Detention Invoice OCR & Discrepancy Auditor engine.
 * @module @atlas/tests/demurrage/demurrage-ocr-auditor.engine.test
 * @see {@link docs/adr/0053-carrier-demurrage-and-detention-invoice-ocr-and-discrepancy-auditor.md}
 */

import { describe, it, expect } from "vitest";
import {
  parseDemurrageInvoiceText,
  auditDemurrageDiscrepancies,
  generateCarrierDisputePackage,
  type ParsedDndInvoice,
  type TerminalContainerTelemetry,
} from "../../src/scm/engines/demurrage-ocr-auditor.engine.js";

describe("Demurrage & Detention Invoice OCR & Discrepancy Auditor Engine", () => {
  describe("Invoice OCR Parsing & Normalization", () => {
    it("should accurately extract carrier, invoice metadata, container numbers, and billing intervals from raw OCR text", () => {
      const rawSample = `
MEDITERRANEAN SHIPPING COMPANY (USA) INC.
INVOICE NUMBER: MSC-DND-2026-89104
INVOICE DATE: 2026-11-18
DUE DATE: 2026-12-18
B/L NUMBER: MSCU991827361
PORT OF DISCHARGE: USLAX (LOS ANGELES)

CONTAINER CHARGES ITEMIZATION:
Container: MSCU7819201 (40HC)
Type: DEMURRAGE
Billed Period: 2026-11-04 to 2026-11-12 (9 Days)
Tariff Applied:
Days 1-5: $150.00 / day
Days 6+: $250.00 / day
Total Amount: $1,750.00 USD

Container: MSCU8821934 (40HC)
Type: DEMURRAGE
Billed Period: 2026-11-06 to 2026-11-13 (8 Days)
Total Amount: $1,500.00 USD
`;

      const parsed = parseDemurrageInvoiceText(rawSample);

      expect(parsed.carrierName).toBe("Mediterranean Shipping Company (MSC)");
      expect(parsed.carrierScac).toBe("MSCU");
      expect(parsed.invoiceNumber).toBe("MSC-DND-2026-89104");
      expect(parsed.invoiceDate).toBe("2026-11-18");
      expect(parsed.billOfLadingNumber).toBe("MSCU991827361");
      expect(parsed.currency).toBe("USD");
      expect(parsed.containers.length).toBe(2);
      expect(parsed.containers[0].containerNumber).toBe("MSCU7819201");
      expect(parsed.containers[1].containerNumber).toBe("MSCU8821934");
      expect(parsed.totalInvoiceAmount).toBeGreaterThan(0);
    });

    it("should handle single container invoices with fallback defaults cleanly", () => {
      const minimalText =
        "MAERSK LINE\nInvoice: MAEU-992100\nDate: 2026-11-20\nContainer: MSKU9284712";
      const parsed = parseDemurrageInvoiceText(minimalText);

      expect(parsed.carrierScac).toBe("MAEU");
      expect(parsed.invoiceNumber).toBe("MAEU-992100");
      expect(parsed.containers).toHaveLength(1);
      expect(parsed.containers[0].containerNumber).toBe("MSKU9284712");
    });
  });

  describe("Discrepancy Auditing against Terminal Telemetry", () => {
    const baseInvoice: ParsedDndInvoice = {
      carrierName: "A.P. Moller - Maersk",
      carrierScac: "MAEU",
      invoiceNumber: "MSK-DND-2026-0012",
      invoiceDate: "2026-11-22",
      billOfLadingNumber: "MAEU992817261",
      currency: "USD",
      containers: [
        {
          containerNumber: "MSKU9284712",
          containerType: "40HC",
          chargeType: "DEMURRAGE",
          freeTimeStartDate: "2026-11-01",
          freeTimeEndDate: "2026-11-05",
          freeTimeDaysAllowed: 5,
          billedStartDate: "2026-11-06",
          billedEndDate: "2026-11-15", // 10 days billed
          totalBilledDays: 10,
          rateTiers: [
            { fromDay: 1, toDay: 5, dailyRate: 150, currency: "USD" },
            { fromDay: 6, dailyRate: 250, currency: "USD" },
          ],
          totalBilledAmount: 2000, // 5*150 + 5*250 = 2000
          currency: "USD",
        },
      ],
      totalInvoiceAmount: 2000,
    };

    it("should detect Free Time Truncation when billed before physical availability date", () => {
      const telemetry: Record<string, TerminalContainerTelemetry> = {
        MSKU9284712: {
          containerNumber: "MSKU9284712",
          vesselDischargeDate: "2026-11-05",
          physicalAvailabilityDate: "2026-11-09", // Container not physically accessible until Nov 9!
          gateOutDate: "2026-11-16",
        },
      };

      const audit = auditDemurrageDiscrepancies(baseInvoice, telemetry);

      expect(audit.overallVerdict).toBe("DISPUTE_RECOMMENDED");
      expect(audit.totalDisputedAmount).toBeGreaterThan(0);
      expect(
        audit.allDiscrepancies.some(
          (d) => d.discrepancyCode === "FREE_TIME_TRUNCATION_PRE_AVAILABILITY",
        ),
      ).toBe(true);
      const truncDisc = audit.allDiscrepancies.find(
        (d) => d.discrepancyCode === "FREE_TIME_TRUNCATION_PRE_AVAILABILITY",
      );
      expect(truncDisc?.dateInterval.from).toBe("2026-11-06");
      expect(truncDisc?.dateInterval.to).toBe("2026-11-08");
      expect(truncDisc?.disputedDays).toBe(3); // Nov 6, 7, 8
    });

    it("should detect Clock-Stopping Overlap during terminal gate closures or customs holds", () => {
      const telemetry: Record<string, TerminalContainerTelemetry> = {
        MSKU9284712: {
          containerNumber: "MSKU9284712",
          physicalAvailabilityDate: "2026-11-06",
          terminalOutages: [
            {
              startDate: "2026-11-10",
              endDate: "2026-11-11",
              reason:
                "Terminal Gate Systems Outage (No Appointments Available)",
            },
          ],
          customsHolds: [
            {
              startDate: "2026-11-13",
              endDate: "2026-11-13",
              reason: "CBP VACIS Intensive Exam Hold",
            },
          ],
        },
      };

      const audit = auditDemurrageDiscrepancies(baseInvoice, telemetry);

      expect(audit.overallVerdict).toBe("DISPUTE_RECOMMENDED");
      const clockStops = audit.allDiscrepancies.filter(
        (d) => d.discrepancyCode === "CLOCK_STOPPING_OVERLAP",
      );
      expect(clockStops.length).toBe(2);
      expect(clockStops[0].disputedDays).toBe(2); // Nov 10-11
      expect(clockStops[1].disputedDays).toBe(1); // Nov 13
    });

    it("should detect Post-Gate-In Overbilling when carrier continues detention after empty return", () => {
      const detentionInvoice: ParsedDndInvoice = {
        carrierName: "Hapag-Lloyd AG",
        carrierScac: "HLCU",
        invoiceNumber: "HL-DET-2026-4401",
        invoiceDate: "2026-11-20",
        currency: "USD",
        containers: [
          {
            containerNumber: "HLCU1234567",
            containerType: "40HC",
            chargeType: "DETENTION",
            freeTimeDaysAllowed: 4,
            billedStartDate: "2026-11-10",
            billedEndDate: "2026-11-18",
            totalBilledDays: 9,
            rateTiers: [
              { fromDay: 1, toDay: 5, dailyRate: 180, currency: "USD" },
              { fromDay: 6, dailyRate: 280, currency: "USD" },
            ],
            totalBilledAmount: 2020,
            currency: "USD",
          },
        ],
        totalInvoiceAmount: 2020,
      };

      const telemetry: Record<string, TerminalContainerTelemetry> = {
        HLCU1234567: {
          containerNumber: "HLCU1234567",
          physicalAvailabilityDate: "2026-11-05",
          gateOutDate: "2026-11-06",
          emptyGateInDate: "2026-11-15", // Empty container returned on Nov 15!
        },
      };

      const audit = auditDemurrageDiscrepancies(detentionInvoice, telemetry);

      expect(audit.overallVerdict).toBe("DISPUTE_RECOMMENDED");
      const postGateIn = audit.allDiscrepancies.find(
        (d) => d.discrepancyCode === "POST_GATE_IN_OVERBILLING",
      );
      expect(postGateIn).toBeDefined();
      expect(postGateIn?.dateInterval.from).toBe("2026-11-16");
      expect(postGateIn?.dateInterval.to).toBe("2026-11-18");
      expect(postGateIn?.disputedDays).toBe(3); // Nov 16, 17, 18
    });

    it("should declare invoice STATUTORY VOID under 46 CFR § 541.5 if issued past the 30-day deadline", () => {
      const untimelyInvoice: ParsedDndInvoice = {
        ...baseInvoice,
        invoiceDate: "2026-12-25", // Charges ended on 2026-11-15; Dec 25 is 40 days later!
      };

      const audit = auditDemurrageDiscrepancies(untimelyInvoice, {});

      expect(audit.overallVerdict).toBe("STATUTORY_VOID_REJECT_ENTIRELY");
      expect(audit.totalDisputedAmount).toBe(2000);
      expect(audit.totalLegitimateAmount).toBe(0);
      expect(audit.statutoryVoidReason).toContain("46 CFR § 541.5");
      expect(audit.summaryRemarks).toContain("ZERO obligation to pay");
    });
  });

  describe("Dispute Package & Letter Generation", () => {
    it("should generate a complete dispute package with Markdown letter and FMC legal citations", () => {
      const invoice: ParsedDndInvoice = {
        carrierName: "CMA CGM Group",
        carrierScac: "CMDU",
        invoiceNumber: "CMA-DND-2026-901",
        invoiceDate: "2026-11-18",
        currency: "USD",
        containers: [
          {
            containerNumber: "CMAU8819201",
            containerType: "40HC",
            chargeType: "DEMURRAGE",
            freeTimeDaysAllowed: 5,
            billedStartDate: "2026-11-06",
            billedEndDate: "2026-11-12",
            totalBilledDays: 7,
            rateTiers: [{ fromDay: 1, dailyRate: 200, currency: "USD" }],
            totalBilledAmount: 1400,
            currency: "USD",
          },
        ],
        totalInvoiceAmount: 1400,
      };

      const telemetry: Record<string, TerminalContainerTelemetry> = {
        CMAU8819201: {
          containerNumber: "CMAU8819201",
          physicalAvailabilityDate: "2026-11-08", // 2 days before availability billed
        },
      };

      const audit = auditDemurrageDiscrepancies(invoice, telemetry);
      const disputePkg = generateCarrierDisputePackage(audit, {
        companyName: "Atlas Logistics Iberia S.L.",
        officerName: "Marcus Vance",
        officerTitle: "Director of Maritime Operations",
        email: "marcus.vance@atlaslogistics.com",
      });

      expect(disputePkg.disputedTotalAmount).toBe(400); // 2 days * $200 = $400
      expect(disputePkg.fmcStatutoryCitations.length).toBeGreaterThanOrEqual(4);
      expect(disputePkg.disputeLetterMarkdown).toContain(
        "# FORMAL DEMURRAGE & DETENTION INVOICE DISPUTE NOTICE",
      );
      expect(disputePkg.disputeLetterMarkdown).toContain("CMA CGM Group");
      expect(disputePkg.disputeLetterMarkdown).toContain("CMAU8819201");
      expect(disputePkg.disputeLetterMarkdown).toContain(
        "46 U.S.C. § 41102(c)",
      );
    });
  });
});
