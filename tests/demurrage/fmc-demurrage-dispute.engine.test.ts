/**
 * @file fmc-demurrage-dispute.engine.test.ts
 * @description Unit tests for sovereign FMC Demurrage & Detention Dispute Arbitrator pure calculation engine.
 * Validates 13 statutory data elements (46 CFR § 541.6), 30-day issuance timeliness (§ 541.5),
 * clock-stopping under the Incentive Principle, and FMC Part 502 complaint dossier synthesis.
 * @module @atlas/tests/demurrage/fmc-demurrage-dispute.engine.test
 * @see {@link docs/adr/0051-fmc-ocean-demurrage-and-detention-dispute-arbitrator.md}
 */

import { describe, it, expect } from "vitest";
import {
  FmcDemurrageDisputeEngine,
  type FmcInvoiceInput,
  type TerminalClockStopEvent,
} from "../../src/scm/engines/fmc-demurrage-dispute.engine.js";

describe("FmcDemurrageDisputeEngine - Statutory Invoice Audit (46 CFR § 541)", () => {
  const sampleCompliantInvoice: FmcInvoiceInput = {
    invoiceNumber: "INV-MED-2026-9901",
    invoiceDate: "2026-11-20",
    carrierName: "Mediterranean Shipping Company",
    carrierScac: "MSCU",
    billOfLadingNumber: "MSCU123456789",
    containerNumber: "MSKU9284712",
    portOfDischarge: "USLAX",
    containerAvailabilityDate: "2026-11-01",
    earliestReturnDate: "2026-11-08",
    freeTimeStartDate: "2026-11-02",
    freeTimeEndDate: "2026-11-06",
    freeTimeDaysAllowed: 5,
    invoiceDueDate: "2026-12-20",
    lastIncurredDate: "2026-11-10",
    tariffTiers: [
      { fromDay: 1, toDay: 5, dailyRate: 150, currency: "USD" },
      { fromDay: 6, dailyRate: 250, currency: "USD" },
    ],
    carrierDisputeContact: "disputes.usa@msc.com / https://msc.com/disputes",
    hasFmcComplianceCertification: true,
    chargeType: "DEMURRAGE",
    totalAmountInvoiced: 750,
    currency: "USD",
  };

  it("should evaluate a fully compliant invoice with 100% score", () => {
    const result = FmcDemurrageDisputeEngine.auditInvoiceCompliance(
      sampleCompliantInvoice,
    );

    expect(result.isFullyCompliant).toBe(true);
    expect(result.isStatutoryVoid).toBe(false);
    expect(result.statutoryReleaseFromPayment).toBe(false);
    expect(result.complianceScorePercent).toBe(100);
    expect(result.missingElements).toHaveLength(0);
    expect(result.isUntimelyIssued).toBe(false);
    expect(result.daysToIssueFromLastIncurred).toBe(10);
  });

  it("should declare invoice statutory void when mandatory elements are omitted (46 CFR § 541.4)", () => {
    const nonCompliantInvoice: FmcInvoiceInput = {
      ...sampleCompliantInvoice,
      billOfLadingNumber: undefined, // Missing element 1
      containerAvailabilityDate: undefined, // Missing element 4
      hasFmcComplianceCertification: false, // Missing element 13
    };

    const result =
      FmcDemurrageDisputeEngine.auditInvoiceCompliance(nonCompliantInvoice);

    expect(result.isFullyCompliant).toBe(false);
    expect(result.isStatutoryVoid).toBe(true);
    expect(result.statutoryReleaseFromPayment).toBe(true);
    expect(result.missingElements).toContain("BILL_OF_LADING_NUMBER");
    expect(result.missingElements).toContain("CONTAINER_AVAILABILITY_DATE");
    expect(result.missingElements).toContain("FMC_COMPLIANCE_CERTIFICATION");
    expect(result.complianceScorePercent).toBeLessThan(80);
    expect(result.legalGroundsSummary[0]).toContain("46 CFR § 541.4");
  });

  it("should invalidate invoices issued more than 30 calendar days after charges last incurred (46 CFR § 541.5)", () => {
    const untimelyInvoice: FmcInvoiceInput = {
      ...sampleCompliantInvoice,
      lastIncurredDate: "2026-09-01",
      invoiceDate: "2026-10-15", // 44 calendar days later
    };

    const result =
      FmcDemurrageDisputeEngine.auditInvoiceCompliance(untimelyInvoice);

    expect(result.isUntimelyIssued).toBe(true);
    expect(result.isStatutoryVoid).toBe(true);
    expect(result.statutoryReleaseFromPayment).toBe(true);
    expect(result.daysToIssueFromLastIncurred).toBe(44);
    expect(
      result.legalGroundsSummary.some((s) => s.includes("46 CFR § 541.5")),
    ).toBe(true);
  });
});

