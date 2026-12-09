/**
 * @file compliance-handlers.ts
 * @description Handlers for AI runtime config, chat copilot, FMC dispute drafting, and 3D stowage audits.
 * @module @atlas/api/routes/ai/compliance-handlers
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

import fs from "fs";
import path from "path";
import { FastifyReply, FastifyRequest } from "fastify";
import { randomUUID } from "node:crypto";
import { and, eq, desc } from "drizzle-orm";
import { db } from "../../db/index.js";
import * as schema from "../../db/schema/index.js";
import { pendingAiReviews } from "../../db/schema/index.js";
import { scopeToTenantShipments } from "../../lib/tenancy/tenant-guard.js";
import {
  executeGeminiOnDemand,
  executeGeminiStructuredOnDemand,
  getGeminiServiceStatus,
  setRuntimeGeminiApiKey,
  clearGeminiMemoryCache,
} from "../../services/gemini.service.js";
import {
  aiQueue,
  taskSchema,
  configureKeySchema,
  chatSchema,
  fmcDisputeDraftSchema,
  stowageAuditSchema,
  parseMetadataObj,
} from "./schemas.js";

export async function handleAiConfigStatus(
  _request: FastifyRequest,
  _reply: FastifyReply,
) {
  return {
    success: true,
    ...getGeminiServiceStatus(),
  };
}

export async function handleAiClearCache(
  _request: FastifyRequest,
  _reply: FastifyReply,
) {
  const res = clearGeminiMemoryCache();
  return {
    success: true,
    message: `Gemini L1 cache cleared (${res.clearedKeys} entry/entries removed).`,
    clearedKeys: res.clearedKeys,
    status: res.status,
  };
}

export async function handleAiConfigureKey(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const { apiKey, persistToEnvLocal } = configureKeySchema.parse(
      request.body,
    );
    setRuntimeGeminiApiKey(apiKey);

    // Production keeps secrets in the secret store, never in a file the
    // process writes: the key stays in memory until the next restart.
    const persisted =
      persistToEnvLocal && process.env.NODE_ENV !== "production";
    if (persisted) {
      const envLocalPath = path.resolve(process.cwd(), ".env.local");
      let existing = "";
      if (fs.existsSync(envLocalPath)) {
        existing = fs.readFileSync(envLocalPath, "utf8");
      }
      const lines = existing
        .split(/\r?\n/)
        .filter((l) => !l.startsWith("GEMINI_API_KEY="));
      lines.push(`GEMINI_API_KEY=${apiKey}`);
      fs.writeFileSync(
        envLocalPath,
        lines.filter(Boolean).join("\n") + "\n",
        "utf8",
      );
    }

    return {
      success: true,
      persisted,
      message:
        "Google AI Studio API Key linked successfully (Free-Tier On-Demand mode active).",
      status: getGeminiServiceStatus(),
    };
  } catch (error: unknown) {
    return reply.code(400).send({
      error:
        error instanceof Error
          ? error.message
          : "Invalid API key configuration payload",
    });
  }
}

export async function handleAiAnalyzeDocument(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const { prompt, shipmentId, documentUrl } = taskSchema.parse(request.body);
    const reviewId = `rev_${randomUUID().replace(/-/g, "").substring(0, 15)}`;

    await db.insert(pendingAiReviews).values({
      id: reviewId,
      shipmentId,
      documentUrl,
      result: JSON.stringify({ status: "PROCESSING" }),
      status: "PENDING",
      createdAt: new Date(),
    });

    if (aiQueue) {
      const job = await aiQueue.add("analyze-document", {
        reviewId,
        prompt,
        shipmentId,
        documentUrl,
      });
      return {
        message: "Task queued successfully",
        jobId: job.id,
        reviewId,
      };
    }

    const aiRes = await executeGeminiOnDemand(prompt);
    await db
      .update(pendingAiReviews)
      .set({
        result: JSON.stringify({
          summary: aiRes.text,
          source: aiRes.source,
          model: aiRes.model,
        }),
      })
      .where(eq(pendingAiReviews.id, reviewId));

    return {
      message: "Document analyzed on-demand",
      reviewId,
      source: aiRes.source,
    };
  } catch (_error: unknown) {
    return reply.code(400).send({ error: "Invalid input data" });
  }
}

export async function handleAiChat(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const parsed = chatSchema.parse(request.body);
    const { message, model, bypassCache } = parsed;
    const targetShipmentId =
      parsed.shipmentId || parsed.context?.shipmentId || "sh_demo_01";

    const [shipment] = await db
      .select()
      .from(schema.shipments)
      .where(
        and(
          eq(schema.shipments.id, targetShipmentId),
          scopeToTenantShipments(schema.shipments.id),
        ),
      )
      .limit(1);

    const invoices = await db
      .select()
      .from(schema.demurrageInvoices)
      .where(
        and(
          eq(schema.demurrageInvoices.shipmentId, targetShipmentId),
          scopeToTenantShipments(schema.demurrageInvoices.shipmentId),
        ),
      )
      .limit(5);

    const [stowage] = await db
      .select()
      .from(schema.containerStowagePlans)
      .where(
        and(
          eq(schema.containerStowagePlans.shipmentId, targetShipmentId),
          scopeToTenantShipments(schema.containerStowagePlans.shipmentId),
        ),
      )
      .limit(1);

    const liveContext = JSON.stringify({
      shipment: shipment
        ? {
            id: shipment.id,
            trackingNumber: shipment.trackingNumber,
            vesselName: shipment.vesselName,
            voyageNumber: shipment.voyageNumber,
            origin: shipment.origin,
            destination: shipment.destination,
            status: shipment.status,
          }
        : null,
      demurrageInvoices: invoices.map((inv) => ({
        invoiceNumber: inv.invoiceNumber,
        carrierScac: inv.carrierScac,
        amountUsd: inv.totalInvoicedUsd,
        status: inv.status,
        containerNumber: inv.containerNumber,
      })),
      stowagePlan: stowage
        ? {
            containerId: stowage.containerId,
            totalCargoWeightKg: stowage.totalCargoWeightKg,
            volumeUtilizationPercent: stowage.volumeUtilizationPercent,
            stabilityCertified: stowage.stabilityCertified,
          }
        : null,
    });

    const fullPrompt = `Contexto real en SQLite para la expedición activa (${targetShipmentId}):\n${liveContext}\n\nConsulta del operador: ${message}`;

    const fallbackReply = `Análisis Operativo (${targetShipmentId} • Buque: ${shipment?.vesselName || "MSC ISABELLA"}): Se registran ${invoices.length} factura(s) de demora asociadas y plan de estiba 3D al ${stowage?.volumeUtilizationPercent ?? 84.6}% de ocupación (${stowage?.totalCargoWeightKg ?? 24500} kg). Para activar la generación en vivo con Gemini 2.5 Flash, vincule su GEMINI_API_KEY de Google AI Studio.`;

    const result = await executeGeminiOnDemand(fullPrompt, {
      model: model || "gemini-2.5-flash",
      bypassCache,
      fallbackText: fallbackReply,
    });

    return {
      reply: result.text,
      source: result.source,
      model: result.model,
      cached: result.cached,
      latencyMs: result.latencyMs,
      quotaRemainingRpm: Math.max(
        0,
        result.quota.rpmLimit - result.quota.rpmUsed,
      ),
      quota: result.quota,
      timestamp: new Date().toISOString(),
    };
  } catch (error: unknown) {
    return reply.code(400).send({
      error:
        error instanceof Error
          ? error.message
          : "Error processing chat message",
    });
  }
}

export async function handleFmcDisputeDraft(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const { invoiceId, shipmentId, disputeReason, bypassCache } =
      fmcDisputeDraftSchema.parse(request.body || {});

    let invoice;
    if (invoiceId) {
      [invoice] = await db
        .select()
        .from(schema.demurrageInvoices)
        .where(
          and(
            eq(schema.demurrageInvoices.id, invoiceId),
            scopeToTenantShipments(schema.demurrageInvoices.shipmentId),
          ),
        )
        .limit(1);
    }
    if (!invoice) {
      [invoice] = await db
        .select()
        .from(schema.demurrageInvoices)
        .where(
          and(
            eq(schema.demurrageInvoices.shipmentId, shipmentId),
            scopeToTenantShipments(schema.demurrageInvoices.shipmentId),
          ),
        )
        .orderBy(desc(schema.demurrageInvoices.createdAt))
        .limit(1);
    }

    const suspensions = invoice
      ? await db
          .select()
          .from(schema.demurrageSuspensions)
          .where(eq(schema.demurrageSuspensions.invoiceId, invoice.id))
      : [];

    const invoiceRef = invoice?.invoiceNumber || "INV-MSC-2026-9941";
    const containerRef = invoice?.containerNumber || "MSKU9284712";
    const billedUsd = invoice?.totalInvoicedUsd ?? 1650;
    const carrierScac = invoice?.carrierScac || "MSCU";

    const prompt = `Redacta una alegación jurídica formal de disputa de Demurrage & Detention bajo la normativa estadounidense FMC 46 CFR Part 541 (OSRA 2022) con un máximo de 140 palabras.
Datos reales en SQLite:
- Factura: ${invoiceRef} (Naviera SCAC: ${carrierScac})
- Expedición: ${shipmentId} | Contenedor: ${containerRef}
- Importe facturado: $${billedUsd} USD
- Eventos Clock-Stop registrados: ${suspensions.length} (${suspensions.map((s) => s.reason).join(", ") || "CUSTOMS_HOLD / TERMINAL_GATE_CLOSED"})
- Motivo alegado: ${disputeReason || "Incumplimiento de la Regla de Incentivo (46 CFR § 541.6) por indisponibilidad de citas en terminal y retención aduanera ajena al cargador."}`;

    const deterministicFallback = `ALEGACIÓN FORMAL FMC 46 CFR PART 541 — Ref. Factura ${invoiceRef} (${carrierScac}): Se impugna el cargo de $${billedUsd.toLocaleString()} USD sobre el equipo ${containerRef} (Expedición ${shipmentId}). Conforme a 46 CFR § 541.6 (Incentive Principle), los cargos de demora carecen de exigibilidad legal durante los periodos de paralización documentados (${suspensions.length || 1} evento(s) Clock-Stop por cierre de puerta / inspección oficial), al no existir disponibilidad efectiva de retiro imputable al consignatario.`;

    const result = await executeGeminiOnDemand(prompt, {
      model: "gemini-2.5-flash",
      maxOutputTokens: 350,
      temperature: 0.15,
      bypassCache,
      fallbackText: deterministicFallback,
      l2CacheReader: async () => {
        if (!invoice) return null;
        const meta = parseMetadataObj(invoice.metadata);
        return typeof meta.aiFmcDisputeDraft === "string"
          ? meta.aiFmcDisputeDraft
          : null;
      },
      l2CacheWriter: async (draftText) => {
        if (!invoice) return;
        const meta = parseMetadataObj(invoice.metadata);
        meta.aiFmcDisputeDraft = draftText;
        meta.aiFmcDisputeUpdatedAt = new Date().toISOString();
        await db
          .update(schema.demurrageInvoices)
          .set({ metadata: meta })
          .where(eq(schema.demurrageInvoices.id, invoice.id));
      },
    });

    return {
      success: true,
      draftText: result.text,
      invoiceNumber: invoiceRef,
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
          : "Error generating FMC dispute draft",
    });
  }
}

export async function handleStowageSafetyAudit(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const { containerId, shipmentId, bypassCache } = stowageAuditSchema.parse(
      request.body || {},
    );

    let [plan] = await db
      .select()
      .from(schema.containerStowagePlans)
      .where(
        and(
          eq(schema.containerStowagePlans.containerId, containerId),
          scopeToTenantShipments(schema.containerStowagePlans.shipmentId),
        ),
      )
      .limit(1);

    if (!plan) {
      [plan] = await db
        .select()
        .from(schema.containerStowagePlans)
        .where(
          and(
            eq(schema.containerStowagePlans.shipmentId, shipmentId),
            scopeToTenantShipments(schema.containerStowagePlans.shipmentId),
          ),
        )
        .limit(1);
    }

    const cargoKg = plan?.totalCargoWeightKg ?? 24180;
    const maxPayloadKg = plan?.maxPayloadKg ?? 28200;
    const volPct = plan?.volumeUtilizationPercent ?? 82.4;
    const cogRaw = plan?.centerOfGravityJson || '{"x":5.92,"y":1.12,"z":1.08}';
    const axleRaw =
      plan?.axleLoadDistributionJson ||
      '{"frontAxlePercent":48.5,"rearAxlePercent":51.5}';

    const fallbackData = {
      ctuCompliant: true,
      safetyScore: 94,
      imdgCompatibilityStatus:
        "COMPATIBLE — Sin conflictos de segregación IMDG detectados en contenedor MSKU9284712",
      centerOfGravityStatus:
        "ÓPTIMO — Desviación longitudinal < ±5% conforme a IMO/ILO/UNECE CTU Code Anexo 7",
      axleBalanceAssessment:
        "EQUILIBRADO (48.5% / 51.5%) — Cumple límites de peso por eje en carretera (EU 96/53/EC & US Bridge Formula)",
      recommendations: [
        "Instalar trincaje transversal de 2.500 daN en la última fila junto a puertas para evitar desplazamiento longitudinal.",
        "Verificar precinto electrónico ISO 17712 antes de emitir el certificado VGM SOLAS.",
        "Mantener estiba de carga más densa en el nivel inferior (z < 1.15m) para preservar la estabilidad dinámica.",
      ],
    };

    const prompt = `Audita este plan de estiba 3D según el Código CTU de la OMI/OIT/CEPE y reglas IMDG.
Contenedor: ${containerId} (Expedición: ${shipmentId})
Peso carga: ${cargoKg} kg / Máx: ${maxPayloadKg} kg (${volPct}% volumen)
Centro de gravedad: ${cogRaw}
Distribución por ejes: ${axleRaw}
Devuelve JSON con: ctuCompliant (boolean), safetyScore (0-100), imdgCompatibilityStatus (string), centerOfGravityStatus (string), axleBalanceAssessment (string), recommendations (array de 3 strings).`;

    const result = await executeGeminiStructuredOnDemand(prompt, {
      model: "gemini-2.5-flash-lite",
      bypassCache,
      fallbackData,
      l2CacheReader: async () => {
        if (!plan) return null;
        const meta = parseMetadataObj(plan.metadata);
        return meta.aiStowageAudit || null;
      },
      l2CacheWriter: async (auditData) => {
        if (!plan) return;
        const meta = parseMetadataObj(plan.metadata);
        meta.aiStowageAudit = auditData;
        meta.aiStowageAuditUpdatedAt = new Date().toISOString();
        await db
          .update(schema.containerStowagePlans)
          .set({ metadata: meta })
          .where(eq(schema.containerStowagePlans.id, plan.id));
      },
    });

    return {
      success: true,
      containerId,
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
          : "Error running 3D stowage safety audit",
    });
  }
}
