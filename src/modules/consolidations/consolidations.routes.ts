/**
 * @file consolidations.routes.ts
 * @description Routes of consolidations (ADR 0092, delivery 4): create, list,
 * read, patch, the registered master document, members (join, leave, cargo,
 * candidates) and, since delivery 5, capacity units, master cost lines and
 * their shares. Registered by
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
  addCapacityUnit,
  listContainerTypes,
  patchCapacityUnit,
  removeCapacityUnit,
} from "./capacity.service.js";
import {
  addMasterCost,
  getAllocations,
  patchMasterCost,
  removeMasterCost,
} from "./master-costs.service.js";
import {
  joinConsolidation,
  leaveConsolidation,
  listMemberCandidates,
  patchMemberCargo,
} from "./consolidation-members.service.js";
import {
  patchConsolidationMilestone,
  recordConsolidationMilestone,
} from "./milestones.service.js";
import {
  patchMasterDocument,
  registerMasterDocument,
} from "./master-document.service.js";
import {
  CreateCapacityUnitBodySchema,
  CreateConsolidationBodySchema,
  CreateMasterCostBodySchema,
  JoinConsolidationBodySchema,
  ListConsolidationsQuerySchema,
  MemberCandidatesQuerySchema,
  MasterDocumentBodySchema,
  PatchConsolidationBodySchema,
  PatchConsolidationMilestoneBodySchema,
  PatchCapacityUnitBodySchema,
  PatchMasterCostBodySchema,
  PatchMasterDocumentBodySchema,
  PatchMemberBodySchema,
  RemoveCapacityUnitBodySchema,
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

const UNIT_PARAMS = buildParamsSchema({
  id: "Consolidation id.",
  unitId: "Capacity unit id.",
});

const COST_PARAMS = buildParamsSchema({
  id: "Consolidation id.",
  costId: "Master cost line id.",
});

// ==== 2. ROUTES ====

export const consolidationsRoutes: FastifyPluginAsync = async (fastify) => {
  // Static, so the tenant guard's `/:id` rule does not apply to it.
  fastify.get(
    "/container-types",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: TAGS,
        summary: "List the container types a capacity unit can be",
        response: { 200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) =>
      respond(request, reply, 200, () => listContainerTypes()),
  );

  fastify.post(
    "/:id/capacity-units",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: TAGS,
        summary: "Add a loading unit to a consolidation's capacity",
        params: ID_PARAMS,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: { 201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = parseOrReply(
        CreateCapacityUnitBodySchema,
        request.body,
        reply,
      );
      if (!body) return reply;
      return respond(request, reply, 201, (caller) =>
        addCapacityUnit(caller, id, body),
      );
    },
  );

  fastify.patch(
    "/:id/capacity-units/:unitId",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: TAGS,
        summary: "Change a loading unit",
        params: UNIT_PARAMS,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id, unitId } = request.params as { id: string; unitId: string };
      const body = parseOrReply(
        PatchCapacityUnitBodySchema,
        request.body,
        reply,
      );
      if (!body) return reply;
      return respond(request, reply, 200, (caller) =>
        patchCapacityUnit(caller, id, unitId, body),
      );
    },
  );

  fastify.delete(
    "/:id/capacity-units/:unitId",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: TAGS,
        summary: "Remove a loading unit",
        params: UNIT_PARAMS,
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id, unitId } = request.params as { id: string; unitId: string };
      // The force fields travel in the JSON body, which may be absent.
      const body = parseOrReply(
        RemoveCapacityUnitBodySchema,
        request.body ?? {},
        reply,
      );
      if (!body) return reply;
      return respond(request, reply, 200, (caller) =>
        removeCapacityUnit(caller, id, unitId, body),
      );
    },
  );

  fastify.post(
    "/:id/master-costs",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: TAGS,
        summary: "Add a master cost line and split it over the members",
        params: ID_PARAMS,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: { 201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = parseOrReply(
        CreateMasterCostBodySchema,
        request.body,
        reply,
      );
      if (!body) return reply;
      return respond(request, reply, 201, (caller) =>
        addMasterCost(caller, id, body),
      );
    },
  );

  fastify.patch(
    "/:id/master-costs/:costId",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: TAGS,
        summary: "Change a master cost line and recalculate the shares",
        params: COST_PARAMS,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id, costId } = request.params as { id: string; costId: string };
      const body = parseOrReply(PatchMasterCostBodySchema, request.body, reply);
      if (!body) return reply;
      return respond(request, reply, 200, (caller) =>
        patchMasterCost(caller, id, costId, body),
      );
    },
  );

  fastify.delete(
    "/:id/master-costs/:costId",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: TAGS,
        summary: "Remove a master cost line and its shares",
        params: COST_PARAMS,
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id, costId } = request.params as { id: string; costId: string };
      return respond(request, reply, 200, (caller) =>
        removeMasterCost(caller, id, costId),
      );
    },
  );

  fastify.get(
    "/:id/allocations",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: TAGS,
        summary: "List the active cost shares per line and member",
        params: ID_PARAMS,
        response: { 200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      return respond(request, reply, 200, (caller) =>
        getAllocations(caller, id),
      );
    },
  );

  fastify.patch(
    "/:id/members/:memberId",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: TAGS,
        summary: "Change a member's cargo figures",
        params: MEMBER_PARAMS,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id, memberId } = request.params as {
        id: string;
        memberId: string;
      };
      const body = parseOrReply(PatchMemberBodySchema, request.body, reply);
      if (!body) return reply;
      return respond(request, reply, 200, (caller) =>
        patchMemberCargo(caller, id, memberId, body),
      );
    },
  );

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
