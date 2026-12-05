/**
 * @file trade-consolidation.routes.ts
 * @description SCM v1 kernel: Consolidations, shipment documents and customs cases (slice 5).
 * Registered only by the scm-v1 plugin (../scm-v1.routes.ts), whose preHandler
 * refuses tenant-bound callers; do not register this module on its own.
 * @module @atlas/routes/scm-v1/trade-consolidation
 */

import type { FastifyInstance } from "fastify";
import { actorFromRequest as extractActorFromRequest } from "../../lib/request-actor.js";
import {
  createConsolidation,
  addShipmentToConsolidation,
  lockOrCloseConsolidation,
  listConsolidations,
  generateOrUploadDocumentVersion,
  reviewAndApproveDocument,
  issueDocument,
  getDocumentsForShipment,
  createAndSubmitCustomsCase,
  placeCustomsInspectionHold,
  clearCustomsHoldAndRelease,
  getCustomsCasesForShipment,
} from "../../scm/contexts/trade-consolidation/trade-consolidation.context.js";
import {
  OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  OPENAPI_ID_PARAMS_SCHEMA,
  buildParamSchema,
} from "../openapi.schemas.js";
import { SCM_ERROR_RESPONSES, SCM_TAG, handleDomainError } from "./shared.js";

export function registerScmV1TradeConsolidationRoutes(
  fastify: FastifyInstance,
): void {
  // ==========================================================================
  // 09, 14 & 15. SLICE 5 ENDPOINTS — CONSOLIDATION, DOCUMENTS & CUSTOMS
  // ==========================================================================
  fastify.get(
    "/consolidations",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "List LCL/FCL shipment consolidations",
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (_request, reply) => {
      try {
        const list = await listConsolidations();
        return reply.send(list);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.post(
    "/consolidations",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Create a new freight consolidation group",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const actor = extractActorFromRequest(request);
        const body =
          (request.body as Parameters<typeof createConsolidation>[0]) || {};
        const cns = await createConsolidation(body, actor);
        return reply.code(201).send(cns);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.post(
    "/consolidations/:id/members",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Add a house shipment to a freight consolidation",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const actor = extractActorFromRequest(request);
        const { id } = request.params as { id: string };
        const body =
          (request.body as Omit<
            Parameters<typeof addShipmentToConsolidation>[0],
            "consolidationId"
          >) || {};
        const cns = await addShipmentToConsolidation(
          {
            ...body,
            consolidationId: id,
          },
          actor,
        );
        return reply.send(cns);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.post(
    "/consolidations/:id/lock",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Lock or close a freight consolidation manifest",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const actor = extractActorFromRequest(request);
        const { id } = request.params as { id: string };
        const body =
          (request.body as {
            targetStatus?: "LOCKED_MANIFEST" | "CLOSED";
          }) || {};
        const cns = await lockOrCloseConsolidation(
          {
            consolidationId: id,
            targetStatus: body.targetStatus || "LOCKED_MANIFEST",
          },
          actor,
        );
        return reply.send(cns);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.get(
    "/shipments/:id/documents",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "List SCM trade documents attached to a shipment",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const { id } = request.params as { id: string };
        const docs = await getDocumentsForShipment(id);
        return reply.send(docs);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.post(
    "/shipments/:id/documents",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Generate or upload a new shipment trade document version",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const actor = extractActorFromRequest(request);
        const { id } = request.params as { id: string };
        const body =
          (request.body as Omit<
            Parameters<typeof generateOrUploadDocumentVersion>[0],
            "shipmentId"
          >) || {};
        const doc = await generateOrUploadDocumentVersion(
          {
            ...body,
            shipmentId: id,
          },
          actor,
        );
        return reply.code(201).send(doc);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.post(
    "/documents/:documentId/approve",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Review and approve an SCM shipment document",
        params: buildParamSchema("documentId", "SCM document identifier."),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const actor = extractActorFromRequest(request);
        const { documentId } = request.params as { documentId: string };
        const body =
          (request.body as {
            decision?: "APPROVED" | "REJECTED";
            comments?: string;
          }) || {};
        const doc = await reviewAndApproveDocument(
          {
            documentId,
            decision: body.decision || "APPROVED",
            comments: body.comments,
          },
          actor,
        );
        return reply.send(doc);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.post(
    "/documents/:documentId/issue",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Officially issue an approved SCM shipment document",
        params: buildParamSchema("documentId", "SCM document identifier."),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const actor = extractActorFromRequest(request);
        const { documentId } = request.params as { documentId: string };
        const doc = await issueDocument(documentId, actor);
        return reply.send(doc);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.get(
    "/shipments/:id/customs",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "List customs clearance cases for an SCM shipment",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const { id } = request.params as { id: string };
        const cases = await getCustomsCasesForShipment(id);
        return reply.send(cases);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.post(
    "/shipments/:id/customs",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Create and submit a customs clearance case for a shipment",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const actor = extractActorFromRequest(request);
        const { id } = request.params as { id: string };
        const body =
          (request.body as Omit<
            Parameters<typeof createAndSubmitCustomsCase>[0],
            "shipmentId"
          >) || {};
        const ccase = await createAndSubmitCustomsCase(
          {
            ...body,
            shipmentId: id,
          },
          actor,
        );
        return reply.code(201).send(ccase);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.post(
    "/customs/:customsCaseId/hold",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Place an official customs inspection hold on a case",
        params: buildParamSchema("customsCaseId", "Customs case identifier."),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const actor = extractActorFromRequest(request);
        const { customsCaseId } = request.params as { customsCaseId: string };
        const body =
          (request.body as {
            channel?: Parameters<
              typeof placeCustomsInspectionHold
            >[0]["channel"];
            reasonCode?: string;
            authorityNotes?: string;
          }) || {};
        const ccase = await placeCustomsInspectionHold(
          {
            customsCaseId,
            channel: body.channel || "ORANGE",
            reasonCode: body.reasonCode || "DOC_INSPECTION",
            authorityNotes:
              body.authorityNotes ||
              "Documentary requirement for certificate of origin and commercial invoice",
          },
          actor,
        );
        return reply.send(ccase);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.post(
    "/customs/:customsCaseId/release",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Clear customs hold and authorize cargo release",
        params: buildParamSchema("customsCaseId", "Customs case identifier."),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const actor = extractActorFromRequest(request);
        const { customsCaseId } = request.params as { customsCaseId: string };
        const body =
          (request.body as {
            clearOpenHolds?: boolean;
            resolutionNotes?: string;
          }) || {};
        const ccase = await clearCustomsHoldAndRelease(
          {
            customsCaseId,
            clearOpenHolds: body.clearOpenHolds ?? true,
            resolutionNotes: body.resolutionNotes,
          },
          actor,
        );
        return reply.send(ccase);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );
}
