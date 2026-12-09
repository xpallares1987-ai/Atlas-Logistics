/**
 * @file ncts.routes.ts
 * @description Fastify OpenAPI REST routes for EU NCTS Phase 5 Transit Operations (T1/T2) and guarantee accounting.
 * @module @atlas/routes/customs/ncts
 * @see {@link docs/adr/0044-ncts-phase-5-transit-gateway-and-guarantee-ledger.md}
 */

import { FastifyInstance, FastifyPluginAsync } from "fastify";
import { nctsTransitService } from "../../services/customs/ncts-transit.service.js";
import { refuseTenantBoundCaller } from "../../lib/tenancy/operator-only.js";
import {
  OPENAPI_RESULT_ENVELOPE_SCHEMA,
  buildErrorResponses,
} from "../openapi.schemas.js";
import { SandboxIntegrationUnavailableError } from "../../lib/demo-data.js";

export const nctsRoutes: FastifyPluginAsync = async (app: FastifyInstance) => {
  // NCTS transit operations are lodged by the operator as customs principal
  // and draw on its guarantees, so they are operator-only: tenant-bound
  // callers are refused.
  app.addHook("preHandler", async (_request, reply) => {
    if (refuseTenantBoundCaller(reply, "NCTS transit operations")) {
      return reply;
    }
  });

  // 1. List Transit Operations
  app.get(
    "/operations",
    {
      schema: {
        summary: "List all NCTS Phase 5 transit operations",
        tags: ["Customs & Compliance"],
        response: {
          200: OPENAPI_RESULT_ENVELOPE_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const ops = await nctsTransitService.listOperations();
        return reply.send({ data: ops });
      } catch (err: unknown) {
        request.log.error(err, "Failed to list NCTS operations");
        return reply.status(500).send({
          statusCode: 500,
          error: "Internal Server Error",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    },
  );

  // 2. Get Operation Details
  app.get<{ Params: { id: string } }>(
    "/operations/:id",
    {
      schema: {
        summary:
          "Get NCTS Phase 5 transit operation by ID with transmission log",
        tags: ["Customs & Compliance"],
        response: {
          200: OPENAPI_RESULT_ENVELOPE_SCHEMA,
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const op = await nctsTransitService.getOperationById(request.params.id);
        if (!op) {
          return reply.status(404).send({
            statusCode: 404,
            error: "Not Found",
            message: `Transit operation '${request.params.id}' not found.`,
          });
        }
        return reply.send({ data: op });
      } catch (err: unknown) {
        request.log.error(err, "Failed to get NCTS operation");
        return reply.status(500).send({
          statusCode: 500,
          error: "Internal Server Error",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    },
  );

  // 3. Create Draft Transit Operation
  app.post<{
    Body: {
      shipmentId: string;
      clearanceId?: string;
      declarationType: "T1" | "T2" | "T2F" | "TIR";
      customsOfficeOfDeparture: string;
      customsOfficeOfDestination: string;
      holderOfTransitEori: string;
      holderOfTransitName: string;
      consigneeEori?: string;
      consigneeName?: string;
      carrierEori?: string;
      carrierName?: string;
      guaranteeReferenceNumber?: string;
      guaranteeAmountEur: number;
      totalGrossMassKg: number;
      totalNetMassKg: number;
      numberOfPackages: number;
      containerNumber?: string;
      sealNumber?: string;
      securityLevel?: "NO_SECURITY" | "SAFETY_SECURITY_ENS" | "COMBINED";
      notes?: string;
    };
  }>(
    "/operations",
    {
      schema: {
        summary: "Create a new NCTS Phase 5 transit operation (T1/T2)",
        tags: ["Customs & Compliance"],
        response: {
          201: OPENAPI_RESULT_ENVELOPE_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500, 503]),
        },
      },
    },
    async (request, reply) => {
      try {
        const created = await nctsTransitService.createOperation(request.body);
        return reply.status(201).send({ data: created });
      } catch (err: unknown) {
        request.log.error(err, "Failed to create NCTS transit operation");
        const status =
          err instanceof Error &&
          err.message.includes("Insufficient customs guarantee")
            ? 400
            : 500;
        return reply.status(status).send({
          statusCode: status,
          error: status === 400 ? "Bad Request" : "Internal Server Error",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    },
  );

  // 4. Submit Departure Declaration (CC015C)
  app.post<{ Params: { id: string } }>(
    "/operations/:id/submit-departure",
    {
      schema: {
        summary:
          "Submit departure declaration (CC015C) and process release (CC029C)",
        tags: ["Customs & Compliance"],
        response: {
          200: OPENAPI_RESULT_ENVELOPE_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500, 503]),
        },
      },
    },
    async (request, reply) => {
      try {
        const result = await nctsTransitService.submitDeparture(
          request.params.id,
        );
        return reply.send({
          message: "Transit operation submitted and released for departure",
          data: result,
        });
      } catch (err: unknown) {
        if (err instanceof SandboxIntegrationUnavailableError) {
          return reply.status(503).send({
            statusCode: 503,
            error: "Service Unavailable",
            code: err.code,
            message: err.message,
          });
        }
        request.log.error(err, "Failed to submit NCTS departure");
        return reply.status(400).send({
          statusCode: 400,
          error: "Bad Request",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    },
  );

  // 5. Notify Arrival at Destination (CC007A)
  app.post<{
    Params: { id: string };
    Body?: { sealsIntact?: boolean; incidentDetails?: string };
  }>(
    "/operations/:id/notify-arrival",
    {
      schema: {
        summary:
          "Notify arrival at destination office (CC007A) and discharge transit (CC025A)",
        tags: ["Customs & Compliance"],
        response: {
          200: OPENAPI_RESULT_ENVELOPE_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500, 503]),
        },
      },
    },
    async (request, reply) => {
      try {
        const result = await nctsTransitService.notifyArrival(
          request.params.id,
          request.body,
        );
        return reply.send({
          message:
            "Transit operation arrived at destination and successfully discharged",
          data: result,
        });
      } catch (err: unknown) {
        if (err instanceof SandboxIntegrationUnavailableError) {
          return reply.status(503).send({
            statusCode: 503,
            error: "Service Unavailable",
            code: err.code,
            message: err.message,
          });
        }
        request.log.error(err, "Failed to notify arrival");
        return reply.status(400).send({
          statusCode: 400,
          error: "Bad Request",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    },
  );
};
