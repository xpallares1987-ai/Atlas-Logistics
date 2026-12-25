/**
 * @file transport-documents.routes.ts
 * @description Fastify routes for the transport documents of a shipment file
 * under /api/files/:id/documents: register or draft, patch, issue preview,
 * issue, amend, release, void, the PDF, and the eBL title actions (read,
 * endorse, surrender with its step-up options, verify). Registered by src/routes/index.ts
 * under the /api/files prefix. The documents themselves are listed by the file
 * aggregate (GET /api/files/:id).
 * @module @atlas/modules/shipment-files/transport-documents-routes
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import type { FastifyPluginAsync } from "fastify";
import { safeFilenameStem } from "../../lib/content-disposition.js";
import { authMiddleware } from "../../middleware/auth.js";
import {
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  buildParamsSchema,
} from "../../routes/openapi.schemas.js";
import {
  AmendDocumentBodySchema,
  CreateDocumentBodySchema,
  EndorseEblBodySchema,
  PatchDocumentBodySchema,
  ReleaseDocumentBodySchema,
  SurrenderEblBodySchema,
  VoidDocumentBodySchema,
} from "./shipment-files.schemas.js";
import {
  ERRORS,
  FILES_TAG,
  ID_PARAMS,
  parseOrReply,
  respond,
} from "./shipment-files.route-helpers.js";
import {
  amendDocument,
  issueDocument,
  previewIssueNumber,
  releaseDocument,
  voidDocument,
} from "./transport-document-lifecycle.service.js";
import {
  endorseEbl,
  getEbl,
  surrenderEbl,
  surrenderEblOptions,
  verifyEbl,
} from "./transport-document-ebl-actions.service.js";
import { readDocumentPdf } from "./transport-document-pdf.js";
import {
  createDocument,
  patchDocument,
} from "./transport-documents.service.js";

// ==== 1. SCHEMAS ====

const DOC_PARAMS = buildParamsSchema({
  id: "Shipment file id.",
  docId: "Transport document id.",
});

type DocParams = { id: string; docId: string };

// ==== 2. ROUTES ====

export const transportDocumentsRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.post(
    "/:id/documents",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...FILES_TAG],
        summary: "Register a transport document or draft one Atlas will issue",
        params: ID_PARAMS,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: { 201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = parseOrReply(CreateDocumentBodySchema, request.body, reply);
      if (!body) return reply;
      return respond(request, reply, 201, (caller) =>
        createDocument(caller, id, body),
      );
    },
  );

  fastify.patch(
    "/:id/documents/:docId",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...FILES_TAG],
        summary: "Update a draft or a registered transport document",
        params: DOC_PARAMS,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id, docId } = request.params as DocParams;
      const body = parseOrReply(PatchDocumentBodySchema, request.body, reply);
      if (!body) return reply;
      return respond(request, reply, 200, (caller) =>
        patchDocument(caller, id, docId, body),
      );
    },
  );

  /**
   * The number an issue would take now, for the confirmation dialog. Writes
   * nothing. It does not look past numbers already held by air waybills, so
   * the issue may use a later number than the one shown.
   */
  fastify.get(
    "/:id/documents/:docId/issue-preview",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...FILES_TAG],
        summary: "Preview the number the next issue of a draft would take",
        params: DOC_PARAMS,
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id, docId } = request.params as DocParams;
      return respond(request, reply, 200, (caller) =>
        previewIssueNumber(caller, id, docId),
      );
    },
  );

  fastify.post(
    "/:id/documents/:docId/issue",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...FILES_TAG],
        summary: "Issue a draft: give it a number and seal its PDF",
        params: DOC_PARAMS,
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id, docId } = request.params as DocParams;
      return respond(request, reply, 200, (caller) =>
        issueDocument(caller, id, docId),
      );
    },
  );

  // No `body` schema, as on release: the body is optional.
  fastify.post(
    "/:id/documents/:docId/amend",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...FILES_TAG],
        summary: "Amend an issued document and seal its next revision",
        params: DOC_PARAMS,
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id, docId } = request.params as DocParams;
      const body = parseOrReply(AmendDocumentBodySchema, request.body, reply);
      if (!body) return reply;
      return respond(request, reply, 200, (caller) =>
        amendDocument(caller, id, docId, body),
      );
    },
  );

  // The body is optional, so Zod validates it and no body shape is declared.
  fastify.post(
    "/:id/documents/:docId/release",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...FILES_TAG],
        summary: "Release an issued transport document",
        params: DOC_PARAMS,
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id, docId } = request.params as DocParams;
      const body = parseOrReply(ReleaseDocumentBodySchema, request.body, reply);
      if (!body) return reply;
      return respond(request, reply, 200, (caller) =>
        releaseDocument(caller, id, docId, body),
      );
    },
  );

  fastify.post(
    "/:id/documents/:docId/void",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...FILES_TAG],
        summary: "Void a transport document, with a reason",
        params: DOC_PARAMS,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id, docId } = request.params as DocParams;
      const body = parseOrReply(VoidDocumentBodySchema, request.body, reply);
      if (!body) return reply;
      return respond(request, reply, 200, (caller) =>
        voidDocument(caller, id, docId, body),
      );
    },
  );

  fastify.get(
    "/:id/documents/:docId/pdf",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...FILES_TAG],
        summary: "PDF of a transport document Atlas issued",
        params: DOC_PARAMS,
        response: { 200: { type: "string", format: "binary" }, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id, docId } = request.params as DocParams;
      return respond(request, reply, 200, async (caller) => {
        const { bytes, number } = await readDocumentPdf(caller, id, docId);
        // The number can carry any character (series prefix), so it is
        // sanitized before it reaches the header.
        reply.header("Content-Type", "application/pdf");
        reply.header(
          "Content-Disposition",
          `inline; filename="${safeFilenameStem(number)}.pdf"`,
        );
        return bytes;
      });
    },
  );

  // ---- eBL title (D1, D2) ----

  fastify.get(
    "/:id/documents/:docId/ebl",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...FILES_TAG],
        summary:
          "eBL record of a transport document, its blocks and chain check",
        params: DOC_PARAMS,
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id, docId } = request.params as DocParams;
      return respond(request, reply, 200, (caller) =>
        getEbl(caller, id, docId),
      );
    },
  );

  fastify.post(
    "/:id/documents/:docId/ebl/endorse",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...FILES_TAG],
        summary: "Endorse the eBL title of a document to a new holder",
        params: DOC_PARAMS,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id, docId } = request.params as DocParams;
      const body = parseOrReply(EndorseEblBodySchema, request.body, reply);
      if (!body) return reply;
      return respond(request, reply, 200, (caller) =>
        endorseEbl(caller, id, docId, body),
      );
    },
  );

  fastify.post(
    "/:id/documents/:docId/ebl/surrender/options",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...FILES_TAG],
        summary: "WebAuthn step-up options for surrendering an eBL",
        params: DOC_PARAMS,
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id, docId } = request.params as DocParams;
      return respond(request, reply, 200, (caller) =>
        surrenderEblOptions(caller, id, docId, request.hostname),
      );
    },
  );

  fastify.post(
    "/:id/documents/:docId/ebl/surrender",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...FILES_TAG],
        summary: "Surrender an eBL to the carrier and release its document",
        params: DOC_PARAMS,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id, docId } = request.params as DocParams;
      const body = parseOrReply(SurrenderEblBodySchema, request.body, reply);
      if (!body) return reply;
      return respond(request, reply, 200, (caller) =>
        surrenderEbl(caller, id, docId, body, request.hostname),
      );
    },
  );

  fastify.post(
    "/:id/documents/:docId/ebl/verify",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...FILES_TAG],
        summary: "Verify the hash chain of a document's eBL record",
        params: DOC_PARAMS,
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const { id, docId } = request.params as DocParams;
      return respond(request, reply, 200, (caller) =>
        verifyEbl(caller, id, docId),
      );
    },
  );
};

export default transportDocumentsRoutes;
