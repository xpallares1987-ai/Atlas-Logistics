/**
 * @file einvoicing.routes.ts
 * @description Routes of the e-invoicing profile (roadmap phase 1): read the company's applicability and obligations, and write its inputs. Registered under /api/einvoicing.
 * @module @atlas/modules/einvoicing/routes
 * @see docs/superpowers/specs/2026-12-26-b2b-einvoicing-phase-1-scope-design.md
 */
import type { FastifyPluginAsync } from "fastify";
import { authMiddleware, requireRole } from "../../middleware/auth.js";
import { OPENAPI_FLEXIBLE_OBJECT_SCHEMA } from "../../routes/openapi.schemas.js";
import {
  ERRORS,
  parseOrReply,
  respond,
} from "../shipment-files/shipment-files.route-helpers.js";
import {
  evaluateCallerInvoiceScope,
  getEinvoicingProfile,
  putEinvoicingProfile,
} from "./einvoicing-profile.service.js";
import {
  EvaluateInvoiceScopeBodySchema,
  GenerateEinvoiceBodySchema,
  IngestEinvoiceBodySchema,
  IngestStatusMessageBodySchema,
  ListOutboxQuerySchema,
  PutEinvoicingProfileBodySchema,
  RecordStatusEventBodySchema,
  ValidateEinvoiceBodySchema,
} from "./einvoicing.schemas.js";
import {
  EinvoicingStatusError,
  getDocumentStatus,
  ingestInboundStatusMessage,
  recordStatusTransition,
} from "./status/status.service.js";
import {
  EinvoicingOutboxError,
  enqueueInvoiceIssuance,
  getDocumentReconciliation,
  listOutboxEntries,
} from "./channel/issuance-outbox.service.js";
import {
  downloadVerifiedDocument,
  EinvoicingDocumentError,
  generateAndArchiveOutboundDocument,
  ingestInboundUblDocument,
} from "./formats/document-archive.service.js";
import { validateEn16931 } from "./formats/en16931-validator.js";
import { parseUblXml } from "./formats/ubl-parser.js";

// ==== 1. ROUTES ====

const TAGS = ["E-invoicing"];

