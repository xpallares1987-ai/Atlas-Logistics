/**
 * @file finance.routes.ts
 * @description SCM v1 kernel: Operational finance and billing 3-way match (slice 6).
 * Registered only by the scm-v1 plugin (../scm-v1.routes.ts), whose preHandler
 * refuses tenant-bound callers; do not register this module on its own.
 * @module @atlas/routes/scm-v1/finance
 */

import type { FastifyInstance } from "fastify";
import { actorFromRequest as extractActorFromRequest } from "../../lib/request-actor.js";
import {
  getShipmentFinanceReadModel,
  addOrUpdateFinancialLine,
  issueSalesInvoice,
  attemptModifyIssuedSalesInvoice,
  issueSalesCreditNote,
  registerAndMatchPurchaseInvoice,
  approvePurchaseInvoicePayment,
} from "../../scm/contexts/finance-billing/finance-billing.context.js";
import {
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  OPENAPI_ID_PARAMS_SCHEMA,
  buildParamSchema,
} from "../openapi.schemas.js";
import { SCM_ERROR_RESPONSES, SCM_TAG, handleDomainError } from "./shared.js";

export function registerScmV1FinanceRoutes(fastify: FastifyInstance): void {
  // ==========================================================================
  // 16 & 17. SLICE 6 ENDPOINTS — OPERATIONAL FINANCE & BILLING 3-WAY MATCH
  // ==========================================================================
  fastify.get(
    "/shipments/:id/finance",
    {
      schema: {
        tags: [...SCM_TAG],
        summary:
          "Retrieve shipment financial read model with cost and revenue lines",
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
        const fin = await getShipmentFinanceReadModel(id, actor);
        return reply.send(fin);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.post(
    "/shipments/:id/finance/lines",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Add or update a financial charge line on a shipment",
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
            Parameters<typeof addOrUpdateFinancialLine>[0],
            "shipmentId"
          >) || {};
        const fin = await addOrUpdateFinancialLine(
          {
            ...body,
            shipmentId: id,
          },
          actor,
        );
        return reply.code(201).send(fin);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.post(
    "/shipments/:id/sales-invoices",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Issue an Accounts Receivable sales invoice for a shipment",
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
            Parameters<typeof issueSalesInvoice>[0],
            "shipmentId"
          >) || {};
        const inv = await issueSalesInvoice(
          {
            ...body,
            shipmentId: id,
          },
          actor,
        );
        return reply.code(201).send(inv);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.patch(
    "/sales-invoices/:invoiceId",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Attempt controlled amendment on an issued sales invoice",
        params: buildParamSchema("invoiceId", "Sales invoice identifier."),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const { invoiceId } = request.params as { invoiceId: string };
        const body = (request.body as { netAmountEur?: number }) || {};
        await attemptModifyIssuedSalesInvoice({
          invoiceId,
          newNetAmountEur: body.netAmountEur ?? 0,
        });
        return reply.send({ updated: true });
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.post(
    "/sales-invoices/:invoiceId/credit-note",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Issue a compensating sales credit note against an invoice",
        params: buildParamSchema("invoiceId", "Sales invoice identifier."),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const actor = extractActorFromRequest(request);
        const { invoiceId } = request.params as { invoiceId: string };
        const body = (request.body as { creditReason?: string }) || {};
        const inv = await issueSalesCreditNote(
          {
            invoiceId,
            creditReason: body.creditReason || "Commercial adjustment",
          },
          actor,
        );
        return reply.send(inv);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.post(
    "/shipments/:id/purchase-invoices",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Register and three-way match a vendor purchase invoice",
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
            Parameters<typeof registerAndMatchPurchaseInvoice>[0],
            "shipmentId"
          >) || {};
        const pinv = await registerAndMatchPurchaseInvoice(
          {
            ...body,
            shipmentId: id,
          },
          actor,
        );
        return reply.code(201).send(pinv);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.post(
    "/purchase-invoices/:purchaseInvoiceId/approve",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Approve a matched purchase invoice for AP payment",
        params: buildParamSchema(
          "purchaseInvoiceId",
          "Purchase invoice identifier.",
        ),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const actor = extractActorFromRequest(request);
        const { purchaseInvoiceId } = request.params as {
          purchaseInvoiceId: string;
        };
        const body =
          (request.body as {
            approveVarianceOverride?: boolean;
            approvalNotes?: string;
          }) || {};
        const pinv = await approvePurchaseInvoicePayment(
          {
            purchaseInvoiceId,
            approveVarianceOverride: body.approveVarianceOverride,
            approvalNotes: body.approvalNotes,
          },
          actor,
        );
        return reply.send(pinv);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );
}
