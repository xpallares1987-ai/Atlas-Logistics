import { describe, it, expect, beforeAll, afterAll } from "vitest";
import app from "../app.js";
import jwt from "jsonwebtoken";
import { eq } from "drizzle-orm";
import { db } from "../db/index.js";
import { invoices } from "../db/schema/index.js";

const JWT_SECRET =
  process.env.JWT_SECRET || "atlas-logistics-jwt-secret-key-super-secure";

describe("Modular Financial API Routes (/api)", () => {
  let authHeader: { authorization: string };

  beforeAll(async () => {
    await app.ready();
    const token = jwt.sign(
      {
        id: "admin_user_id",
        email: "admin@atlas.com",
        role: "ADMIN",
        name: "Admin User",
      },
      JWT_SECRET,
      { expiresIn: "1h" },
    );
    authHeader = { authorization: `Bearer ${token}` };
  });

  afterAll(async () => {
    await app.close();
  });

  describe("Financial Analytics Sub-Router", () => {
    it("GET /api/financials should return financials array", async () => {
      const res = await app.inject({
        method: "GET",
        url: "/api/financials",
        headers: authHeader,
      });
      expect(res.statusCode).toBe(200);
      expect(Array.isArray(res.json())).toBe(true);
    });

    it("GET /api/profitability should return category margin metrics", async () => {
      const res = await app.inject({
        method: "GET",
        url: "/api/profitability",
        headers: authHeader,
      });
      expect(res.statusCode).toBe(200);
      const data = res.json();
      expect(data).toHaveProperty("data");
      expect(Array.isArray(data.data)).toBe(true);
    });

    it("GET /api/financial-stats should return KPI summary", async () => {
      const res = await app.inject({
        method: "GET",
        url: "/api/financial-stats",
        headers: authHeader,
      });
      expect(res.statusCode).toBe(200);
      const data = res.json();
      expect(data).toHaveProperty("totalShipments");
      expect(data).toHaveProperty("onTimePercent");
      expect(data).toHaveProperty("marginPercent");
    });

    it("GET /api/dashboard-charts should return charts dataset", async () => {
      const res = await app.inject({
        method: "GET",
        url: "/api/dashboard-charts",
        headers: authHeader,
      });
      expect(res.statusCode).toBe(200);
      const data = res.json();
      expect(data).toHaveProperty("revenueTrend");
      expect(data).toHaveProperty("volumeByStatus");
    });
  });

  describe("Invoices Sub-Router", () => {
    it("GET /api/invoices should return invoices list", async () => {
      const res = await app.inject({
        method: "GET",
        url: "/api/invoices",
        headers: authHeader,
      });
      expect(res.statusCode).toBe(200);
      const data = res.json();
      expect(Array.isArray(data)).toBe(true);
    });

    it("POST /api/invoices should create a new draft invoice", async () => {
      const res = await app.inject({
        method: "POST",
        url: "/api/invoices",
        headers: authHeader,
        payload: {
          partyId: "c-1",
          invoiceNumber: `INV-TEST-${Date.now()}`,
          type: "AR",
          totalAmount: 3200,
          currency: "EUR",
          dueDate: new Date().toISOString(),
          lines: [
            {
              description: "Ocean Freight Rotterdam - Barcelona",
              quantity: 1,
              unitPrice: 3200,
              amount: 3200,
            },
          ],
        },
      });
      expect(res.statusCode).toBe(201);
      const data = res.json();
      expect(data).toHaveProperty("id");
    });

    it("stores invoice money as integer cents and still returns major units", async () => {
      const created = await app.inject({
        method: "POST",
        url: "/api/invoices",
        headers: authHeader,
        payload: {
          partyId: "c-1",
          invoiceNumber: `INV-TEST-CENTS-${Date.now()}`,
          type: "AR",
          totalAmount: 0.1 + 0.2 + 1200,
          taxAmount: 252.06,
          currency: "EUR",
          lines: [
            {
              description: "Freight",
              quantity: 1,
              unitPrice: 1200.3,
              amount: 1200.3,
            },
          ],
        },
      });
      expect(created.statusCode).toBe(201);
      const id = created.json().id;

      const [row] = await db
        .select({
          amountCents: invoices.amountCents,
          taxAmountCents: invoices.taxAmountCents,
        })
        .from(invoices)
        .where(eq(invoices.id, id));
      expect(row).toEqual({ amountCents: 120030, taxAmountCents: 25206 });

      const res = await app.inject({
        method: "GET",
        url: `/api/invoices/${id}`,
        headers: authHeader,
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.amount).toBe(1200.3);
      expect(body.lines[0].unitPrice).toBe(1200.3);
      expect(body.lines[0].total).toBe(1200.3);
    });

    it("POST /api/invoices rejects an invoice without a party", async () => {
      const res = await app.inject({
        method: "POST",
        url: "/api/invoices",
        headers: authHeader,
        payload: {
          invoiceNumber: `INV-TEST-NOPARTY-${Date.now()}`,
          type: "AR",
          totalAmount: 100,
          currency: "EUR",
        },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toMatch(/partyId is required/);
    });

    it("PUT /api/invoices/:id/status rejects an unknown destination agent before changing status", async () => {
      const created = await app.inject({
        method: "POST",
        url: "/api/invoices",
        headers: authHeader,
        payload: {
          partyId: "c-1",
          invoiceNumber: `INV-TEST-AGENT-${Date.now()}`,
          type: "AR",
          totalAmount: 100,
          currency: "EUR",
        },
      });
      expect(created.statusCode).toBe(201);
      const res = await app.inject({
        method: "PUT",
        url: `/api/invoices/${created.json().id}/status`,
        headers: authHeader,
        payload: { status: "Paid", destinationAgentId: "test_no_such_agent" },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toMatch(/destinationAgentId/);
    });
  });

  describe("Agent Settlements Sub-Router", () => {
    it("GET /api/agent-settlements should return settlements list", async () => {
      const res = await app.inject({
        method: "GET",
        url: "/api/agent-settlements",
        headers: authHeader,
      });
      expect(res.statusCode).toBe(200);
      const data = res.json();
      expect(Array.isArray(data)).toBe(true);
    });
  });
});