export const einvoicingRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get(
    "/profile",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: TAGS,
        summary:
          "Read the caller company's e-invoicing profile, its applicability and the obligations in force today",
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) =>
      respond(request, reply, 200, (caller) => getEinvoicingProfile(caller)),
  );

  fastify.put(
    "/profile",
    {
      preHandler: [authMiddleware, requireRole(["COMPLIANCE", "OPERATIONS"])],
      schema: {
        tags: TAGS,
        summary:
          "Set the caller company's prior-year VAT turnover and entity kind; null clears a field",
        body: {
          type: "object",
          additionalProperties: false,
          properties: {
            priorYearVatTurnoverEur: {
              anyOf: [{ type: "number" }, { type: "null" }],
            },
            entityKind: {
              anyOf: [
                {
                  type: "string",
                  enum: ["LEGAL_ENTITY", "INDIVIDUAL", "INCOME_ATTRIBUTION"],
                },
                { type: "null" },
              ],
            },
            channelMode: {
              anyOf: [
                {
                  type: "string",
                  enum: ["SPFE", "PRIVATE_PLATFORM", "BOTH"],
                },
                { type: "null" },
              ],
            },
          },
          required: ["priorYearVatTurnoverEur", "entityKind"],
        },
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const body = parseOrReply(
        PutEinvoicingProfileBodySchema,
        request.body,
        reply,
      );
      if (!body) return reply;
      return respond(request, reply, 200, (caller) =>
        putEinvoicingProfile(caller, body),
      );
    },
  );

  fastify.post(
    "/scope/evaluate",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: TAGS,
        summary:
          "Evaluate whether mandatory B2B e-invoicing applies to a specific invoice (recipient establishment and RD 238/2026 arts. 3-4 exemptions)",
        body: {
          type: "object",
          additionalProperties: false,
          required: ["recipient"],
          properties: {
            recipient: {
              type: "object",
              additionalProperties: false,
              required: ["isBusiness", "establishmentCountry"],
              properties: {
                isBusiness: { type: "boolean" },
                establishmentCountry: { type: "string" },
                hasPermanentEstablishmentInSpain: { type: "boolean" },
              },
            },
            context: {
              type: "object",
              additionalProperties: false,
              properties: {
                isSimplifiedInvoice: { type: "boolean" },
                explicitExemptionCode: {
                  anyOf: [
                    {
                      type: "string",
                      enum: [
                        "NON_B2B_OPERATION",
                        "RECIPIENT_NOT_ESTABLISHED_ES",
                        "SIMPLIFIED_INVOICE",
                        "VOLUNTARY_EXEMPT_ART_4",
                      ],
                    },
                    { type: "null" },
                  ],
                },
              },
            },
            invoiceDate: { type: "string" },
          },
        },
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const body = parseOrReply(
        EvaluateInvoiceScopeBodySchema,
        request.body,
        reply,
      );
      if (!body) return reply;
      return respond(request, reply, 200, (caller) =>
        evaluateCallerInvoiceScope(caller, body),
      );
    },
  );

  fastify.post(
    "/documents/validate",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: TAGS,
        summary:
          "Validate a UBL 2.1 XML string or canonical EN 16931 invoice payload without persisting",
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const body = parseOrReply(
        ValidateEinvoiceBodySchema,
        request.body,
        reply,
      );
      if (!body) return reply;
      if (body.xml !== undefined) {
        const parsed = parseUblXml(body.xml);
        if (!parsed.ok) {
          return reply.status(200).send({
            valid: false,
            stage: "PARSE",
            issues: parsed.errors,
          });
        }
        return reply.status(200).send({
          ...validateEn16931(parsed.doc),
          stage: "VALIDATE",
        });
      }
      return reply.status(200).send({
        ...validateEn16931(body.invoice!),
        stage: "VALIDATE",
      });
    },
  );

  fastify.post(
    "/documents/generate",
    {
      preHandler: [
        authMiddleware,
        requireRole(["COMPLIANCE", "OPERATIONS", "ACCOUNTING"]),
      ],
      schema: {
        tags: TAGS,
        summary:
          "Generate, validate (blocking on error), and archive an outbound UBL 2.1 invoice document",
        response: { 201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const body = parseOrReply(
        GenerateEinvoiceBodySchema,
        request.body,
        reply,
      );
      if (!body) return reply;
      const user = request.user as { id: string; companyId: string };
      try {
        const created = await generateAndArchiveOutboundDocument(
          { userId: user.id, companyId: user.companyId },
          body.invoice,
          {
            invoiceId: body.invoiceId ?? null,
            replacesInvoiceCode: body.replacesInvoiceCode ?? null,
            includePdfCompanion: body.includePdfCompanion ?? false,
          },
        );
        return reply.status(201).send(created);
      } catch (err) {
        if (err instanceof EinvoicingDocumentError) {
          return reply.status(err.statusCode).send({
            error: err.code,
            message: err.message,
            ...(err.issues ? { issues: err.issues } : {}),
          });
        }
        throw err;
      }
    },
  );

  fastify.post(
    "/documents/ingest",
    {
      preHandler: [
        authMiddleware,
        requireRole(["COMPLIANCE", "OPERATIONS", "ACCOUNTING"]),
      ],
      schema: {
        tags: TAGS,
        summary:
          "Parse, validate, hash (SHA-256), and archive an inbound UBL 2.1 XML invoice",
        response: { 201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const body = parseOrReply(IngestEinvoiceBodySchema, request.body, reply);
      if (!body) return reply;
      const user = request.user as { id: string; companyId: string };
      try {
        const created = await ingestInboundUblDocument(
          { userId: user.id, companyId: user.companyId },
          body.xml,
        );
        return reply.status(201).send(created);
      } catch (err) {
        if (err instanceof EinvoicingDocumentError) {
          return reply.status(err.statusCode).send({
            error: err.code,
            message: err.message,
            ...(err.issues ? { issues: err.issues } : {}),
          });
        }
        throw err;
      }
    },
  );

  fastify.get(
    "/documents/:id/download",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: TAGS,
        summary:
          "Download an archived UBL 2.1 XML document after verifying tenant ownership and SHA-256 integrity",
        params: {
          type: "object",
          required: ["id"],
          properties: { id: { type: "string" } },
        },
        response: { 200: { type: "string" }, ...ERRORS },
      },
    },
    async (request, reply) => {
      const user = request.user as { id: string; companyId: string };
      const { id } = request.params as { id: string };
      try {
        const { document, bytes } = await downloadVerifiedDocument(
          { userId: user.id, companyId: user.companyId },
          id,
        );
        return reply
          .header("Content-Type", "application/xml; charset=utf-8")
          .header("X-Atlas-SHA256", document.sha256)
          .status(200)
          .send(bytes);
      } catch (err) {
        if (err instanceof EinvoicingDocumentError) {
          return reply.status(err.statusCode).send({
            error: err.code,
            message: err.message,
          });
        }
        throw err;
      }
    },
  );

  fastify.post(
    "/documents/:id/issue",
    {
      preHandler: [
        authMiddleware,
        requireRole(["COMPLIANCE", "OPERATIONS", "ACCOUNTING"]),
      ],
      schema: {
        tags: TAGS,
        summary:
          "Enqueue idempotent issuance for a validated outbound document (adds simultaneous SPFE faithful copy for PRIVATE_PLATFORM/BOTH)",
        params: {
          type: "object",
          required: ["id"],
          properties: { id: { type: "string" } },
        },
        response: { 202: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const user = request.user as { id: string; companyId: string };
      const { id } = request.params as { id: string };
      try {
        const result = await enqueueInvoiceIssuance(
          { userId: user.id, companyId: user.companyId },
          id,
        );
        return reply.status(202).send(result);
      } catch (err) {
        if (err instanceof EinvoicingOutboxError) {
          return reply.status(err.statusCode).send({
            error: err.code,
            message: err.message,
          });
        }
        throw err;
      }
    },
  );

  fastify.get(
    "/outbox",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: TAGS,
        summary:
          "List paginated e-invoicing outbox entries scoped to the caller company",
        querystring: {
          type: "object",
          additionalProperties: true,
          properties: {
            status: { type: "string" },
            channel: { type: "string" },
            messageKind: { type: "string" },
            limit: { type: "integer" },
            offset: { type: "integer" },
          },
        },
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const query = parseOrReply(ListOutboxQuerySchema, request.query, reply);
      if (!query) return reply;
      const user = request.user as { id: string; companyId: string };
      const result = await listOutboxEntries(
        { userId: user.id, companyId: user.companyId },
        query,
      );
      return reply.status(200).send(result);
    },
  );

  fastify.get(
    "/documents/:id/reconciliation",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: TAGS,
        summary:
          "Correlate an archived e-invoicing document with its ISSUE, FAITHFUL_COPY, and SPFE ACK records",
        params: {
          type: "object",
          required: ["id"],
          properties: { id: { type: "string" } },
        },
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const user = request.user as { id: string; companyId: string };
      const { id } = request.params as { id: string };
      try {
        const result = await getDocumentReconciliation(
          { userId: user.id, companyId: user.companyId },
          id,
        );
        return reply.status(200).send(result);
      } catch (err) {
        if (err instanceof EinvoicingOutboxError) {
          return reply.status(err.statusCode).send({
            error: err.code,
            message: err.message,
          });
        }
        throw err;
      }
    },
  );

  fastify.get(
    "/documents/:id/status",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: TAGS,
        summary:
          "Read current derived lifecycle state, reporting schedule, replacement links, and append-only event timeline for an e-invoice",
        params: {
          type: "object",
          required: ["id"],
          properties: { id: { type: "string" } },
        },
        response: { 200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const user = request.user as { id: string; companyId: string };
      const { id } = request.params as { id: string };
      try {
        const result = await getDocumentStatus(
          { userId: user.id, companyId: user.companyId },
          id,
        );
        return reply.status(200).send(result);
      } catch (err) {
        if (err instanceof EinvoicingStatusError) {
          return reply.status(err.statusCode).send({
            error: err.code,
            message: err.message,
          });
        }
        throw err;
      }
    },
  );

  fastify.post(
    "/documents/:id/status",
    {
      preHandler: [
        authMiddleware,
        requireRole(["COMPLIANCE", "OPERATIONS", "ACCOUNTING"]),
      ],
      schema: {
        tags: TAGS,
        summary:
          "Record an explicit status or payment transition (ISSUED, ACCEPTED, REJECTED, DUE_DATE_SET, PAID_IN_FULL) in the append-only timeline",
        params: {
          type: "object",
          required: ["id"],
          properties: { id: { type: "string" } },
        },
        response: { 201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const body = parseOrReply(
        RecordStatusEventBodySchema,
        request.body,
        reply,
      );
      if (!body) return reply;
      const user = request.user as { id: string; companyId: string };
      const { id } = request.params as { id: string };
      try {
        const result = await recordStatusTransition(
          { userId: user.id, companyId: user.companyId },
          id,
          body,
        );
        return reply.status(201).send(result);
      } catch (err) {
        if (err instanceof EinvoicingStatusError) {
          return reply.status(err.statusCode).send({
            error: err.code,
            message: err.message,
          });
        }
        throw err;
      }
    },
  );

  fastify.post(
    "/status/ingest",
    {
      preHandler: [
        authMiddleware,
        requireRole(["COMPLIANCE", "OPERATIONS", "ACCOUNTING"]),
      ],
      schema: {
        tags: TAGS,
        summary:
          "Ingest an inbound status/payment message (idempotent by externalEventId and tolerant to out-of-order sequenceNo)",
        response: { 201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA, ...ERRORS },
      },
    },
    async (request, reply) => {
      const body = parseOrReply(
        IngestStatusMessageBodySchema,
        request.body,
        reply,
      );
      if (!body) return reply;
      const user = request.user as { id: string; companyId: string };
      try {
        const result = await ingestInboundStatusMessage(
          { userId: user.id, companyId: user.companyId },
          body,
        );
        return reply.status(201).send(result);
      } catch (err) {
        if (err instanceof EinvoicingStatusError) {
          return reply.status(err.statusCode).send({
            error: err.code,
            message: err.message,
          });
        }
        throw err;
      }
    },
  );
};

export default einvoicingRoutes;
