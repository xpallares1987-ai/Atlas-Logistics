/**
 * @file o2c-collections-engine.test.ts
 * @description Pure unit tests for ADR 0085 O2C AR Collections, Aging, Dunning,
 * Receipt Allocation, and Credit-Hold Evaluation engine.
 * @module tests/o2c-collections-engine
 */

import { describe, expect, it } from "vitest";
import {
  allocateReceiptToInvoice,
  classifyAgingBucket,
  computeArAgingReport,
  computeOverdueDays,
  evaluateCreditHold,
  evaluateDunningLevel,
} from "../src/scm/engines/o2c-collections.engine.js";

const DAY_MS = 86_400_000;
const AS_OF = Date.parse("2026-12-13T00:00:00.000Z");

describe("ADR 0085 O2C Pure Engine", () => {
  it("classifies overdue days into aging buckets and 3-tier dunning levels", () => {
    expect(computeOverdueDays(AS_OF + 5 * DAY_MS, AS_OF)).toBe(0);
    expect(classifyAgingBucket(0)).toBe("CURRENT");
    expect(evaluateDunningLevel(0)).toBe(0);

    expect(classifyAgingBucket(15)).toBe("DAYS_1_30");
    expect(evaluateDunningLevel(15)).toBe(1);

    expect(classifyAgingBucket(35)).toBe("DAYS_31_60");
    expect(evaluateDunningLevel(35)).toBe(2);

    expect(classifyAgingBucket(65)).toBe("DAYS_61_90");
    expect(evaluateDunningLevel(65)).toBe(3);

    expect(classifyAgingBucket(105)).toBe("DAYS_90_PLUS");
    expect(evaluateDunningLevel(105)).toBe(3);
  });

  it("computes AR aging report across companies and excludes PAID/DRAFT invoices", () => {
    const report = computeArAgingReport(
      [
        {
          id: "inv-1",
          invoiceNumber: "AR-1001",
          companyId: "comp-a",
          companyName: "Alpha Trade Co",
          amountCents: 100_000,
          paidCents: 25_000,
          currency: "EUR",
          status: "PARTIAL",
          dueDateMs: AS_OF - 20 * DAY_MS,
        },
        {
          id: "inv-2",
          invoiceNumber: "AR-1002",
          companyId: "comp-a",
          companyName: "Alpha Trade Co",
          amountCents: 50_000,
          paidCents: 0,
          currency: "EUR",
          status: "ISSUED",
          dueDateMs: AS_OF - 70 * DAY_MS,
        },
        {
          id: "inv-paid",
          invoiceNumber: "AR-1003",
          companyId: "comp-a",
          amountCents: 20_000,
          paidCents: 20_000,
          currency: "EUR",
          status: "PAID",
          dueDateMs: AS_OF - 10 * DAY_MS,
        },
      ],
      AS_OF,
    );

    expect(report.totalInvoices).toBe(2);
    expect(report.totalOutstandingCents).toBe(125_000);
    expect(report.buckets.DAYS_1_30).toBe(75_000);
    expect(report.buckets.DAYS_61_90).toBe(50_000);
    expect(report.byCompany).toHaveLength(1);
    expect(report.byCompany[0].maxDunningLevel).toBe(3);
  });

  it("allocates partial and full receipts in integer cents and rejects overpayments", () => {
    const partial = allocateReceiptToInvoice({
      invoiceAmountCents: 100_000,
      alreadyPaidCents: 0,
      receiptCents: 40_000,
    });
    expect(partial.valid).toBe(true);
    expect(partial.nextInvoiceStatus).toBe("PARTIAL");
    expect(partial.remainingCents).toBe(60_000);

    const finalPay = allocateReceiptToInvoice({
      invoiceAmountCents: 100_000,
      alreadyPaidCents: 40_000,
      receiptCents: 60_000,
    });
    expect(finalPay.valid).toBe(true);
    expect(finalPay.nextInvoiceStatus).toBe("PAID");
    expect(finalPay.remainingCents).toBe(0);

    const overpay = allocateReceiptToInvoice({
      invoiceAmountCents: 100_000,
      alreadyPaidCents: 40_000,
      receiptCents: 70_000,
    });
    expect(overpay.valid).toBe(false);
    expect(overpay.errorCode).toBe("OVERPAYMENT_EXCEEDS_BALANCE");
  });

  it("evaluates credit hold on limit breach or L3 overdue and honors active override TTL", () => {
    const onHold = evaluateCreditHold({
      openExposureCents: 120_000,
      creditLimitCents: 100_000,
      maxDunningLevel: 1,
      existingOverrideUntilMs: null,
      existingOverrideBy: null,
      asOfMs: AS_OF,
    });
    expect(onHold.status).toBe("ON_HOLD");
    expect(onHold.blocked).toBe(true);
    expect(onHold.utilizationPercent).toBe(120);

    const overridden = evaluateCreditHold({
      openExposureCents: 120_000,
      creditLimitCents: 100_000,
      maxDunningLevel: 3,
      existingOverrideUntilMs: AS_OF + 3_600_000,
      existingOverrideBy: "finance_mgr_1",
      asOfMs: AS_OF,
    });
    expect(overridden.status).toBe("OVERRIDE");
    expect(overridden.blocked).toBe(false);
    expect(overridden.overrideActive).toBe(true);

    const expiredOverride = evaluateCreditHold({
      openExposureCents: 120_000,
      creditLimitCents: 100_000,
      maxDunningLevel: 3,
      existingOverrideUntilMs: AS_OF - 1_000,
      existingOverrideBy: "finance_mgr_1",
      asOfMs: AS_OF,
    });
    expect(expiredOverride.status).toBe("ON_HOLD");
    expect(expiredOverride.blocked).toBe(true);
  });
});
