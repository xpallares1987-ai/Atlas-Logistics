/**
 * @file document-number-series.routes.ts
 * @description ADMIN routes that list the document number series and create or
 * change their prefix or padding. Registered by src/routes/index.ts under the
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
import {
  ListSeriesQuerySchema,
  PatchSeriesBodySchema,
  PutSeriesBodySchema,
} from "./shipment-files.schemas.js";
import {
  ERRORS,
  FILES_TAG,
  parseOrReply,
  respond,
} from "./shipment-files.route-helpers.js";
import {
  listSeries,
  patchSeries,
  upsertSeries,
} from "./document-number-series.service.js";

export const documentNumberSeriesRoutes: FastifyPluginAsync = async (
  fastify,
) => {
  fastify.get(
    "/",
    {
      preHandler: [authMiddleware, requireRole(["ADMIN"])],
      schema: {
        tags: [...FILES_TAG],
        summary: "List document number series, optionally of one company",
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const query = parseOrReply(ListSeriesQuerySchema, request.query, reply);
      if (!query) return reply;
      return respond(request, reply, 200, (caller) =>
        listSeries(caller, query),
      );
    },
  );

  fastify.put(
    "/",
    {
      preHandler: [authMiddleware, requireRole(["ADMIN"])],
      schema: {
        tags: [...FILES_TAG],
        summary:
          "Create or change the number series of a company, type and year",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const body = parseOrReply(PutSeriesBodySchema, request.body, reply);
      if (!body) return reply;
      return respond(request, reply, 200, (caller) =>
        upsertSeries(caller, body),
      );
    },
  );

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
