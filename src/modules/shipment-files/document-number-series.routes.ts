/**
 * @file document-number-series.routes.ts
 * @description ADMIN route that changes the prefix or padding of a document
 * number series. Registered by src/routes/index.ts under the
 * /api/document-number-series prefix.
 * @module @atlas/modules/shipment-files/document-number-series-routes
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import type { FastifyPluginAsync } from "fastify";
import { authMiddleware, requireRole } from "../../middleware/auth.js";
import {
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  buildParamsSchema,
} from "../../routes/openapi.schemas.js";
import { PatchSeriesBodySchema } from "./shipment-files.schemas.js";
import {
  ERRORS,
  FILES_TAG,
  parseOrReply,
  respond,
} from "./shipment-files.route-helpers.js";
import { patchSeries } from "./document-number-series.service.js";

export const documentNumberSeriesRoutes: FastifyPluginAsync = async (
  fastify,
) => {
  fastify.patch(
    "/:id",
    {
      preHandler: [authMiddleware, requireRole(["ADMIN"])],
      schema: {
        tags: [...FILES_TAG],
        summary: "Change the prefix or padding of a document number series",
        params: buildParamsSchema({ id: "Document number series id." }),
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = parseOrReply(PatchSeriesBodySchema, request.body, reply);
      if (!body) return reply;
      return respond(request, reply, 200, (caller) =>
        patchSeries(caller, id, body),
      );
    },
  );
};

export default documentNumberSeriesRoutes;
