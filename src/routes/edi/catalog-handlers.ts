/**
 * @file catalog-handlers.ts
 * @description Handlers for UN/EDIFACT DESADV, IFTSTA, CONTRL, UN/CEFACT catalogs, and XML document generation.
 * @module @atlas/routes/edi/catalog-handlers
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

import { FastifyReply, FastifyRequest } from "fastify";
import {
  EdifactDesadvService,
  EdifactIftstaService,
} from "../../services/edi/index.js";
import { db } from "../../db/index.js";
import {
  edifactMessageTypes,
  uncefactXmlSchemas,
} from "../../db/schema/unece_standards.js";
import {
  generateCrossIndustryInvoiceXml,
  generateMmtRdmConsignmentXml,
} from "../../services/edi/uncefact-xml.service.js";
import { eq, asc, and, or, like, SQL } from "drizzle-orm";
import { inboundSchema, type DesadvGenerateQuery } from "./types.js";

export async function handleDesadvParse(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const parsed = inboundSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        success: false,
        error: "Invalid DESADV payload",
        details: parsed.error.issues,
      });
    }

    const advice = EdifactDesadvService.parse(parsed.data.rawPayload);
    return reply.send({
      success: true,
      data: advice,
    });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to parse DESADV";
    return reply.status(500).send({
      success: false,
      error: message,
    });
  }
}

export async function handleDesadvGenerate(
  request: FastifyRequest<{ Querystring: DesadvGenerateQuery }>,
  reply: FastifyReply,
) {
  try {
    const body = request.body as Parameters<
      typeof EdifactDesadvService.generate
    >[0];
    if (
      !body ||
      !body.despatchAdviceNumber ||
      !body.consignor ||
      !body.consignee
    ) {
      return reply.status(400).send({
        success: false,
        error:
          "Missing required DespatchAdvice attributes (despatchAdviceNumber, consignor, consignee)",
      });
    }

    const senderId = request.query?.senderId || "ATLASLOG";
    const receiverId = request.query?.receiverId || "PARTNER";

    const ediText = EdifactDesadvService.generate(body, senderId, receiverId);
    return reply.send({
      success: true,
      data: {
        ediText,
        messageType: "DESADV",
        version: "D96A",
        senderId,
        receiverId,
      },
    });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to generate DESADV";
    return reply.status(500).send({
      success: false,
      error: message,
    });
  }
}

export async function handleDesadvIngest(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const parsed = inboundSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        success: false,
        error: "Invalid DESADV payload",
        details: parsed.error.issues,
      });
    }

    const result = await EdifactDesadvService.ingest(parsed.data.rawPayload);
    return reply.status(201).send(result);
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to ingest DESADV";
    return reply.status(500).send({
      success: false,
      error: message,
    });
  }
}

export async function handleIftstaGenerate(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const body = request.body as Parameters<
      typeof EdifactIftstaService.generateIFTSTA
    >[0] & {
      senderId?: string;
      receiverId?: string;
    };
    if (!body || !body.statusCode) {
      return reply.status(400).send({
        success: false,
        error: "Missing required statusCode for IFTSTA",
      });
    }

    const ediText = EdifactIftstaService.generateIFTSTA(
      body,
      body.senderId || "ATLASLOG",
      body.receiverId || "PARTNER",
    );
    return reply.send({
      success: true,
      data: {
        ediText,
        messageType: "IFTSTA",
        version: "D96A",
      },
    });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to generate IFTSTA";
    return reply.status(500).send({
      success: false,
      error: message,
    });
  }
}

export async function handleContrlGenerate(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const body = (request.body || {}) as {
      interchangeSender?: string;
      interchangeReceiver?: string;
      referenceControlNum?: string;
      status?: "ACCEPTED" | "REJECTED";
      errorMessage?: string;
    };

    const ediText = EdifactIftstaService.generateCONTRL(
      body.interchangeSender || "PARTNER",
      body.interchangeReceiver || "ATLASLOG",
      body.referenceControlNum || `CTRL-${Date.now()}`,
      body.status || "ACCEPTED",
      body.errorMessage,
    );

    return reply.send({
      success: true,
      data: {
        ediText,
        messageType: "CONTRL",
      },
    });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to generate CONTRL";
    return reply.status(500).send({
      success: false,
      error: message,
    });
  }
}

export async function handleEdifactCatalog(
  request: FastifyRequest<{
    Querystring: {
      domain?: string;
      isLogisticsCore?: string;
      entityType?: string;
      q?: string;
    };
  }>,
  reply: FastifyReply,
) {
  try {
    const { domain, isLogisticsCore, entityType, q } = request.query || {};
    const conditions: SQL[] = [];
    if (domain && domain !== "ALL") {
      conditions.push(eq(edifactMessageTypes.functionalDomain, domain));
    }
    if (isLogisticsCore === "true") {
      conditions.push(eq(edifactMessageTypes.isLogisticsCore, true));
    }
    if (q && q.trim()) {
      const term = `%${q.trim()}%`;
      const searchCond = or(
        like(edifactMessageTypes.code, term.toUpperCase()),
        like(edifactMessageTypes.nameEn, term),
        like(edifactMessageTypes.nameEs, term),
      );
      if (searchCond) conditions.push(searchCond);
    }

    let rows = await db
      .select()
      .from(edifactMessageTypes)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(asc(edifactMessageTypes.code));

    if (entityType && entityType !== "ALL") {
      const targetCode = entityType.trim().toUpperCase();
      rows = rows.filter(
        (r) =>
          (r.typicalSenderTypes || []).includes(targetCode) ||
          (r.typicalReceiverTypes || []).includes(targetCode),
      );
    }

    return reply.send({
      success: true,
      count: rows.length,
      data: rows,
    });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to load UN/EDIFACT catalog";
    return reply.status(500).send({ success: false, error: message });
  }
}

export async function handleUncefactCatalog(
  _request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const rows = await db
      .select()
      .from(uncefactXmlSchemas)
      .orderBy(asc(uncefactXmlSchemas.code));
    return reply.send({
      success: true,
      count: rows.length,
      data: rows,
    });
  } catch (err: unknown) {
    const message =
      err instanceof Error
        ? err.message
        : "Failed to load UN/CEFACT XML schema catalog";
    return reply.status(500).send({ success: false, error: message });
  }
}

export async function handleUncefactGenerateCii(
  request: FastifyRequest<{ Body: { invoiceId?: string } }>,
  reply: FastifyReply,
) {
  try {
    const invoiceId = request.body?.invoiceId;
    const result = await generateCrossIndustryInvoiceXml(invoiceId);
    return reply.send({
      success: true,
      data: result,
    });
  } catch (err: unknown) {
    const message =
      err instanceof Error
        ? err.message
        : "Failed to generate UN/CEFACT CII XML";
    return reply.status(500).send({ success: false, error: message });
  }
}

export async function handleUncefactGenerateMmtRdm(
  request: FastifyRequest<{ Body: { shipmentId?: string } }>,
  reply: FastifyReply,
) {
  try {
    const shipmentId = request.body?.shipmentId || "sh_demo_01";
    const result = await generateMmtRdmConsignmentXml(shipmentId);
    return reply.send({
      success: true,
      data: result,
    });
  } catch (err: unknown) {
    const message =
      err instanceof Error
        ? err.message
        : "Failed to generate UN/CEFACT MMT-RDM XML";
    return reply.status(500).send({ success: false, error: message });
  }
}
