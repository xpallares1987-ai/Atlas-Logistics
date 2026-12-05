/**
 * @file rate-handlers.ts
 * @description Handlers for freight rate comparison, quote CRUD, PDF rendering, bulk rate import, and UN/LOCODE lookup.
 * @module @atlas/routes/quotes/rate-handlers
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

import { FastifyReply, FastifyRequest } from "fastify";
import { v4 as uuidv4 } from "uuid";
import { db } from "../../db/index.js";
import { quotes } from "../../db/schema/index.js";
import { eq } from "drizzle-orm";
import {
  tenantOwnerForWrite,
  TenantAccessDeniedError,
} from "../../lib/tenancy/index.js";
import { roundMoney, toCents, fromCents } from "../../lib/money.js";
import { EXTERNAL_ROLES } from "../../middleware/route-rbac.js";
import { PDFService } from "../../services/pdf.service.js";
import { startWorkflow } from "../../bpm/workflow-engine.service.js";
import {
  previewRates,
  bulkImportRates,
  getImportBatches,
  resolvePort,
} from "../../services/rate-ingestion.service.js";
import {
  QuoteUpdateSchema,
  quoteToApi,
  type CompareBody,
  type CreateQuoteBody,
  type QuoteParams,
  type GeneratePdfBody,
  type PreviewRatesBody,
  type BulkImportRatesBody,
  type ImportBatchesQuery,
  type UnlocodeLookupQuery,
} from "./types.js";

export async function handleCompareRates(
  request: FastifyRequest<{ Body: CompareBody }>,
  reply: FastifyReply,
) {
  try {
    const { origin, destination, containerType } = request.body;

    const workflowId = await startWorkflow("rate-comparer-process", {
      origin,
      destination,
      containerType,
    });

    return {
      success: true,
      processInstanceKey: workflowId,
    };
  } catch (error: unknown) {
    request.log.error(
      { err: error },
      "Rate comparison workflow could not be started",
    );
    return reply.code(503).send({
      error: "Rate comparison workflow engine is unavailable",
    });
  }
}

export async function handleCreateQuote(
  request: FastifyRequest<{ Body: CreateQuoteBody }>,
  reply: FastifyReply,
) {
  try {
    const data = request.body;
    const customerId = tenantOwnerForWrite(data.customerId);
    if (!customerId) {
      return reply
        .code(400)
        .send({ error: "customerId is required to create a quote" });
    }
    const newQuote = await db
      .insert(quotes)
      .values({
        id: uuidv4(),
        quoteNumber: data.quoteNumber,
        customerId: customerId,
        originLocationId: data.originLocationId,
        destinationLocationId: data.destinationLocationId,
        equipment: data.equipment || "40HC",
        buyRateTotalCents: toCents(data.buyRateTotal),
        sellMarginCents: toCents(data.sellMargin),
        sellRateTotalCents: toCents(data.sellRateTotal),
        status: data.status || "DRAFT",
        validTo: new Date(data.validTo),
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .returning();
    return quoteToApi(newQuote[0]);
  } catch (error: unknown) {
    if (error instanceof TenantAccessDeniedError) {
      return reply.code(403).send({ error: error.message });
    }
    const message =
      error instanceof Error ? error.message : "Internal Server Error";
    return reply.code(500).send({ error: message });
  }
}

export async function handleUpdateQuote(
  request: FastifyRequest<{
    Params: QuoteParams;
    Body: Record<string, unknown>;
  }>,
  reply: FastifyReply,
) {
  try {
    const { id } = request.params;
    const role = String(request.user?.role ?? "").toUpperCase();
    if (EXTERNAL_ROLES.has(role)) {
      // Customers accept or reject through accept-and-book, never by
      // editing prices or status directly.
      return reply.code(403).send({
        error: "Forbidden: quotes are edited by staff only",
        code: "EXTERNAL_ROLE_WRITE_DENIED",
      });
    }
    const parsed = QuoteUpdateSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({
        error: "Invalid quote update",
        details: parsed.error.issues,
      });
    }
    const changes: Record<string, unknown> = { ...parsed.data };
    // Prices arrive in major units and are stored as integer cents.
    for (const key of [
      "buyRateTotal",
      "sellMargin",
      "sellRateTotal",
    ] as const) {
      if (key in changes) {
        const value = changes[key];
        delete changes[key];
        if (typeof value === "number") {
          changes[`${key}Cents`] = toCents(value);
        }
      }
    }
    if (changes.validTo !== undefined) {
      changes.validTo = new Date(changes.validTo as string);
    }
    if (Object.keys(changes).length === 0) {
      return reply.code(400).send({ error: "No editable fields given" });
    }
    if ("customerId" in changes) {
      // A tenant-bound caller may not hand its quote to another company.
      changes.customerId = tenantOwnerForWrite(
        typeof changes.customerId === "string" ? changes.customerId : null,
      );
    }
    const updatedQuote = await db
      .update(quotes)
      .set(changes)
      .where(eq(quotes.id, id))
      .returning();
    return updatedQuote[0] ? quoteToApi(updatedQuote[0]) : updatedQuote[0];
  } catch (error: unknown) {
    if (error instanceof TenantAccessDeniedError) {
      return reply.code(403).send({ error: error.message });
    }
    const message =
      error instanceof Error ? error.message : "Internal Server Error";
    return reply.code(500).send({ error: message });
  }
}

export async function handleGetQuotePdf(
  request: FastifyRequest<{ Params: QuoteParams }>,
  reply: FastifyReply,
) {
  try {
    const { id } = request.params;
    const quoteList = await db.select().from(quotes).where(eq(quotes.id, id));
    if (!quoteList.length) {
      return reply.code(404).send({ error: "Quote not found" });
    }
    const q = quoteList[0];
    const pdfBuffer = await PDFService.generateQuote({
      quoteNumber: q.quoteNumber,
      customer: "Client From Portal",
      origin: q.originLocationId || "Origin Port",
      destination: q.destinationLocationId || "Destination Port",
      equipment: q.equipment,
      buyRateTotal: fromCents(q.buyRateTotalCents),
      sellMargin: fromCents(q.sellMarginCents),
      sellRateTotal: fromCents(q.sellRateTotalCents),
      validTo: q.validTo
        ? new Date(q.validTo).toISOString().split("T")[0]
        : "2026-12-31",
    });
    reply.header("Content-Type", "application/pdf");
    reply.header(
      "Content-Disposition",
      `attachment; filename="Quote-${q.quoteNumber}.pdf"`,
    );
    return reply.send(pdfBuffer);
  } catch (error: unknown) {
    request.log.error({ err: error }, "Failed to generate quote PDF");
    const message =
      error instanceof Error ? error.message : "Internal Server Error";
    return reply.code(500).send({ error: message });
  }
}

export async function handleGenerateCustomQuotePdf(
  request: FastifyRequest<{ Body: GeneratePdfBody }>,
  reply: FastifyReply,
) {
  try {
    const body = request.body;
    const pdfBuffer = await PDFService.generateQuote({
      quoteNumber: body.quoteNumber || `QT-${Date.now().toString().slice(-6)}`,
      customer: body.customer || "Enterprise Shipper",
      origin: body.origin || "Origin Port",
      destination: body.destination || "Destination Port",
      carrier: body.carrier || "Primary Alliances",
      equipment: body.equipment || "40HC Container",
      buyRateTotal: roundMoney(body.buyRateTotal),
      sellMargin: roundMoney(body.sellMargin),
      sellRateTotal: roundMoney(body.sellRateTotal),
      currency: body.currency || "USD",
      validTo: body.validTo || "2026-12-31",
      serviceLine: body.serviceLine || "Standard",
      transitDays: body.transitDays || 28,
    });
    reply.header("Content-Type", "application/pdf");
    reply.header(
      "Content-Disposition",
      `attachment; filename="Quote-${body.quoteNumber || "Draft"}.pdf"`,
    );
    return reply.send(pdfBuffer);
  } catch (error: unknown) {
    request.log.error({ err: error }, "Failed to generate direct quote PDF");
    const message =
      error instanceof Error ? error.message : "Internal Server Error";
    return reply.code(500).send({ error: message });
  }
}

export async function handlePreviewBulkRates(
  request: FastifyRequest<{ Body: PreviewRatesBody }>,
  reply: FastifyReply,
) {
  try {
    const { rows, defaultCarrier } = request.body || {};
    if (!rows || !Array.isArray(rows)) {
      return reply
        .code(400)
        .send({ error: "Field 'rows' required as an array." });
    }
    const preview = await previewRates(rows, defaultCarrier);
    return preview;
  } catch (error: unknown) {
    request.log.error(error, "Error previewing rates");
    const message =
      error instanceof Error ? error.message : "Internal Server Error";
    return reply.code(500).send({ error: message });
  }
}

export async function handleBulkImportRates(
  request: FastifyRequest<{ Body: BulkImportRatesBody }>,
  reply: FastifyReply,
) {
  try {
    const payload = request.body || {};
    if (!payload.rates || !Array.isArray(payload.rates)) {
      return reply
        .code(400)
        .send({ error: "Field 'rates' required as an array." });
    }
    const result = await bulkImportRates({
      fileName: payload.fileName || "rates_import.csv",
      rates: payload.rates,
      carrierId: payload.carrierId,
      newAliases: payload.newAliases,
      userId: payload.userId,
    });
    return result;
  } catch (error: unknown) {
    request.log.error(error, "Error executing bulk rate import");
    const message =
      error instanceof Error ? error.message : "Internal Server Error";
    return reply.code(500).send({ error: message });
  }
}

export async function handleListImportBatches(
  request: FastifyRequest<{ Querystring: ImportBatchesQuery }>,
  reply: FastifyReply,
) {
  try {
    const limit = parseInt(request.query?.limit || "20", 10);
    const batches = await getImportBatches(limit);
    return batches;
  } catch (error: unknown) {
    request.log.error(error, "Error retrieving import batches");
    const message =
      error instanceof Error ? error.message : "Internal Server Error";
    return reply.code(500).send({ error: message });
  }
}

export async function handleQuotesUnlocodeLookup(
  request: FastifyRequest<{ Querystring: UnlocodeLookupQuery }>,
  reply: FastifyReply,
) {
  try {
    const query = (request.query?.q || "").trim();
    const resolved = await resolvePort(query);
    return resolved;
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "Internal Server Error";
    return reply.code(500).send({ error: message });
  }
}
