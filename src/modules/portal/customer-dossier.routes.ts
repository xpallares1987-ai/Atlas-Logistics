/**
 * @file customer-dossier.routes.ts
 * @description Fastify v5 route plugin for ADR 0089 Zero-Trust Customer Portal
 * Shipment Dossier (e-POD Delivery Proof, Customs/CBAM Badges & Live AR Invoices).
 * @module @atlas/modules/portal/customer-dossier
 * @see {@link docs/adr/0089-zero-trust-customer-portal-delivery-proof-and-ar-visibility.md}
 */

import { FastifyInstance, FastifyPluginAsync } from "fastify";
import { z } from "zod";
import {
  assertTenantAccess,
  TenantAccessDeniedError,
} from "../../lib/tenancy/index.js";
import { authMiddleware } from "../../middleware/auth.js";
import {
  buildErrorResponses,
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
} from "../../routes/openapi.schemas.js";
import {
  getCustomerShipmentDossier,
  PortalDossierError,
} from "../../services/portal/portal-customer-dossier.service.js";

// ==== 1. REQUEST VALIDATION ====

const shipmentParamsSchema = z.object({
  shipmentId: z.string().trim().min(1, "shipmentId is required"),
});

// ==== 2. ROUTE PLUGIN ====

export const customerDossierRoutes: FastifyPluginAsync = async (
  app: FastifyInstance,
) => {
  /**
   * GET /api/portal/customer/shipments/:shipmentId/dossier
   * Returns strictly sanitized customer-facing e-POD proof, Customs/CBAM badge,
   * and non-DRAFT AR invoice summary (Zero-Trust financial masking).
   */
  app.get<{ Params: { shipmentId: string } }>(
    "/shipments/:shipmentId/dossier",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: ["Customer Portal"],
        summary:
          "Retrieve Zero-Trust customer shipment dossier with e-POD SHA-256 delivery proof, Customs/CBAM clearance badges, and non-DRAFT AR invoices",
        params: {
          type: "object",
          required: ["shipmentId"],
          properties: {
            shipmentId: { type: "string" },
          },
        },
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    async (request, reply) => {
      const parsed = shipmentParamsSchema.safeParse(request.params);
      if (!parsed.success) {
        return reply.code(400).send({
          error: "Invalid shipmentId parameter",
          details: parsed.error.flatten(),
        });
      }

      try {
        const result = await getCustomerShipmentDossier(parsed.data.shipmentId);
        assertTenantAccess(result.companyId);
        return reply.code(200).send(result.dossier);
      } catch (err) {
        if (err instanceof TenantAccessDeniedError) {
          return reply.code(403).send({ error: err.message, code: err.code });
        }
        if (err instanceof PortalDossierError) {
          return reply.code(err.statusCode as 400 | 404).send({
            error: err.message,
            code: err.code,
          });
        }
        request.log.error(
          { err, shipmentId: parsed.data.shipmentId },
          "Failed to load customer shipment dossier",
        );
        return reply
          .code(500)
          .send({ error: "Failed to load customer shipment dossier" });
      }
    },
  );
};
