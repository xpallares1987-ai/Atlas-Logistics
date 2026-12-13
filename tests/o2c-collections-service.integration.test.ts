/**
 * @file o2c-collections-service.integration.test.ts
 * @description Scoped integration tests for ADR 0085 O2C Fastify routes,
 * AR dunning deduplication, soft-gate credit hold & Finance override, and
 * ISO 20022 CRDT receipt settlement with GL 101000/120000 postings.
 * @module tests/o2c-collections-service.integration
 */

import Fastify from "fastify";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../src/middleware/auth.js", () => ({
  authMiddleware: vi.fn(
    async (request: { user?: { id: string; role: string } }) => {
      request.user = { id: "admin_user_id", role: "ADMIN" };
    },
  ),
  requireRole: vi.fn(() => async () => {}),
}));

import { db } from "../src/db/index.js";
import { companies } from "../src/db/schema/core.js";
import {
  arDunningNotices,
  invoices,
  payments,
} from "../src/db/schema/finance.js";
import { o2cRoutes } from "../src/routes/financial/o2c.routes.js";
import {
  assertCompanyNotOnCreditHold,
  CreditHoldBlockedError,
} from "../src/services/accounting/o2c-collections.service.js";

const TEST_COMPANY_ID = "test_o2c_comp_01";
const TEST_INVOICE_ID = "test_o2c_inv_01";
const TEST_INVOICE_NUM = "AR-TEST-O2C-0085";

describe("ADR 0085 O2C Routes & Service Integration", () => {
  const app = Fastify();

  beforeAll(async () => {
    await app.register(o2cRoutes, { prefix: "/api" });
    await app.ready();

    const now = new Date();
    const due70DaysAgo = new Date(now.getTime() - 70 * 86_400_000);

    await db
      .insert(companies)
      .values({
        id: TEST_COMPANY_ID,
        name: "Test O2C Consignee Corp",
        taxId: "TAX-O2C-0085",
        creditLimit: 500, // EUR 500.00 (50_000 cents)
        creditHoldStatus: "CLEAR",
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(invoices)
      .values({
        id: TEST_INVOICE_ID,
        invoiceNumber: TEST_INVOICE_NUM,
        type: "AR",
        companyId: TEST_COMPANY_ID,
        amountCents: 80_000, // EUR 800.00 > creditLimit 500.00
        taxAmountCents: 0,
        currency: "EUR",
        status: "ISSUED",
        dueDate: due70DaysAgo,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();
  });

  afterAll(async () => {
    await db
      .delete(arDunningNotices)
      .where(eq(arDunningNotices.invoiceId, TEST_INVOICE_ID));
    await db.delete(payments).where(eq(payments.invoiceId, TEST_INVOICE_ID));
    await db.delete(invoices).where(eq(invoices.id, TEST_INVOICE_ID));
    await db.delete(companies).where(eq(companies.id, TEST_COMPANY_ID));
    await app.close();
  });

  it("returns scoped AR aging report, escalates L3 dunning once, enforces credit hold, honors override, and clears on full CRDT settlement", async () => {
    // 1. Aging report
    const agingRes = await app.inject({
      method: "GET",
      url: `/api/finance/o2c/aging?companyId=${TEST_COMPANY_ID}`,
    });
    expect(agingRes.statusCode).toBe(200);
    const agingBody = agingRes.json();
    expect(agingBody.totalOutstandingCents).toBe(80_000);
    expect(agingBody.byCompany[0].maxDunningLevel).toBe(3);

    // 2. Dunning run issues Level 3 notice and triggers ON_HOLD
    const dunRes1 = await app.inject({
      method: "POST",
      url: "/api/finance/o2c/dunning/run",
      payload: { companyId: TEST_COMPANY_ID },
    });
    expect(dunRes1.statusCode).toBe(200);
    const dun1 = dunRes1.json();
    expect(dun1.noticesIssued).toHaveLength(1);
    expect(dun1.noticesIssued[0].dunningLevel).toBe(3);
    expect(dun1.creditHoldsTriggered).toContain(TEST_COMPANY_ID);

    // Second run deduplicates
    const dunRes2 = await app.inject({
      method: "POST",
      url: "/api/finance/o2c/dunning/run",
      payload: { companyId: TEST_COMPANY_ID },
    });
    expect(dunRes2.statusCode).toBe(200);
    expect(dunRes2.json().noticesIssued).toHaveLength(0);
    expect(dunRes2.json().skippedDuplicates).toBeGreaterThanOrEqual(1);

    // 3. Soft-gate blocks operations while ON_HOLD
    await expect(assertCompanyNotOnCreditHold(TEST_COMPANY_ID)).rejects.toThrow(
      CreditHoldBlockedError,
    );

    // 4. Audited Finance override unblocks
    const overrideRes = await app.inject({
      method: "POST",
      url: `/api/finance/o2c/credit-hold/${TEST_COMPANY_ID}/override`,
      payload: {
        reason: "Wire transfer proof received from treasury",
        expiresInHours: 12,
      },
    });
    expect(overrideRes.statusCode).toBe(200);
    expect(overrideRes.json().creditHoldStatus).toBe("OVERRIDE");

    const allowedCheck = await assertCompanyNotOnCreditHold(TEST_COMPANY_ID);
    expect(allowedCheck.blocked).toBe(false);
    expect(allowedCheck.status).toBe("OVERRIDE");

    // 5. Partial CRDT receipt (30_000 cents -> PARTIAL)
    const pay1 = await app.inject({
      method: "POST",
      url: "/api/finance/o2c/receipts",
      payload: {
        invoiceId: TEST_INVOICE_ID,
        amountCents: 30_000,
        iso20022Ref: "CAMT053-CRDT-001",
      },
    });
    expect(pay1.statusCode).toBe(201);
    expect(pay1.json().allocation.nextInvoiceStatus).toBe("PARTIAL");
    expect(pay1.json().glJournal.debitAccount).toBe("101000");
    expect(pay1.json().glJournal.creditAccount).toBe("120000");

    // 6. Final CRDT receipt (50_000 cents -> PAID + creditHold CLEAR)
    const pay2 = await app.inject({
      method: "POST",
      url: "/api/finance/o2c/receipts",
      payload: {
        invoiceId: TEST_INVOICE_ID,
        amountCents: 50_000,
        iso20022Ref: "CAMT053-CRDT-002",
      },
    });
    expect(pay2.statusCode).toBe(201);
    expect(pay2.json().allocation.nextInvoiceStatus).toBe("PAID");
    expect(pay2.json().creditHold.status).toBe("CLEAR");
    expect(pay2.json().creditHold.blocked).toBe(false);
  });
});
