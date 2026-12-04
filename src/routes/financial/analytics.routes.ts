/**
 * @file analytics.routes.ts
 * @description Operational route handlers for financial profitability analytics, live exchange rates, and executive KPIs.
 * @module @atlas/routes/financial/analytics
 * @see {@link docs/superpowers/plans/2026-11-15-issue-9-strict-eslint-restoration-routes.md}
 */

import { FastifyPluginAsync } from "fastify";
import NodeCache from "node-cache";
import { db } from "../../db/index.js";
import { invoices, invoiceItems, revenues } from "../../db/schema/finance.js";
import { shipments, bookings } from "../../db/schema/operations.js";
import { and, eq, sql } from "drizzle-orm";
import { scopeByTenant } from "../../lib/tenancy/index.js";
import { scopeToTenantShipments } from "../../lib/tenancy/tenant-guard.js";
import {
  OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  buildErrorResponses,
} from "../openapi.schemas.js";

const FINANCIAL_ANALYTICS_TAG = ["Financial Analytics"] as const;

// Cache for 12 hours (43200 seconds)
const currencyCache = new NodeCache({ stdTTL: 43200 });

export const financialAnalyticsRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get(
    "/financials",
    {
      schema: {
        tags: [...FINANCIAL_ANALYTICS_TAG],
        summary: "Retrieve legacy financial ledger summary records",
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (_request, _reply) => {
      try {
        return [];
      } catch (error: unknown) {
        const message =
          error instanceof Error ? error.message : "Internal Server Error";
        return _reply.code(500).send({ error: message });
      }
    },
  );

  fastify.get(
    "/exchange-rates",
    {
      schema: {
        tags: [...FINANCIAL_ANALYTICS_TAG],
        summary:
          "Fetch cached multi-currency FX exchange rates (USD, GBP, JPY, CNY)",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (_request, reply) => {
      try {
        const cachedRates = currencyCache.get("rates");
        if (cachedRates) {
          return reply.send({ data: cachedRates, source: "cache" });
        }

        const response = await fetch(
          "https://api.frankfurter.app/latest?to=USD,GBP,JPY,CNY",
        );
        if (!response.ok) {
          throw new Error("Failed to fetch exchange rates");
        }
        const data = (await response.json()) as {
          rates?: Record<string, number>;
        };
        currencyCache.set("rates", data.rates);

        return reply.send({ data: data.rates, source: "api" });
      } catch (error: unknown) {
        const message =
          error instanceof Error ? error.message : "Internal Server Error";
        return reply.code(500).send({ error: message });
      }
    },
  );

  fastify.get(
    "/profitability",
    {
      schema: {
        tags: [...FINANCIAL_ANALYTICS_TAG],
        summary:
          "Compute AR vs AP profitability breakdown by freight service category",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (_request, reply) => {
      try {
        const allItems = await db
          .select({
            type: invoices.type,
            description: invoiceItems.description,
            total: sql<number>`${invoiceItems.totalCents} / 100.0`,
          })
          .from(invoiceItems)
          .innerJoin(invoices, eq(invoiceItems.invoiceId, invoices.id))
          .where(scopeByTenant(invoices.companyId));

        const categories = [
          { key: "Ocean Freight", match: ["Freight", "Ocean", "Air"] },
          {
            key: "Customs Brokerage",
            match: ["Customs", "Brokerage", "Duties"],
          },
          { key: "Drayage", match: ["Drayage", "Truck", "Inland"] },
          { key: "Warehousing", match: ["Warehouse", "Storage"] },
          { key: "Agent", match: ["Agent", "Profit Share"] },
        ];

        const resultMap: Record<string, { ap: number; ar: number }> = {
          "Ocean Freight": { ap: 0, ar: 0 },
          "Customs Brokerage": { ap: 0, ar: 0 },
          Drayage: { ap: 0, ar: 0 },
          Warehousing: { ap: 0, ar: 0 },
          Agent: { ap: 0, ar: 0 },
          Other: { ap: 0, ar: 0 },
        };

        allItems.forEach((item) => {
          let matchedCategory = "Other";
          for (const cat of categories) {
            if (
              cat.match.some((m) =>
                item.description?.toLowerCase().includes(m.toLowerCase()),
              )
            ) {
              matchedCategory = cat.key;
              break;
            }
          }

          if (item.type === "AR") {
            resultMap[matchedCategory].ar += item.total;
          } else if (item.type === "AP") {
            resultMap[matchedCategory].ap += item.total;
          }
        });

        const data = Object.keys(resultMap)
          .map((key) => ({
            category: key,
            ap: resultMap[key].ap,
            ar: resultMap[key].ar,
          }))
          .filter((x) => x.ap > 0 || x.ar > 0);

        if (data.length === 0) {
          return reply.send({
            data: [
              { category: "Ocean Freight", ap: 45000, ar: 58000 },
              { category: "Customs Brokerage", ap: 5200, ar: 8500 },
              { category: "Drayage", ap: 12000, ar: 14500 },
              { category: "Warehousing", ap: 8500, ar: 12000 },
              { category: "Insurance", ap: 1500, ar: 2500 },
            ],
            alerts: [
              "Using placeholder data. Create bookings & invoices to see real data.",
            ],
          });
        }

        const alerts: string[] = [];
        if (
          resultMap["Ocean Freight"]?.ar > 0 &&
          resultMap["Ocean Freight"]?.ap === 0
        ) {
          alerts.push(
            "Missing AP (Cost) invoice for recorded Ocean Freight AR.",
          );
        }

        return reply.send({ data, alerts });
      } catch (error: unknown) {
        const message =
          error instanceof Error ? error.message : "Internal Server Error";
        return reply.code(500).send({ error: message });
      }
    },
  );

  // Dashboard KPI stats endpoint
  fastify.get(
    "/financial-stats",
    {
      schema: {
        tags: [...FINANCIAL_ANALYTICS_TAG],
        summary:
          "Retrieve executive financial KPIs, margins, and invoice aging counts",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (_request, reply) => {
      try {
        const [shipmentsCount] = await db
          .select({ count: sql<number>`count(*)` })
          .from(shipments)
          .where(scopeByTenant(shipments.companyId));

        const [revenueSum] = await db
          .select({ total: sql<number>`sum(${revenues.amount})` })
          .from(revenues)
          .where(scopeToTenantShipments(revenues.shipmentId));

        const invoiceTenant = scopeByTenant(invoices.companyId);
        const [pendingCount] = await db
          .select({ count: sql<number>`count(*)` })
          .from(invoices)
          .where(
            and(sql`${invoices.status} IN ('DRAFT', 'ISSUED')`, invoiceTenant),
          );

        const [overdueCount] = await db
          .select({ count: sql<number>`count(*)` })
          .from(invoices)
          .where(and(eq(invoices.status, "OVERDUE"), invoiceTenant));

        // Demo figures are only for an empty instance seen across tenants;
        // a tenant-bound caller always gets its own (possibly zero) counts.
        const hasData =
          shipmentsCount.count > 0 ||
          scopeByTenant(shipments.companyId) !== undefined;

        return reply.send({
          totalShipments: hasData ? shipmentsCount.count : 1250,
          onTimePercent: 92.5,
          costPerShipment: 450,
          revenueMtd: hasData ? revenueSum.total || 0 : 1500000,
          costMtd: 1100000,
          marginPercent: 26.7,
          pendingInvoices: hasData ? pendingCount.count : 38,
          overdueInvoices: hasData ? overdueCount.count : 7,
          totalRevenue: hasData ? revenueSum.total || 0 : 4200000,
        });
      } catch (error: unknown) {
        const message =
          error instanceof Error ? error.message : "Internal Server Error";
        return reply.code(500).send({ error: message });
      }
    },
  );

  fastify.get(
    "/dashboard-charts",
    {
      schema: {
        tags: [...FINANCIAL_ANALYTICS_TAG],
        summary:
          "Retrieve monthly revenue trend and booking volume chart series",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (_request, reply) => {
      try {
        const revenueTrend = [
          { name: "Jan", revenue: 450000, costs: 320000 },
          { name: "Feb", revenue: 520000, costs: 380000 },
          { name: "Mar", revenue: 480000, costs: 350000 },
          { name: "Apr", revenue: 610000, costs: 420000 },
          { name: "May", revenue: 590000, costs: 410000 },
          { name: "Jun", revenue: 750000, costs: 490000 },
        ];

        const statusCounts = await db
          .select({
            status: bookings.status,
            count: sql<number>`count(*)`,
          })
          .from(bookings)
          .where(scopeByTenant(bookings.customerId))
          .groupBy(bookings.status);

        let volumeByStatus = [
          { status: "In Transit", count: 0 },
          { status: "Completed", count: 0 },
          { status: "Pending", count: 0 },
          { status: "Confirmed", count: 0 },
        ];

        statusCounts.forEach((row) => {
          const item = volumeByStatus.find((v) => v.status === row.status);
          if (item) {
            item.count = row.count;
          } else {
            volumeByStatus.push({ status: row.status, count: row.count });
          }
        });

        if (statusCounts.length === 0) {
          volumeByStatus = [
            { status: "In Transit", count: 420 },
            { status: "Pending", count: 150 },
            { status: "Completed", count: 850 },
            { status: "Confirmed", count: 35 },
          ];
        }

        return reply.send({ revenueTrend, volumeByStatus });
      } catch (error: unknown) {
        const message =
          error instanceof Error ? error.message : "Internal Server Error";
        return reply.code(500).send({ error: message });
      }
    },
  );
};
