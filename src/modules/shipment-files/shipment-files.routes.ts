/**
 * @file shipment-files.routes.ts
 * @description Fastify routes for the role-aware door-to-door shipment file
 * under /api/files. Thin HTTP layer over the shipment file services: bodies
 * are parsed with the Zod schemas, domain errors map to `{ error, message }`.
 * Milestone source is never read from the request (R15): user calls are MANUAL.
 * @module @atlas/modules/shipment-files/routes
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import type { z } from "zod";
import { authMiddleware } from "../../middleware/auth.js";
import { resolveTenantFromRequest } from "../../lib/tenancy/tenancy-context.js";
import {
  OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  buildErrorResponses,
  buildParamsSchema,
  getErrorMessage,
  openApiObject,
} from "../../routes/openapi.schemas.js";
import {
  AddLinkBodySchema,
  AddMilestoneBodySchema,
  CreateFileBodySchema,
  FileDomainError,
  LinkCandidatesQuerySchema,
  ListFilesQuerySchema,
  PatchFileBodySchema,
  PatchMilestoneBodySchema,
  PatchSegmentBodySchema,
  SegmentCodeSchema,
  type FileCaller,
} from "./shipment-files.schemas.js";
import {
  addLink,
  cancelFile,
  createFile,
  findFileByShipment,
  getFile,
  listFiles,
  patchFile,
  patchSegment,
  removeLink,
} from "./shipment-files.service.js";
import { listLinkCandidates } from "./file-link-candidates.service.js";
import {
  addMilestone,
  getMilestoneHistory,
  patchMilestone,
} from "./file-milestones.service.js";

// ==== 1. HELPERS ====

const FILES_TAG = ["Shipment Files"] as const;
const ERRORS = buildErrorResponses([400, 401, 403, 404, 409, 422, 500]);
const ID_PARAMS = buildParamsSchema({ id: "Shipment file id." });

/**
 * Builds the service caller from the authenticated user, as other tenant
 * routes do. Null when the request carries no user id (m2): the outbox actor
 * must never be built with an empty id.
 */
function callerOf(request: FastifyRequest): FileCaller | null {
  const tenant = resolveTenantFromRequest(request);
  if (!tenant.userId) return null;
  return {
    userId: tenant.userId,
    companyId: tenant.organizationId,
    role: tenant.role ?? "USER",
    isSuperAdmin: Boolean(tenant.isSuperAdmin),
  };
}

/** Parses with Zod; sends 400 and returns undefined when invalid. */
function parseOrReply<S extends z.ZodType>(
  validator: S,
  value: unknown,
  reply: FastifyReply,
): z.infer<S> | undefined {
  const parsed = validator.safeParse(value ?? {});
  if (parsed.success) return parsed.data;
  void reply.code(400).send({
    error: "VALIDATION_ERROR",
    message: "Invalid request",
    details: parsed.error.issues,
  });
  return undefined;
}

/**
 * Resolves the caller (401 without a user id), runs a service call and maps
 * FileDomainError to its status and code. Any other error is logged and
 * answered with a generic 500 that never echoes the raw error text (m1).
 */
async function respond<T>(
  request: FastifyRequest,
  reply: FastifyReply,
  status: 200 | 201,
  run: (caller: FileCaller) => Promise<T>,
): Promise<FastifyReply> {
  const caller = callerOf(request);
  if (!caller) {
    return reply
      .code(401)
      .send({ error: "UNAUTHORIZED", message: "Authentication required" });
  }
  try {
    return reply.code(status).send(await run(caller));
  } catch (err: unknown) {
    if (err instanceof FileDomainError) {
      return reply
        .code(err.status)
        .send({ error: err.code, message: getErrorMessage(err) });
    }
    request.log.error({ err }, "shipment file request failed");
    return reply
      .code(500)
      .send({ error: "INTERNAL_ERROR", message: "Internal server error" });
  }
}

// ==== 2. ROUTES ====

