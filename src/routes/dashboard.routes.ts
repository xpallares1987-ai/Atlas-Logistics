/**
 * @file dashboard.routes.ts
 * @description Executive dashboard KPIs, financial metrics aggregation, and live WebSocket streaming.
 * @module @atlas/api/routes/dashboard
 * @see {@link docs/adr/0019-centralized-correlation-and-distributed-tracing.md}
 */

import { FastifyPluginAsync } from "fastify";
import { db } from "../db/index.js";
import { shipments, invoices } from "../db/schema/index.js";
import { sql, eq, desc, and, gte, lte } from "drizzle-orm";
import {
  resolveTenantFromRequest,
  scopeByTenant,
  type TenantContext,
} from "../lib/tenancy/index.js";
import {
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  buildErrorResponses,
  openApiObject,
} from "./openapi.schemas.js";

const DASHBOARD_TAG = ["Executive Dashboard"] as const;

interface WebSocketConnection {
  readyState: number;
  send: (data: string) => void;
  on: (event: string, callback: (...args: unknown[]) => void) => void;
}

/**
 * In-transit shipment count pushed on the live dashboard stream, limited to
 * the caller's company unless the caller crosses tenants (ADR 0076).
 */
export async function countLiveInTransitShipments(
  tenant: TenantContext,
): Promise<number> {
  const tenantScope = tenant.isSuperAdmin
    ? undefined
    : scopeByTenant(
        shipments.companyId,
        tenant.organizationId || "org_default",
      );
  const rows = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(shipments)
    .where(and(eq(shipments.status, "IN_TRANSIT"), tenantScope));
  return Number(rows[0]?.count || 0);
}

const dashboardRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get<{
    Querystring: { start?: string; end?: string };
  }>(
    "/",
    {
      schema: {
        tags: [...DASHBOARD_TAG],
        summary:
          "Retrieve executive dashboard KPIs, revenue trend, and active shipments",
        querystring: openApiObject({
          start: { type: "string" },
          end: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const { start, end } = request.query;

        // Validate date parameters
        if (start && isNaN(new Date(start).getTime())) {
          return reply
            .code(400)
            .send({ success: false, error: "Invalid start date format" });
        }
        if (end && isNaN(new Date(end).getTime())) {
          return reply
            .code(400)
            .send({ success: false, error: "Invalid end date format" });
        }

        const invoiceConditions = [eq(invoices.type, "AR")];
        const shipmentConditions = [];
        const activeShipmentConditions = [eq(shipments.status, "IN_TRANSIT")];
        const completedShipmentConditions = [eq(shipments.status, "DELIVERED")];

        // Tenant-bound callers only aggregate their own company's records.
        const invoiceTenant = scopeByTenant(invoices.companyId);
        const shipmentTenant = scopeByTenant(shipments.companyId);
        if (invoiceTenant) invoiceConditions.push(invoiceTenant);
        if (shipmentTenant) {
          shipmentConditions.push(shipmentTenant);
          activeShipmentConditions.push(shipmentTenant);
          completedShipmentConditions.push(shipmentTenant);
        }

        if (start) {
          const startDate = new Date(start);
          invoiceConditions.push(gte(invoices.createdAt, startDate));
          shipmentConditions.push(gte(shipments.createdAt, startDate));
          activeShipmentConditions.push(gte(shipments.createdAt, startDate));
          completedShipmentConditions.push(gte(shipments.createdAt, startDate));
        }
        if (end) {
          const endDate = new Date(end);
          invoiceConditions.push(lte(invoices.createdAt, endDate));
          shipmentConditions.push(lte(shipments.createdAt, endDate));
          activeShipmentConditions.push(lte(shipments.createdAt, endDate));
          completedShipmentConditions.push(lte(shipments.createdAt, endDate));
        }

        const monthExpression = sql<string>`strftime('%Y-%m', ${invoices.createdAt}, 'unixepoch')`;
        const [
          revenueResult,
          activeShipmentsResult,
          completedShipmentsResult,
          monthlyRevenue,
          volumeQuery,
          activeList,
        ] = await Promise.all([
          db
            .select({
              total: sql<number>`COALESCE(SUM(${invoices.amountCents}), 0) / 100.0`,
            })
            .from(invoices)
            .where(and(...invoiceConditions)),
          db
            .select({ count: sql<number>`COUNT(*)` })
            .from(shipments)
            .where(and(...activeShipmentConditions)),
          db
            .select({ count: sql<number>`COUNT(*)` })
            .from(shipments)
            .where(and(...completedShipmentConditions)),
          db
            .select({
              month: monthExpression,
              total: sql<number>`COALESCE(SUM(${invoices.amountCents}), 0) / 100.0`,
            })
            .from(invoices)
            .where(and(...invoiceConditions))
            .groupBy(monthExpression)
            .orderBy(monthExpression),
          db
            .select({
              status: shipments.status,
              count: sql<number>`COUNT(*)`,
            })
            .from(shipments)
            .where(
              shipmentConditions.length > 0
                ? and(...shipmentConditions)
                : undefined,
            )
            .groupBy(shipments.status),
          db
            .select({
              id: shipments.id,
              referenceNumber: shipments.trackingNumber,
              status: shipments.status,
              origin: shipments.origin,
              destination: shipments.destination,
              vessel: shipments.vesselName,
              type: shipments.serviceType,
              createdAt: shipments.createdAt,
            })
            .from(shipments)
            .where(and(...activeShipmentConditions))
            .orderBy(desc(shipments.createdAt))
            .limit(5),
        ]);

        const totalRevenue = revenueResult[0]?.total || 0;
        const activeShipments = activeShipmentsResult[0]?.count || 0;
        const completedShipments = completedShipmentsResult[0]?.count || 0;

        const monthlyBuckets = new Map<string, number>();
        const monthNames = [
          "Jan",
          "Feb",
          "Mar",
          "Apr",
          "May",
          "Jun",
          "Jul",
          "Aug",
          "Sep",
          "Oct",
          "Nov",
          "Dec",
        ];

        for (const row of monthlyRevenue) {
          if (!row.month) continue;
          const [year, month] = row.month.split("-");
          const monthIndex = Number(month) - 1;
          if (monthIndex >= 0 && monthIndex < monthNames.length) {
            const label = `${monthNames[monthIndex]} ${year}`;
            monthlyBuckets.set(label, row.total);
          }
        }

        const revenueChart = Array.from(monthlyBuckets.entries()).map(
          ([name, value]) => ({
            name,
            value,
          }),
        );
        // If empty, supply some default zeros
        if (revenueChart.length === 0) {
          revenueChart.push({
            name: monthNames[new Date().getMonth()],
            value: 0,
          });
        }

        const volumeByStatus = volumeQuery.map((row) => ({
          status: row.status.replace(/_/g, " "),
          count: row.count,
        }));

        return {
          success: true,
          data: {
            stats: {
              revenue: totalRevenue,
              activeShipments,
              completedShipments,
              satisfaction: 98, // Mocked for now
            },
            revenueChart,
            volumeByStatus,
            activeList,
          },
        };
      } catch (error: unknown) {
        request.log.error(error);
        const message =
          error instanceof Error ? error.message : "Unknown error";
        return reply.code(500).send({ success: false, error: message });
      }
    },
  );

  // WebSocket Live Updates
  fastify.get(
    "/live",
    {
      websocket: true,
      schema: {
        tags: [...DASHBOARD_TAG],
        summary: "WebSocket stream for live executive dashboard shipment KPIs",
        response: {
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    (connection, req) => {
      const rawConn = connection as unknown as { socket?: WebSocketConnection };
      const socket = (rawConn.socket ||
        connection) as unknown as WebSocketConnection;
      req.log.info("Client connected to dashboard live stream");

      // Resolved once at connect: the interval runs outside the request's
      // tenant context, so the caller's company is passed explicitly.
      const tenant = resolveTenantFromRequest(req);
      let active = true;

      if (socket && socket.readyState === 1) {
        try {
          socket.send(
            JSON.stringify({
              type: "CONNECTED",
              timestamp: new Date().toISOString(),
            }),
          );
        } catch {
          // Ignore initial frame error
        }
      }

      // Push live shipment stats every 10 seconds
      const interval = setInterval(async () => {
        if (!active || !socket || socket.readyState !== 1) return;
        try {
          const activeShipments = await countLiveInTransitShipments(tenant);

          if (socket.readyState === 1) {
            socket.send(
              JSON.stringify({
                type: "STATS_UPDATE",
                data: {
                  activeShipments,
                  timestamp: new Date().toISOString(),
                },
              }),
            );
          }
        } catch (err) {
          req.log.error(err, "WebSocket broadcast error");
        }
      }, 10000);

      if (socket && typeof socket.on === "function") {
        socket.on("message", (rawMsg: unknown) => {
          try {
            const parsed = JSON.parse(String(rawMsg));
            if (parsed.type === "PING" && socket.readyState === 1) {
              socket.send(JSON.stringify({ type: "PONG" }));
            }
          } catch {
            // Ignore malformed ping
          }
        });

        socket.on("close", () => {
          active = false;
          clearInterval(interval);
          req.log.info("Client disconnected from dashboard live stream");
        });
      }
    },
  );
};

export default dashboardRoutes;
