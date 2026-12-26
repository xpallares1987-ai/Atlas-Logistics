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
  getEinvoicingProfile,
  putEinvoicingProfile,
} from "./einvoicing-profile.service.js";
import { PutEinvoicingProfileBodySchema } from "./einvoicing.schemas.js";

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
};

export default einvoicingRoutes;