describe("FmcDemurrageDisputeEngine - Incentive Principle & Clock-Stopping Evaluation", () => {
  const invoice: FmcInvoiceInput = {
    invoiceNumber: "INV-CMA-2026-8812",
    invoiceDate: "2026-11-15",
    carrierName: "CMA CGM",
    carrierScac: "CMDU",
    billOfLadingNumber: "CMDU8821938",
    containerNumber: "CMAU7718291",
    chargeType: "DEMURRAGE",
    totalAmountInvoiced: 1500, // 10 days billed at $150
    currency: "USD",
  };

  const tariffTiers = [
    { fromDay: 1, toDay: 4, dailyRate: 150, currency: "USD" },
    { fromDay: 5, dailyRate: 250, currency: "USD" },
  ];

  it("should freeze demurrage clocks during verified terminal gate closures and customs holds", () => {
    const stopEvents: TerminalClockStopEvent[] = [
      {
        id: "ev-01",
        reasonCode: "TERMINAL_GATE_CLOSED",
        description:
          "Pier 400 unscheduled gate closure due to severe wind storm",
        startDate: "2026-11-03",
        endDate: "2026-11-04", // 2 days
      },
      {
        id: "ev-02",
        reasonCode: "GOVERNMENT_HOLD",
        description:
          "U.S. Customs and Border Protection VACIS non-intrusive inspection hold",
        startDate: "2026-11-07",
        endDate: "2026-11-08", // 2 days
      },
    ];

    const result = FmcDemurrageDisputeEngine.evaluateClockStoppage({
      invoice,
      billedStartDate: "2026-11-01",
      billedEndDate: "2026-11-10", // 10 days total
      stopEvents,
      tariffTiers,
    });

    expect(result.totalBilledDays).toBe(10);
    expect(result.unlawfulClockStoppedDays).toBe(4);
    expect(result.lawfulDemurrageDays).toBe(6);
    expect(result.participatingEvents).toHaveLength(2);

    // Lawful amount: 4 days at $150 ($600) + 2 days at $250 ($500) = $1,100
    expect(result.recalculatedLawfulAmount).toBe(1100);
    // Disputed refund: $1500 - $1100 = $400
    expect(result.disputedRefundAmount).toBe(400);

    // Check specific days in audit trail
    const nov03 = result.dailyAuditTrail.find((d) => d.date === "2026-11-03");
    expect(nov03?.isClockStopped).toBe(true);
    expect(nov03?.clockStopReason).toBe("TERMINAL_GATE_CLOSED");

    const nov01 = result.dailyAuditTrail.find((d) => d.date === "2026-11-01");
    expect(nov01?.isClockStopped).toBe(false);
  });
});

describe("FmcDemurrageDisputeEngine - FMC Part 502 Dossier Generation", () => {
  it("should generate a complete formal Charge Complaint with XML envelope and demand letter", () => {
    const invoice: FmcInvoiceInput = {
      invoiceNumber: "INV-MSC-2026-0044",
      invoiceDate: "2026-11-25",
      carrierName: "MSC Mediterranean Shipping Company",
      carrierScac: "MSCU",
      billOfLadingNumber: "MSCU991827364",
      containerNumber: "MSKU9284712",
      portOfDischarge: "USNYC",
      containerAvailabilityDate: "2026-11-02",
      freeTimeEndDate: "2026-11-07",
      hasFmcComplianceCertification: false, // Invalid
      chargeType: "DEMURRAGE",
      totalAmountInvoiced: 1200,
      currency: "USD",
    };

    const auditResult =
      FmcDemurrageDisputeEngine.auditInvoiceCompliance(invoice);

    const dossier = FmcDemurrageDisputeEngine.generateFmcChargeComplaint({
      complainantName: "Atlas Forwarding Corp",
      invoice,
      auditResult,
    });

    expect(dossier.dossierId).toContain("FMC-MSCU-");
    expect(dossier.regulatoryJurisdiction).toBe("US_FMC_OSRA_2022_46_CFR_541");
    expect(dossier.statutoryVoidStatus).toBe(true);
    expect(dossier.totalDisputedAmount).toBe(1200);
    expect(
      dossier.primaryViolations.some((v) => v.includes("46 CFR § 541.6")),
    ).toBe(true);
    expect(dossier.formalDemandLetterText).toContain(
      "FEDERAL MARITIME COMMISSION DISPUTE NOTICE",
    );
    expect(dossier.formalDemandLetterText).toContain("Atlas Forwarding Corp");
    expect(dossier.xmlComplaintEnvelope).toContain("<FmcChargeComplaint");
    expect(dossier.xmlComplaintEnvelope).toContain(
      'number="INV-MSC-2026-0044"',
    );
  });
});
