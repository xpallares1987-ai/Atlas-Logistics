/**
 * @file file-legs.routes.ts
 * @description Fastify routes for the transport legs of a shipment file under
 * /api/files/:id/legs: the one-time proposal from linked records, bulk save,
 * add, patch, reorder and delete. Registered by src/routes/index.ts under the
 * /api/files prefix. Leg milestones use the file milestone routes.
 * @module @atlas/modules/shipment-files/legs-routes
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import type { FastifyPluginAsync } from "fastify";
import { authMiddleware } from "../../middleware/auth.js";
import {
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  buildParamsSchema,
} from "../../routes/openapi.schemas.js";
import {
  BulkLegsBodySchema,
  LegBodySchema,
  PatchLegBodySchema,
  ReorderLegsBodySchema,
} from "./shipment-files.schemas.js";
import {
  ERRORS,
  FILES_TAG,
  ID_PARAMS,
  parseOrReply,
  respond,
} from "./shipment-files.route-helpers.js";
import {
  addLeg,
  deleteLeg,
  patchLeg,
  reorderLegs,
} from "./file-legs.service.js";
import { bulkAddLegs, proposeLegs } from "./file-leg-proposal.service.js";

// ==== 1. SCHEMAS ====

const LEG_PARAMS = buildParamsSchema({
  id: "Shipment file id.",
  legId: "Transport leg id.",
});

// ==== 2. ROUTES ====

export const fileLegsRoutes: FastifyPluginAsync = async (fastify) => {
  // Static segments (`proposal`, `bulk`, `order`) win over `:legId`.
  fastify.get(
    "/:id/legs/proposal",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...FILES_TAG],
        summary: "Propose transport legs from the file's linked records",
        params: ID_PARAMS,
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      return respond(request, reply, 200, (caller) => proposeLegs(caller, id));
    },
  );

  fastify.post(
    "/:id/legs/bulk",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...FILES_TAG],
        summary: "Save several transport legs at once (all or nothing)",
        params: ID_PARAMS,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: { 201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = parseOrReply(BulkLegsBodySchema, request.body, reply);
      if (!body) return reply;
      return respond(request, reply, 201, (caller) =>
        bulkAddLegs(caller, id, body),
      );
    },
  );

  fastify.put(
    "/:id/legs/order",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...FILES_TAG],
        summary: "Reorder the transport legs of a file",
        params: ID_PARAMS,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = parseOrReply(ReorderLegsBodySchema, request.body, reply);
      if (!body) return reply;
      return respond(request, reply, 200, (caller) =>
        reorderLegs(caller, id, body.legIds),
      );
    },
  );

  fastify.post(
    "/:id/legs",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...FILES_TAG],
        summary: "Add a transport leg to a file",
        params: ID_PARAMS,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: { 201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = parseOrReply(LegBodySchema, request.body, reply);
      if (!body) return reply;
      return respond(request, reply, 201, (caller) => addLeg(caller, id, body));
    },
  );

  fastify.patch(
    "/:id/legs/:legId",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...FILES_TAG],
        summary: "Update a transport leg",
        params: LEG_PARAMS,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const params = request.params as { id: string; legId: string };
      const body = parseOrReply(PatchLegBodySchema, request.body, reply);
      if (!body) return reply;
      return respond(request, reply, 200, (caller) =>
        patchLeg(caller, params.id, params.legId, body),
      );
    },
  );

  fastify.delete(
    "/:id/legs/:legId",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...FILES_TAG],
        summary: "Delete a transport leg and its milestones",
        params: LEG_PARAMS,
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const params = request.params as { id: string; legId: string };
      return respond(request, reply, 200, (caller) =>
        deleteLeg(caller, params.id, params.legId),
      );
    },
  );
};

export default fileLegsRoutes;
