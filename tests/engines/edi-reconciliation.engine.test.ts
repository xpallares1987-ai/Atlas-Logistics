import { describe, it, expect } from "vitest";
import {
  reconcileCarrierInvoice,
  validateMilestoneSequence,
  normalizeEdiChargeCode,
  type ReconcileInvoiceInput,
  type MilestoneEventInput,
} from "../../src/scm/engines/edi-reconciliation.engine.js";

describe("B2B EDI 310/315/214 Reconciliation Pure Engine (T-86 / ADR 0058)", () => {
  describe("normalizeEdiChargeCode", () => {
    it("should map ANSI X12 310/210 charge codes to canonical categories", () => {
      expect(normalizeEdiChargeCode("400")).toBe("OCEAN_BASIC_FREIGHT");
      expect(normalizeEdiChargeCode("BAS")).toBe("OCEAN_BASIC_FREIGHT");
      expect(normalizeEdiChargeCode("405")).toBe("BUNKER_ADJUSTMENT_FACTOR");
      expect(normalizeEdiChargeCode("BAF")).toBe("BUNKER_ADJUSTMENT_FACTOR");
      expect(normalizeEdiChargeCode("370")).toBe("TERMINAL_HANDLING_ORIGIN");
      expect(normalizeEdiChargeCode("THC")).toBe("TERMINAL_HANDLING_ORIGIN");
      expect(normalizeEdiChargeCode("SEC")).toBe("SECURITY_CHARGE");
      expect(normalizeEdiChargeCode("DEM")).toBe("DEMURRAGE_DETENTION");
      expect(normalizeEdiChargeCode("UNKNOWN_CODE")).toBe(
        "MISCELLANEOUS_ACCESSORIAL",
      );
    });
  });

  describe("reconcileCarrierInvoice (Dual-Threshold Tolerance)", () => {
    it("should auto-approve when invoice line variances are within <= 1.0% or <= $25.00 USD", () => {
      const input: ReconcileInvoiceInput = {
        invoiceNumber: "INV-MAEU-2026-9901",
        carrierScac: "MAEU",
        bookingReference: "BKG-2026-VLC-01",
        currency: "USD",
        lines: [
          {
            lineNumber: 1,
            chargeCode: "400",
            description: "Ocean Base Freight 40HC",
            containerNumber: "MSKU8291045",
            billedAmount: 2820.0, // Expected 2800 -> Diff is $20.00 (<= $25.00 limit)
            expectedAmount: 2800.0,
          },
          {
            lineNumber: 2,
            chargeCode: "370",
            description: "Terminal Handling Charge",
            containerNumber: "MSKU8291045",
            billedAmount: 201.5, // Expected 200 -> Diff is $1.50 (0.75% <= 1.0%)
            expectedAmount: 200.0,
          },
        ],
      };

      const result = reconcileCarrierInvoice(input);

      expect(result.overallStatus).toBe("AUTO_APPROVED");
      expect(result.discrepanciesCount).toBe(0);
      expect(result.totalBilledAmount).toBe(3021.5);
      expect(result.totalExpectedAmount).toBe(3000.0);
      expect(result.netVarianceAmount).toBe(21.5);
    });

    it("should flag discrepancy when variance exceeds both 1.0% and $25.00 USD", () => {
      const input: ReconcileInvoiceInput = {
        invoiceNumber: "INV-MSCG-2026-4402",
        carrierScac: "MSCU",
        bookingReference: "BKG-2026-VLC-02",
        currency: "USD",
        lines: [
          {
            lineNumber: 1,
            chargeCode: "400",
            description: "Ocean Base Freight",
            containerNumber: "MEDU1122334",
            billedAmount: 3100.0, // Expected 2800 -> Diff is $300.00 (10.7% > 1% AND $300 > $25)
            expectedAmount: 2800.0,
          },
        ],
      };

      const result = reconcileCarrierInvoice(input);

      expect(result.overallStatus).toBe("DISCREPANCY_FLAGGED");
      expect(result.discrepanciesCount).toBe(1);
      expect(result.discrepancies[0].discrepancyType).toBe(
        "BASE_RATE_OVERCHARGE",
      );
      expect(result.discrepancies[0].varianceAmount).toBe(300.0);
      expect(result.discrepancies[0].variancePercentage).toBe(10.71);
    });

    it("should flag non-contracted accessorial charges as unexpected", () => {
      const input: ReconcileInvoiceInput = {
        invoiceNumber: "INV-CMA-2026-1188",
        carrierScac: "CMDU",
        bookingReference: "BKG-2026-VLC-03",
        currency: "USD",
        lines: [
          {
            lineNumber: 1,
            chargeCode: "400",
            description: "Base Freight",
            billedAmount: 2500.0,
            expectedAmount: 2500.0,
          },
          {
            lineNumber: 2,
            chargeCode: "CHAS",
            description: "Chassis Split Surcharge",
            billedAmount: 150.0,
            expectedAmount: 0.0, // Non-contracted fee
          },
        ],
      };

      const result = reconcileCarrierInvoice(input);

      expect(result.overallStatus).toBe("DISCREPANCY_FLAGGED");
      expect(result.discrepanciesCount).toBe(1);
      expect(result.discrepancies[0].discrepancyType).toBe(
        "NON_CONTRACTED_ACCESSORIAL",
      );
      expect(result.discrepancies[0].varianceAmount).toBe(150.0);
    });
  });

  describe("validateMilestoneSequence", () => {
    it("should validate a correct chronological progression of container events", () => {
      const events: MilestoneEventInput[] = [
        {
          statusCode: "I",
          milestoneName: "GATE_IN",
          eventTimestamp: "2026-11-20T08:00:00Z",
        },
        {
          statusCode: "AL",
          milestoneName: "LOADED",
          eventTimestamp: "2026-11-20T14:30:00Z",
        },
        {
          statusCode: "VD",
          milestoneName: "DEPARTED",
          eventTimestamp: "2026-11-21T02:00:00Z",
        },
        {
          statusCode: "VA",
          milestoneName: "ARRIVED",
          eventTimestamp: "2026-11-28T18:00:00Z",
        },
        {
          statusCode: "UV",
          milestoneName: "DISCHARGED",
          eventTimestamp: "2026-11-29T06:00:00Z",
        },
        {
          statusCode: "OA",
          milestoneName: "OUT_GATE",
          eventTimestamp: "2026-11-29T11:00:00Z",
        },
      ];

      const validation = validateMilestoneSequence(events);
      expect(validation.isValid).toBe(true);
      expect(validation.anomaliesCount).toBe(0);
    });

    it("should detect timestamp regressions where arrival precedes departure", () => {
      const events: MilestoneEventInput[] = [
        {
          statusCode: "VD",
          milestoneName: "DEPARTED",
          eventTimestamp: "2026-11-25T12:00:00Z",
        },
        {
          statusCode: "VA",
          milestoneName: "ARRIVED",
          eventTimestamp: "2026-11-24T10:00:00Z", // Timestamp regression
        },
      ];

      const validation = validateMilestoneSequence(events);
      expect(validation.isValid).toBe(false);
      expect(validation.anomaliesCount).toBe(1);
      expect(validation.anomalies[0].reason).toBe("TIMESTAMP_REGRESSION");
    });
  });
});
