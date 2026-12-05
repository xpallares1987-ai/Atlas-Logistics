/**
 * @file audit-handlers.ts
 * @description Handlers for AI-assisted DCSA customs checks, UCP 600 L/C audits, and document extraction.
 * @module @atlas/api/routes/ai/audit-handlers
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

import { FastifyReply, FastifyRequest } from "fastify";
import { and, eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import * as schema from "../../db/schema/index.js";
import { scopeByTenant } from "../../lib/tenancy/tenancy-context.js";
import { scopeToTenantShipments } from "../../lib/tenancy/tenant-guard.js";
import { executeGeminiStructuredOnDemand } from "../../services/gemini.service.js";
import {
  dcsaCustomsCheckSchema,
  ucp600AuditSchema,
  extractDocumentSchema,
  parseMetadataObj,
} from "./schemas.js";

export async function handleDcsaCustomsCheck(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const { bookingId, shipmentId, commodityDescription, bypassCache } =
      dcsaCustomsCheckSchema.parse(request.body || {});

    let [oceanBooking] = bookingId
      ? await db
          .select()
          .from(schema.oceanBookingDetails)
          .where(
            and(
              eq(schema.oceanBookingDetails.bookingId, bookingId),
              scopeToTenantShipments(schema.oceanBookingDetails.shipmentId),
            ),
          )
          .limit(1)
      : [];

    if (!oceanBooking) {
      [oceanBooking] = await db
        .select()
        .from(schema.oceanBookingDetails)
        .where(
          and(
            eq(schema.oceanBookingDetails.shipmentId, shipmentId),
            scopeToTenantShipments(schema.oceanBookingDetails.shipmentId),
          ),
        )
        .limit(1);
    }

    const [shipment] = await db
      .select()
      .from(schema.shipments)
      .where(
        and(
          eq(schema.shipments.id, shipmentId),
          scopeToTenantShipments(schema.shipments.id),
        ),
      )
      .limit(1);

    const descText =
      commodityDescription ||
      oceanBooking?.specialInstructions ||
      "Componentes industriales electromecánicos de precisión y estructuras de aluminio anodizado en pallets fumigados ISPM-15";

    const fallbackData = {
      suggestedHsCode: "8481.80.99",
      hsDescription:
        "Aparatos y válvulas industriales de control automático y accesorios metálicos de precisión",
      cbamApplicable: true,
      cbamCategory:
        "Aluminio / Manufacturas Metálicas (Anexo I Reglamento UE 2023/956 — Requiere reporte trimestral de emisiones implícitas)",
      usmcaEligible: true,
      dcsaValidationStatus: "READY_FOR_DRAFT_BL",
      missingFields: [] as string[],
      complianceRecommendations: [
        "Incluir código HS de 6 dígitos (848180) en el campo DCSA cargoItem.HSCode antes del SI Cut-Off.",
        "Adjuntar certificado de emisiones de proveedor para cumplimiento CBAM e inspección aduanera.",
        "Declaración VGM SOLAS verificada por Método 1 (Pesaje de contenedor consolidado).",
      ],
    };

    const prompt = `Analiza esta instrucción de embarque DCSA v3.0 y clasifica la mercancía para aduanas:
Expedición: ${shipmentId} (${shipment?.origin || "ESBCN"} -> ${shipment?.destination || "USNYC"})
Naviera SCAC: ${oceanBooking?.carrierScac || "MAEU"} | Estado SI: ${oceanBooking?.siStatus || "SUBMITTED"}
Descripción de mercancía: ${descText}
Devuelve JSON con: suggestedHsCode (string), hsDescription (string), cbamApplicable (boolean), cbamCategory (string), usmcaEligible (boolean), dcsaValidationStatus (string), missingFields (array de strings), complianceRecommendations (array de 3 strings).`;

    const result = await executeGeminiStructuredOnDemand(prompt, {
      model: "gemini-2.5-flash-lite",
      bypassCache,
      fallbackData,
      l2CacheReader: async () => {
        if (!oceanBooking) return null;
        const meta = parseMetadataObj(oceanBooking.metadata);
        return meta.aiDcsaCustomsAudit || null;
      },
      l2CacheWriter: async (auditData) => {
        if (!oceanBooking) return;
        const meta = parseMetadataObj(oceanBooking.metadata);
        meta.aiDcsaCustomsAudit = auditData;
        meta.aiDcsaCustomsAuditUpdatedAt = new Date().toISOString();
        await db
          .update(schema.oceanBookingDetails)
          .set({ metadata: meta })
          .where(eq(schema.oceanBookingDetails.id, oceanBooking.id));
      },
    });

    return {
      success: true,
      shipmentId,
      audit: result.data,
      source: result.source,
      model: result.model,
      cached: result.cached,
      latencyMs: result.latencyMs,
      quotaRemainingRpm: Math.max(
        0,
        result.quota.rpmLimit - result.quota.rpmUsed,
      ),
      quota: result.quota,
    };
  } catch (error: unknown) {
    return reply.code(400).send({
      error:
        error instanceof Error
          ? error.message
          : "Error running DCSA & Customs AI check",
    });
  }
}

export async function handleUcp600LcAudit(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const { instrumentId, shipmentId, bypassCache } = ucp600AuditSchema.parse(
      request.body || {},
    );

    let [lc] = instrumentId
      ? await db
          .select()
          .from(schema.tradeCreditInstruments)
          .where(
            and(
              eq(schema.tradeCreditInstruments.id, instrumentId),
              scopeByTenant(schema.tradeCreditInstruments.applicantCompanyId),
            ),
          )
          .limit(1)
      : [];

    if (!lc) {
      [lc] = await db
        .select()
        .from(schema.tradeCreditInstruments)
        .where(scopeByTenant(schema.tradeCreditInstruments.applicantCompanyId))
        .limit(1);
    }

    const [shipment] = await db
      .select()
      .from(schema.shipments)
      .where(
        and(
          eq(schema.shipments.id, shipmentId),
          scopeToTenantShipments(schema.shipments.id),
        ),
      )
      .limit(1);

    const lcRef = lc?.instrumentReference || "LC-2026-BCN-0089";

    const fallbackData = {
      instrumentReference: lcRef,
      compliantWithUcp600: true,
      presentationRiskLevel: "LOW",
      discrepanciesFound: [
        {
          article: "UCP 600 Art. 20(a)(ii)",
          field: "On Board Notation",
          status: "VERIFIED",
          detail:
            "La fecha de puesta a bordo en el B/L (BK-2026-67116) se encuentra dentro del Latest Shipment Date estipulado en el campo SWIFT 44C.",
        },
        {
          article: "UCP 600 Art. 18(c)",
          field: "Commercial Invoice Description",
          status: "ADVISORY",
          detail:
            "Asegurar que la descripción comercial en factura refleje literalmente el campo 45A de la Carta de Crédito sin abreviaturas no estándar.",
        },
      ],
      recommendedActions: [
        "Presentar juego completo de e-BL (3/3 originales o DCSA eBL) dentro del plazo de 21 días tras el embarque (UCP 600 Art. 14c).",
        "Verificar que la póliza de seguro cubra al menos el 110% del valor CIF en la misma divisa del crédito (UCP 600 Art. 28f).",
      ],
    };

    const prompt = `Realiza una pre-auditoría bancaria bajo las reglas ICC UCP 600 para la Carta de Crédito ${lcRef}:
Importe: ${lc?.creditAmount ?? 245000} ${lc?.currency || "USD"} | Tolerancia: ±${lc?.tolerancePercentage ?? 5}%
Puerto Carga: ${lc?.portOfLoading || "Barcelona (ESBCN)"} -> Descarga: ${lc?.portOfDischarge || "New York (USNYC)"}
Mercancía según L/C: ${lc?.goodsDescriptionSummary || "Industrial Supply Chain Equipment"}
Expedición vinculada: ${shipment?.trackingNumber || "BK-2026-67116"} (Buque: ${shipment?.vesselName || "MSC ISABELLA"})
Devuelve JSON con: instrumentReference, compliantWithUcp600 (boolean), presentationRiskLevel ("LOW"|"MEDIUM"|"HIGH"), discrepanciesFound (array de objetos con article, field, status, detail) y recommendedActions (array de strings).`;

    const result = await executeGeminiStructuredOnDemand(prompt, {
      model: "gemini-2.5-flash",
      bypassCache,
      fallbackData,
    });

    return {
      success: true,
      instrumentReference: lcRef,
      audit: result.data,
      source: result.source,
      model: result.model,
      cached: result.cached,
      latencyMs: result.latencyMs,
      quotaRemainingRpm: Math.max(
        0,
        result.quota.rpmLimit - result.quota.rpmUsed,
      ),
      quota: result.quota,
    };
  } catch (error: unknown) {
    return reply.code(400).send({
      error:
        error instanceof Error
          ? error.message
          : "Error running UCP 600 L/C audit",
    });
  }
}

export async function handleAiExtractDocument(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const { docType, shipmentId, rawText, mimeType, base64Data, bypassCache } =
      extractDocumentSchema.parse(request.body || {});

    const fallbackData = {
      documentType: docType || "COMMERCIAL_PACKING_LIST_AND_BL_DRAFT",
      bookingReference: "BK-2026-67116",
      invoiceNumber: "INV-2026-98124",
      packingListNumber: "PL-2026-8819",
      transportDocumentNumber: "HBL-2026-0081",
      declarationNumber: "26ES004129988102B",
      sellerName: "Iberia Global Exports S.L.",
      buyerName: "American Logistic Hub LLC",
      carrierName: "Mediterranean Shipping Co (MSC)",
      originPort: "Puerto de Valencia (ESVLC)",
      destinationPort: "New York Container Terminal (USNYC)",
      containerNumber: "MSKU9284712",
      sealNumber: "ISO-17712-H-881920",
      vesselVoyage: "MSC ISABELLA / 2604W",
      grossWeightKg: 28450,
      netWeightKg: 24630,
      totalCbm: 42.5,
      packageCount: 520,
      suggestedHsCode: "8479.89",
      totalFobUsd: 138000,
      freightUsd: 5500,
      insuranceUsd: 1500,
      invoiceAmountUsd: 145000,
      declaredCustomsValueUsd: 145000,
      currency: "USD",
      incoterm: "CIF",
      extractedNotes:
        "520 Pallets europeos tratados térmicamente (ISPM-15). Precinto naviero de alta seguridad ISO 17712 verificado y coincidente con B/L y DUA.",
    };

    const prompt = `Extrae los campos logísticos, comerciales y aduaneros del documento (${docType || "COMERCIAL/ADUANERO"}) en formato JSON estructurado para conciliación tripartita.
Expedición: ${shipmentId}
Texto del documento: ${rawText || "Documento multimodal adjunto para contenedor MSKU9284712 (Booking BK-2026-67116, Buque MSC ISABELLA)."}
Devuelve JSON con: documentType, bookingReference, invoiceNumber, packingListNumber, transportDocumentNumber, declarationNumber, sellerName, buyerName, carrierName, originPort, destinationPort, containerNumber, sealNumber, vesselVoyage, grossWeightKg (number), netWeightKg (number), totalCbm (number), packageCount (number), suggestedHsCode, totalFobUsd (number), freightUsd (number), insuranceUsd (number), invoiceAmountUsd (number), declaredCustomsValueUsd (number), currency, incoterm, extractedNotes.`;

    const [existingDoc] = await db
      .select()
      .from(schema.documents)
      .where(
        and(
          eq(schema.documents.shipmentId, shipmentId),
          scopeToTenantShipments(schema.documents.shipmentId),
        ),
      )
      .limit(1);

    const result = await executeGeminiStructuredOnDemand(prompt, {
      model: "gemini-2.5-flash",
      bypassCache,
      fallbackData,
      inlineData:
        mimeType && base64Data ? { mimeType, data: base64Data } : undefined,
      l2CacheWriter: async (extractedPayload) => {
        if (!existingDoc) return;
        const meta = parseMetadataObj(existingDoc.metadata);
        meta.aiExtractedDocument = {
          ...(meta.aiExtractedDocument || {}),
          [docType || "GENERAL"]: extractedPayload,
          updatedAt: new Date().toISOString(),
        };
        await db
          .update(schema.documents)
          .set({ metadata: meta })
          .where(eq(schema.documents.id, existingDoc.id));
      },
    });

    return {
      success: true,
      docType: docType || "INVOICE",
      shipmentId,
      extracted: result.data,
      source: result.source,
      model: result.model,
      cached: result.cached,
      latencyMs: result.latencyMs,
      quotaRemainingRpm: Math.max(
        0,
        result.quota.rpmLimit - result.quota.rpmUsed,
      ),
      quota: result.quota,
    };
  } catch (error: unknown) {
    return reply.code(400).send({
      error:
        error instanceof Error
          ? error.message
          : "Error extracting multimodal document",
    });
  }
}
