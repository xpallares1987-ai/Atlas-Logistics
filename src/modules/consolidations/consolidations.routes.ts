/**
 * @file consolidations.routes.ts
 * @description Routes of consolidations (ADR 0092, delivery 4): create, list,
 * read, patch, the registered master document, and members (join, leave,
 * candidates). Registered by
 * src/routes/index.ts under the /api/consolidations prefix; the central tenant
 * guard answers 403 for another company's consolidation id.
 * @module @atlas/modules/consolidations/routes
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import type { FastifyPluginAsync } from "fastify";
import { authMiddleware } from "../../middleware/auth.js";
import {
  OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  buildParamsSchema,
} from "../../routes/openapi.schemas.js";
import {
  ERRORS,
  parseOrReply,
  respond,
} from "../shipment-files/shipment-files.route-helpers.js";
import {
  joinConsolidation,
  leaveConsolidation,
  listMemberCandidates,
} from "./consolidation-members.service.js";
import {
  patchConsolidationMilestone,
  recordConsolidationMilestone,
} from "./consolidation-milestones.service.js";
import {
  patchMasterDocument,
  registerMasterDocument,
} from "./consolidation-master-document.service.js";
import {
  CreateConsolidationBodySchema,
  JoinConsolidationBodySchema,
  ListConsolidationsQuerySchema,
  MemberCandidatesQuerySchema,
  MasterDocumentBodySchema,
  PatchConsolidationBodySchema,
  PatchConsolidationMilestoneBodySchema,
  PatchMasterDocumentBodySchema,
  RecordConsolidationMilestoneBodySchema,
} from "./consolidations.schemas.js";
import {
  createConsolidation,
  getConsolidation,
  listConsolidations,
  patchConsolidation,
} from "./consolidations.service.js";

// ==== 1. SHARED SCHEMA PARTS ====

const TAGS = ["Consolidations"];
const ID_PARAMS = buildParamsSchema({ id: "Consolidation id." });
const DOC_PARAMS = buildParamsSchema({
  id: "Consolidation id.",
  docId: "Master transport document id.",
});
const MEMBER_PARAMS = buildParamsSchema({
  id: "Consolidation id.",
  memberId: "Consolidation member id.",
});
const MILESTONE_PARAMS = buildParamsSchema({
  id: "Consolidation id.",
  milestoneId: "Consolidation milestone id.",
});

// ==== 2. ROUTES ====

export const consolidationsRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.post(
    "/",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: TAGS,
        summary: "Create a consolidation with its shared leg",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: { 201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const body = parseOrReply(
        CreateConsolidationBodySchema,
        request.body,
        reply,
      );
      if (!body) return reply;
      return respond(request, reply, 201, (caller) =>
        createConsolidation(caller, body),
      );
    },
  );

  fastify.get(
    "/",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: TAGS,
        summary: "List the caller's consolidations by type, status or number",
        response: { 200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const query = parseOrReply(
        ListConsolidationsQuerySchema,
        request.query,
        reply,
      );
      if (!query) return reply;
      return respond(request, reply, 200, (caller) =>
        listConsolidations(caller, query),
      );
    },
  );

  fastify.get(
    "/:id",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: TAGS,
        summary: "Read a consolidation with its members and master document",
        params: ID_PARAMS,
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      return respond(request, reply, 200, (caller) =>
        getConsolidation(caller, id),
      );
    },
  );

  fastify.patch(
    "/:id",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: TAGS,
        summary: "Change the shared leg or the status of a consolidation",
        params: ID_PARAMS,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = parseOrReply(
        PatchConsolidationBodySchema,
        request.body,
        reply,
      );
      if (!body) return reply;
      return respond(request, reply, 200, (caller) =>
        patchConsolidation(caller, id, body),
      );
    },
  );

  fastify.post(
    "/:id/master-document",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: TAGS,
        summary: "Register the master document a carrier issued",
        params: ID_PARAMS,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: { 201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = parseOrReply(MasterDocumentBodySchema, request.body, reply);
      if (!body) return reply;
      return respond(request, reply, 201, (caller) =>
        registerMasterDocument(caller, id, body),
      );
    },
  );

  fastify.patch(
    "/:id/master-document/:docId",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: TAGS,
        summary: "Correct, release or void the master document",
        params: DOC_PARAMS,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id, docId } = request.params as { id: string; docId: string };
      const body = parseOrReply(
        PatchMasterDocumentBodySchema,
        request.body,
        reply,
      );
      if (!body) return reply;
      return respond(request, reply, 200, (caller) =>
        patchMasterDocument(caller, id, docId, body),
      );
    },
  );
  fastify.post(
    "/:id/members",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: TAGS,
        summary: "Join a file to a consolidation with one of its legs",
        params: ID_PARAMS,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: { 201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = parseOrReply(
        JoinConsolidationBodySchema,
        request.body,
        reply,
      );
      if (!body) return reply;
      return respond(request, reply, 201, (caller) =>
        joinConsolidation(caller, id, body),
      );
    },
  );

  fastify.delete(
    "/:id/members/:memberId",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: TAGS,
        summary: "Remove a member and unlock its leg",
        params: MEMBER_PARAMS,
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id, memberId } = request.params as {
        id: string;
        memberId: string;
      };
      return respond(request, reply, 200, (caller) =>
        leaveConsolidation(caller, id, memberId),
      );
    },
  );

  fastify.post(
    "/:id/milestones",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: TAGS,
        summary: "Record a shared-leg milestone and propagate it to members",
        params: ID_PARAMS,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: { 201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = parseOrReply(
        RecordConsolidationMilestoneBodySchema,
        request.body,
        reply,
      );
      if (!body) return reply;
      return respond(request, reply, 201, (caller) =>
        recordConsolidationMilestone(caller, id, body),
      );
    },
  );

  fastify.patch(
    "/:id/milestones/:milestoneId",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: TAGS,
        summary: "Patch a shared-leg milestone and propagate it to members",
        params: MILESTONE_PARAMS,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id, milestoneId } = request.params as {
        id: string;
        milestoneId: string;
      };
      const body = parseOrReply(
        PatchConsolidationMilestoneBodySchema,
        request.body,
        reply,
      );
      if (!body) return reply;
      return respond(request, reply, 200, (caller) =>
        patchConsolidationMilestone(caller, id, milestoneId, body),
      );
    },
  );

  fastify.get(
    "/:id/member-candidates",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: TAGS,
        summary: "List the files that could join a consolidation",
        params: ID_PARAMS,
        response: { 200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const query = parseOrReply(
        MemberCandidatesQuerySchema,
        request.query,
        reply,
      );
      if (!query) return reply;
      return respond(request, reply, 200, (caller) =>
        listMemberCandidates(caller, id, query.q),
      );
    },
  );
};

export default consolidationsRoutes;
