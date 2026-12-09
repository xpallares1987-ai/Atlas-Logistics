/**
 * @file declaration-handlers.ts
 * @description Handlers for HS lookup, tariff calculation, compliance audit, DUA analysis, PDF/XML export, and OCR checks.
 * @module @atlas/api/modules/customs/declaration-handlers
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

import { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { createHash } from "node:crypto";
import { db } from "../../db/index.js";
import {
  customsDeclarations,
  hsCodes,
  shipments,
} from "../../db/schema/operations.js";
import { efirmaAuditStamps } from "../../db/schema/efirma.js";
import { costs, revenues } from "../../db/schema/finance.js";
import { shipmentEventLogs } from "../../db/schema/audit.js";
import { scmOutboxMessages } from "../../db/schema/scm_foundation.js";
import { eq, desc, and, inArray, SQL } from "drizzle-orm";
import { PDFService, CustomsData } from "../../services/pdf.service.js";
import { TariffService } from "./tariff.service.js";
import { ComplianceService } from "./compliance.service.js";
import { DuaXmlService, DuaXmlPayload } from "./dua-xml.service.js";
import { domainEventBus } from "../../lib/events/index.js";
import {
  scopeByTenant,
  assertTenantAccess,
  TenantAccessDeniedError,
} from "../../lib/tenancy/index.js";
import { authMiddleware, requireRole } from "../../middleware/auth.js";
import {
  extractCommercialInvoice,
  extractPackingList,
  extractTransportDocument,
  extractCustomsDeclaration,
  performTripartiteCrossCheck,
} from "@atlas/shared";
import {
  OPENAPI_ID_PARAMS_SCHEMA,
  OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  buildErrorResponses,
  getErrorMessage,
  openApiObject,
} from "../../routes/openapi.schemas.js";
import {
  CalculateTariffSchema,
  ComplianceAuditSchema,
  OcrExtractSchema,
  OcrCrossCheckSchema,
  type EfirmaStampSummary,
  type TripartiteParams,
} from "./schemas.js";

export const handleOcrExtract = async (
  request: FastifyRequest,
  reply: FastifyReply,
) => {
  try {
    const { documentType, text } = OcrExtractSchema.parse(request.body);
    let result: unknown;
    switch (documentType) {
      case "COMMERCIAL_INVOICE":
        result = extractCommercialInvoice(text);
        break;
      case "PACKING_LIST":
        result = extractPackingList(text);
        break;
      case "TRANSPORT_DOCUMENT":
        result = extractTransportDocument(text);
        break;
      case "CUSTOMS_DECLARATION":
        result = extractCustomsDeclaration(text);
        break;
    }
    return reply.send({ success: true, data: result });
  } catch (error: unknown) {
    return reply
      .code(400)
      .send({ success: false, error: getErrorMessage(error) });
  }
};

export const handleOcrCrossCheck = async (
  request: FastifyRequest,
  reply: FastifyReply,
) => {
  try {
    const { invoice, packingList, declaration, transport } =
      OcrCrossCheckSchema.parse(request.body);
    const result = performTripartiteCrossCheck(
      invoice as TripartiteParams[0],
      packingList as TripartiteParams[1],
      declaration as TripartiteParams[2],
      transport as TripartiteParams[3],
    );
    return reply.send({ success: true, data: result });
  } catch (error: unknown) {
    return reply
      .code(400)
      .send({ success: false, error: getErrorMessage(error) });
  }
};

export async function handleListHsCodes(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const { q } = request.query as { q?: string };
    const list = await TariffService.searchHsCodes(q || "");
    return reply.send(list);
  } catch (error: unknown) {
    return reply.code(500).send({ error: getErrorMessage(error) });
  }
}

export async function handleCalculateTariff(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const body = CalculateTariffSchema.parse(request.body);
    const result = await TariffService.calculateCustomsDuties(body);
    return reply.send(result);
  } catch (error: unknown) {
    if (error instanceof z.ZodError) {
      return reply.code(400).send({
        error: "Validation error",
        details: { issues: error.issues },
      });
    }
    return reply.code(500).send({ error: getErrorMessage(error) });
  }
}

export async function handleComplianceAudit(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const body = ComplianceAuditSchema.parse(request.body);
    const result = await ComplianceService.auditDeclaration(body);
    return reply.send(result);
  } catch (error: unknown) {
    if (error instanceof z.ZodError) {
      return reply.code(400).send({
        error: "Validation error",
        details: { issues: error.issues },
      });
    }
    return reply.code(500).send({ error: getErrorMessage(error) });
  }
}

export async function handleAnalyzeDeclaration(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const { id } = request.params as { id: string };
    const records = await db
      .select({
        decl: customsDeclarations,
        hs: hsCodes,
        shipment: shipments,
      })
      .from(customsDeclarations)
      .leftJoin(hsCodes, eq(customsDeclarations.hsCodeId, hsCodes.id))
      .leftJoin(shipments, eq(customsDeclarations.shipmentId, shipments.id))
      .where(eq(customsDeclarations.id, id))
      .limit(1);

    if (records.length === 0) {
      return reply.code(404).send({ error: "Declaration not found" });
    }

    const { decl, hs, shipment } = records[0];
    assertTenantAccess(shipment?.companyId);
    const auditResult = await ComplianceService.auditDeclaration({
      eoriNumber: decl.eoriNumber || "ESB88492019",
      originCountry: decl.originCountry || "CN",
      destinationCountry: decl.destinationCountry || "ES",
      hsCode: hs?.code || "8504.40.90.90",
      customsValue: decl.customsValue ?? decl.dutiesAmount ?? 25000,
      grossWeightKg: 1200,
      attachedDocumentTypes: ["DOC-INV", "DOC-HBL", "DOC-PKL"],
    });

    await db
      .update(customsDeclarations)
      .set({
        riskScore: auditResult.riskScore,
        riskFlags: JSON.stringify(auditResult.triggeredFlags),
        status: auditResult.channel,
        aiRiskScore: auditResult.riskScore,
        aiRiskFlag: auditResult.statusSummary,
        updatedAt: new Date(),
      })
      .where(eq(customsDeclarations.id, id));

    return reply.send({
      riskScore: auditResult.riskScore,
      channelPrediction: auditResult.channel,
      flag: auditResult.statusSummary,
      rulesEvaluated: auditResult.rulesEvaluated,
      recommendedActions: auditResult.recommendedActions,
    });
  } catch (error: unknown) {
    if (error instanceof TenantAccessDeniedError) {
      return reply.code(403).send({ error: error.message });
    }
    return reply.code(500).send({ error: getErrorMessage(error) });
  }
}

export async function handleDeclarationPdf(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const { id } = request.params as { id: string };

    const records = await db
      .select({
        decl: customsDeclarations,
        hs: hsCodes,
        shipment: shipments,
      })
      .from(customsDeclarations)
      .leftJoin(hsCodes, eq(customsDeclarations.hsCodeId, hsCodes.id))
      .leftJoin(shipments, eq(customsDeclarations.shipmentId, shipments.id))
      .where(eq(customsDeclarations.id, id))
      .limit(1);

    if (records.length === 0) {
      return reply.code(404).send({ error: "Declaration not found" });
    }

    const { decl, hs, shipment } = records[0];
    assertTenantAccess(shipment?.companyId);
    const pdfData: CustomsData = {
      declarationId: decl.id,
      // Until AEAT admits the declaration there is no DUA number to print.
      duaNumber: decl.duaNumber ?? "",
      shipmentId: decl.shipmentId,
      type: decl.type || "Import",
      status: decl.status || "Pending",
      channel: decl.status,
      originCountry: decl.originCountry || "CN",
      destinationCountry: decl.destinationCountry || "ES",
      eoriNumber: decl.eoriNumber || "ESB88492019",
      consigneeName: "Iberica Import Logistics SL",
      exporterName: "Global Freight Logistics Ltd",
      hsCode: hs?.code || "8504.40.90.90",
      hsDescription:
        hs?.description || "Static converters and power supply units",
      customsValue: decl.customsValue ?? 25000,
      dutiesAmount: decl.dutiesAmount ?? 825,
      taxesAmount: decl.taxesAmount ?? 5423.25,
      totalPayable: decl.totalPayable ?? 6248.25,
      riskScore: decl.riskScore ?? decl.aiRiskScore ?? 12,
      riskFlags: decl.riskFlags || decl.aiRiskFlag || undefined,
    };

    const pdfBuffer = await PDFService.generateCustomsDeclaration(pdfData);

    reply.header("Content-Type", "application/pdf");
    reply.header(
      "Content-Disposition",
      `attachment; filename=DUA-${decl.duaNumber || decl.id}.pdf`,
    );
    return reply.send(pdfBuffer);
  } catch (error: unknown) {
    if (error instanceof TenantAccessDeniedError) {
      return reply.code(403).send({ error: error.message });
    }
    request.log.error({ err: error }, "PDF Generation Error");
    return reply.code(500).send({ error: "Failed to generate PDF" });
  }
}

export async function handleDeclarationXml(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const { id } = request.params as { id: string };

    const records = await db
      .select({
        decl: customsDeclarations,
        hs: hsCodes,
        shipment: shipments,
      })
      .from(customsDeclarations)
      .leftJoin(hsCodes, eq(customsDeclarations.hsCodeId, hsCodes.id))
      .leftJoin(shipments, eq(customsDeclarations.shipmentId, shipments.id))
      .where(eq(customsDeclarations.id, id))
      .limit(1);

    if (records.length === 0) {
      return reply.code(404).send({ error: "Declaration not found" });
    }

    const { decl, hs, shipment } = records[0];
    assertTenantAccess(shipment?.companyId);
    const customsVal = decl.customsValue ?? 25000;
    const duty = decl.dutiesAmount ?? 825;
    const vat = decl.taxesAmount ?? 5423.25;
    const total = decl.totalPayable ?? duty + vat;

    const xmlPayload: DuaXmlPayload = {
      // Empty until AEAT assigns the number on admission.
      duaNumber: decl.duaNumber ?? "",
      declarationType: decl.type === "Export" ? "EX1" : "IM4",
      regime: "4000 - Despacho a libre practica y consumo",
      exporter: {
        name: "Global Freight Logistics Ltd",
        address: "Pudong New Area, Shanghai",
        country: decl.originCountry || "CN",
      },
      consignee: {
        name: "Iberica Import Logistics SL",
        address: "Carrer del Port 45, Barcelona",
        country: decl.destinationCountry || "ES",
        eori: decl.eoriNumber || "ESB88492019",
      },
      declarant: {
        name: "Atlas Logistics Customs Brokerage SL",
        eori: "ESB88492019",
        representationType: "2 - Representacion Directa",
      },
      customsOffice: "ES000811 - ADUANA MARITIMA BARCELONA",
      deliveryTerms: "CIF - Puerto de Barcelona",
      transportMode: "1 - Transporte Maritimo",
      packagesCount: 40,
      grossWeightKg: 1200,
      netWeightKg: 1150,
      currency: "EUR",
      customsValue: customsVal,
      items: [
        {
          itemNumber: 1,
          description:
            hs?.description || "Static converters and power supply units",
          hsCode: hs?.code || "8504.40.90.90",
          countryOfOrigin: decl.originCountry || "CN",
          statisticalValue: customsVal,
          dutyRate: hs?.adValoremDuty ?? 0.033,
          dutyAmount: duty,
          vatRate: hs?.vatRate ?? 0.21,
          vatAmount: vat,
          totalAmount: total,
        },
      ],
      documentsAttached: [
        {
          code: "N935",
          description: "Factura comercial definitiva",
          reference: `INV-${decl.shipmentId.substring(0, 6)}`,
        },
        {
          code: "N705",
          description: "Conocimiento de embarque (B/L)",
          reference: decl.blNumber || `BL-${decl.id.substring(0, 8)}`,
        },
        {
          code: "N714",
          description: "Lista de empaque (Packing List)",
          reference: `PKL-${decl.shipmentId.substring(0, 6)}`,
        },
      ],
      totalPayable: total,
    };

    const xmlString = DuaXmlService.generateDuaXml(xmlPayload);

    reply.header("Content-Type", "application/xml; charset=utf-8");
    reply.header(
      "Content-Disposition",
      `attachment; filename=DUA-${xmlPayload.duaNumber}.xml`,
    );
    return reply.send(xmlString);
  } catch (error: unknown) {
    if (error instanceof TenantAccessDeniedError) {
      return reply.code(403).send({ error: error.message });
    }
    request.log.error({ err: error }, "XML Generation Error");
    return reply.code(500).send({ error: "Failed to generate DUA XML" });
  }
}
