/**
 * @file dual-use-control.routes.ts
 * @description Fastify routes for Dual-Use Goods & Military Export Control Licensing (ADR 0070).
 * @module @atlas/modules/customs/dual-use-control
 * @see {@link docs/adr/0070-autonomous-dual-use-goods-export-control-engine.md}
 */

import { FastifyInstance, FastifyPluginAsync } from "fastify";
import {
  DualUseExportControlEngine,
  CANONICAL_CONTROL_ITEMS,
  UGEA_EU001_COUNTRIES,
  ARMS_EMBARGOED_DESTINATIONS,
  type ExportConsignmentItem,
  type EndUserContext,
} from "../../scm/engines/dual-use-export-control.engine.js";
import {
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  buildErrorResponses,
} from "../../routes/openapi.schemas.js";
import { engineEvaluationService } from "../../services/engine-evaluation.service.js";

const engine = new DualUseExportControlEngine();

export const dualUseControlRoutes: FastifyPluginAsync = async (
  app: FastifyInstance,
) => {
  /**
   * GET /api/v1/customs/dual-use/catalogs
   * Returns canonical dual-use control categories, UGEA eligible countries, and embargoed lists.
   */
  app.get(
    "/catalogs",
    {
      schema: {
        tags: ["Dual-Use Export Control"],
        summary:
          "Returns dual-use control categories, UGEA destinations, and embargoed jurisdictions",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (_request, reply) => {
      return reply.code(200).send({
        controlledItems: CANONICAL_CONTROL_ITEMS,
        ugeaEu001Destinations: Array.from(UGEA_EU001_COUNTRIES),
        armsEmbargoedDestinations: Array.from(ARMS_EMBARGOED_DESTINATIONS),
      });
    },
  );

  /**
   * POST /api/v1/customs/dual-use/evaluate-item
   * Evaluates single export line item for Annex I control and Catch-All triggers.
   */
  app.post<{
    Body: {
      shipmentId?: string;
      dryRun?: boolean;
      item: ExportConsignmentItem;
      endUser: EndUserContext;
    };
  }>(
    "/evaluate-item",
    {
      schema: {
        tags: ["Dual-Use Export Control"],
        summary:
          "Evaluates single export item for dual-use control and Catch-All triggers",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      const { shipmentId, dryRun, item, endUser } = request.body || {};

      if (!item || !endUser || !endUser.destinationCountryIso) {
        return reply.code(400).send({
          error:
            "Missing required parameters: item, endUser (with destinationCountryIso)",
        });
      }

      try {
        const result = engine.evaluateItem(item, endUser);
        const persistence = await engineEvaluationService.tryRecordEvaluation({
          shipmentId,
          dryRun,
          engineDomain: "DUAL_USE_CONTROL",
          engineAction: "evaluate-item",
          referenceCode: item.hsCode ?? item.itemSku ?? item.description,
          status: "EVALUATED",
          inputPayload: request.body as unknown as Record<string, unknown>,
          resultPayload: result as unknown as Record<string, unknown>,
        });
        return reply.code(200).send({
          ...result,
          _persistence: persistence,
        });
      } catch (err) {
        return reply.code(400).send({
          error: err instanceof Error ? err.message : "Item evaluation failed",
        });
      }
    },
  );

  /**
   * POST /api/v1/customs/dual-use/audit-consignment
   * Audits entire consignment and produces customs clearance gate status.
   */
  app.post<{
    Body: {
      shipmentId?: string;
      dryRun?: boolean;
      consignmentId: string;
      items: ExportConsignmentItem[];
      endUser: EndUserContext;
    };
  }>(
    "/audit-consignment",
    {
      schema: {
        tags: ["Dual-Use Export Control"],
        summary: "Audits entire consignment and produces clearance gate status",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      const { shipmentId, dryRun, consignmentId, items, endUser } =
        request.body || {};

      if (!consignmentId || !Array.isArray(items) || !endUser) {
        return reply.code(400).send({
          error:
            "Missing required parameters: consignmentId, items (array), endUser",
        });
      }

      try {
        const audit = engine.auditConsignment(consignmentId, items, endUser);
        const persistence = await engineEvaluationService.tryRecordEvaluation({
          shipmentId,
          dryRun,
          engineDomain: "DUAL_USE_CONTROL",
          engineAction: "audit-consignment",
          referenceCode: consignmentId,
          status: "FILED",
          publishOutboxEvent: true,
          inputPayload: request.body as unknown as Record<string, unknown>,
          resultPayload: audit as unknown as Record<string, unknown>,
        });
        return reply.code(200).send({
          ...audit,
          _persistence: persistence,
        });
      } catch (err) {
        return reply.code(400).send({
          error:
            err instanceof Error ? err.message : "Consignment audit failed",
        });
      }
    },
  );
};

export default dualUseControlRoutes;