export const shipmentFilesRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get(
    "/",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...FILES_TAG],
        summary: "List the caller's shipment files",
        querystring: openApiObject({
          status: { type: "string" },
          role: { type: "string" },
          incoterm: { type: "string" },
          q: { type: "string" },
          limit: { type: "integer" },
          offset: { type: "integer" },
        }),
        response: { 200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const query = parseOrReply(ListFilesQuerySchema, request.query, reply);
      if (!query) return reply;
      return respond(request, reply, 200, (caller) => listFiles(caller, query));
    },
  );

  fastify.post(
    "/",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...FILES_TAG],
        summary: "Create a shipment file for the caller's company",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: { 201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const body = parseOrReply(CreateFileBodySchema, request.body, reply);
      if (!body) return reply;
      return respond(request, reply, 201, (caller) => createFile(caller, body));
    },
  );

  // Static segment: Fastify's router prefers it over `/:id`.
  fastify.get(
    "/by-shipment/:shipmentId",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...FILES_TAG],
        summary: "Find the file that holds a shipment as primary or house link",
        params: buildParamsSchema({ shipmentId: "Shipment id." }),
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { shipmentId } = request.params as { shipmentId: string };
      return respond(request, reply, 200, (caller) =>
        findFileByShipment(caller, shipmentId),
      );
    },
  );

  fastify.get(
    "/:id",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...FILES_TAG],
        summary: "Retrieve a shipment file with segments, milestones and links",
        params: ID_PARAMS,
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      return respond(request, reply, 200, (caller) => getFile(caller, id));
    },
  );

  fastify.patch(
    "/:id",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...FILES_TAG],
        summary: "Update a shipment file's role, Incoterm or addresses",
        params: ID_PARAMS,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = parseOrReply(PatchFileBodySchema, request.body, reply);
      if (!body) return reply;
      return respond(request, reply, 200, (caller) =>
        patchFile(caller, id, body),
      );
    },
  );

  fastify.patch(
    "/:id/segments/:segmentCode",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...FILES_TAG],
        summary: "Update a phase segment's scope or arranging-party override",
        params: buildParamsSchema({
          id: "Shipment file id.",
          segmentCode: "Phase segment code.",
        }),
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const params = request.params as { id: string; segmentCode: string };
      const code = parseOrReply(SegmentCodeSchema, params.segmentCode, reply);
      if (!code) return reply;
      const body = parseOrReply(PatchSegmentBodySchema, request.body, reply);
      if (!body) return reply;
      return respond(request, reply, 200, (caller) =>
        patchSegment(caller, params.id, code, body),
      );
    },
  );

  fastify.post(
    "/:id/milestones",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...FILES_TAG],
        summary: "Add a milestone to a file (always a MANUAL report)",
        params: ID_PARAMS,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: { 201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = parseOrReply(AddMilestoneBodySchema, request.body, reply);
      if (!body) return reply;
      // No opts: the service defaults the source to MANUAL (R15).
      return respond(request, reply, 201, (caller) =>
        addMilestone(caller, id, body),
      );
    },
  );

  fastify.patch(
    "/:id/milestones/:milestoneId",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...FILES_TAG],
        summary:
          "Update or correct a milestone's planned, estimated or actual time",
        params: buildParamsSchema({
          id: "Shipment file id.",
          milestoneId: "Milestone id.",
        }),
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const params = request.params as { id: string; milestoneId: string };
      const body = parseOrReply(PatchMilestoneBodySchema, request.body, reply);
      if (!body) return reply;
      return respond(request, reply, 200, (caller) =>
        patchMilestone(caller, params.id, params.milestoneId, body),
      );
    },
  );

  fastify.get(
    "/:id/milestones/:milestoneId/history",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...FILES_TAG],
        summary: "Milestone corrections and estimates history",
        params: buildParamsSchema({
          id: "Shipment file id.",
          milestoneId: "Milestone id.",
        }),
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const params = request.params as { id: string; milestoneId: string };
      return respond(request, reply, 200, (caller) =>
        getMilestoneHistory(params.id, params.milestoneId, caller),
      );
    },
  );

  fastify.get(
    "/:id/link-candidates",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...FILES_TAG],
        summary: "Search records that can be linked to a shipment file",
        params: ID_PARAMS,
        querystring: openApiObject({
          type: { type: "string" },
          q: { type: "string" },
          limit: { type: "integer" },
        }),
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const query = parseOrReply(
        LinkCandidatesQuerySchema,
        request.query,
        reply,
      );
      if (!query) return reply;
      return respond(request, reply, 200, (caller) =>
        listLinkCandidates(id, query, caller),
      );
    },
  );

  fastify.post(
    "/:id/links",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...FILES_TAG],
        summary: "Link an existing record (shipment, booking, PO...) to a file",
        params: ID_PARAMS,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: { 201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = parseOrReply(AddLinkBodySchema, request.body, reply);
      if (!body) return reply;
      return respond(request, reply, 201, (caller) =>
        addLink(caller, id, body),
      );
    },
  );

  fastify.delete(
    "/:id/links/:linkId",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...FILES_TAG],
        summary: "Remove a link from a file",
        params: buildParamsSchema({
          id: "Shipment file id.",
          linkId: "File link id.",
        }),
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const params = request.params as { id: string; linkId: string };
      return respond(request, reply, 200, (caller) =>
        removeLink(caller, params.id, params.linkId),
      );
    },
  );

  fastify.post(
    "/:id/cancel",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...FILES_TAG],
        summary: "Cancel a shipment file",
        params: ID_PARAMS,
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      return respond(request, reply, 200, (caller) => cancelFile(caller, id));
    },
  );
};

export default shipmentFilesRoutes;
