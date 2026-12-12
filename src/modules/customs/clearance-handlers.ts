/**
 * @file clearance-handlers.ts
 * @description Handlers for DUA creation and e-Firma digital customs clearance dispatch.
 * @module @atlas/api/modules/customs/clearance-handlers
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

import { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { createHash, createHmac, randomBytes } from "node:crypto";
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
import { outboxBus } from "../../scm/kernel/outbox-bus.js";
import { DEFAULT_OPERATOR_ACTOR } from "../../scm/kernel/primitives.js";
import { mapCustomsEventSemanticStatus } from "../../services/lifecycle/operational-lifecycle-guard.js";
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
  openApiObject,
} from "../../routes/openapi.schemas.js";
import { CreateDeclarationSchema, DispatchClearanceSchema } from "./schemas.js";

/** Thrown when a declaration already holds a granted release (levante). */
class ClearanceAlreadyGrantedError extends Error {
  constructor(public readonly declarationId: string) {
    super(`Customs release already granted for declaration ${declarationId}`);
  }
}

/** Thrown when the integrity seal secret is missing in production. */
class ClearanceSealNotConfiguredError extends Error {
  constructor() {
    super("CUSTOMS_SEAL_SECRET is not configured");
  }
}

const DEV_SEAL_SECRET = "atlas-dev-customs-seal-secret";

/**
 * Secret for the local integrity seal on a customs release. Production must
 * provide its own value: a constant in the source would let anyone forge it.
 */
function getCustomsSealSecret(): string {
  const configured = process.env.CUSTOMS_SEAL_SECRET;
  if (configured && configured.length >= 16) return configured;
  if (process.env.NODE_ENV === "production") {
    throw new ClearanceSealNotConfiguredError();
  }
  return DEV_SEAL_SECRET;
}

function parseDuaData(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function isReleaseGranted(duaData: Record<string, unknown>): boolean {
  const release = duaData.box54_customsRelease as
    { status?: unknown } | undefined;
  return release?.status === "LEVANTE_CONCEDIDO";
}

const uniqueSuffix = () =>
  `${Date.now().toString(36)}_${randomBytes(4).toString("hex")}`;

export async function handleDispatchClearance(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const { id } = request.params as { id: string };
    const body = DispatchClearanceSchema.parse(request.body || {});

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

    const { decl, shipment } = records[0];
    assertTenantAccess(shipment?.companyId);

    const isGreenChannel =
      body.channel === "Green Channel" || body.channel === "Cleared";

    // A granted release is final: dispatching again would book the duty
    // disbursement (cost + revenue) a second time.
    if (isReleaseGranted(parseDuaData(decl.duaData))) {
      throw new ClearanceAlreadyGrantedError(decl.id);
    }

    let efirmaStamp: Record<string, unknown> | null = null;
    let milestoneRecord: Record<string, unknown> | null = null;
    let disbursementInfo: Record<string, unknown> | null = null;
    let totalDisbursement = 0;

    const now = new Date();
    // The CSV (código seguro de verificación) comes from AEAT with the
    // levante. Never invent one: without it the release has no AEAT reference.
    const csvRef = body.releaseReference?.trim() || null;
    const sealSecret = isGreenChannel ? getCustomsSealSecret() : "";

    await db.transaction(async (tx) => {
      // Re-check inside the transaction so two concurrent dispatches cannot
      // both pass the guard above.
      const [fresh] = await tx
        .select({ duaData: customsDeclarations.duaData })
        .from(customsDeclarations)
        .where(eq(customsDeclarations.id, id))
        .limit(1);
      const existingDuaData = parseDuaData(fresh?.duaData ?? null);
      if (isReleaseGranted(existingDuaData)) {
        throw new ClearanceAlreadyGrantedError(decl.id);
      }

      if (isGreenChannel) {
        const cadenaOriginal = `||2.0|${decl.duaNumber || decl.id}|${decl.customsValue ?? 0}|${decl.totalPayable ?? 0}|${now.toISOString()}|ES000811|LEVANTE_VERDE||`;
        const cadenaSha256 = createHash("sha256")
          .update(cadenaOriginal)
          .digest("hex");
        const selloDigital = createHmac("sha512", sealSecret)
          .update(cadenaSha256)
          .digest("base64");
        const tamperSealHash = createHash("sha256")
          .update(selloDigital + decl.id)
          .digest("hex");
        const rfc3161TimestampToken = Buffer.from(
          `RFC3161-TIMESTAMP-${now.getTime()}`,
        ).toString("base64");

        const efirmaId = `ef_${uniqueSuffix()}`;
        const certSerial = body.certificateSerial || "30001000000504829103";
        const rfcTitular = body.rfcTitular || decl.eoriNumber || "ESB88492019";
        const razonSocial =
          body.razonSocial || "Atlas Logistics Customs Brokerage SL (OEA-F)";

        await tx.insert(efirmaAuditStamps).values({
          id: efirmaId,
          shipmentId: decl.shipmentId,
          documentType: "CUSTOMS_RELEASE",
          certificateSerial: certSerial,
          rfcTitular,
          razonSocial,
          cadenaOriginal,
          cadenaOriginalSha256: cadenaSha256,
          selloDigitalBase64: selloDigital,
          rfc3161TimestampToken,
          tamperSealHash,
          status: "VALIDATED_AND_SEALED",
          verifiedAt: now.toISOString(),
          createdAt: now.getTime(),
          updatedAt: now.getTime(),
        });

        efirmaStamp = {
          id: efirmaId,
          certificateSerial: certSerial,
          rfcTitular,
          razonSocial,
          cadenaOriginalSha256: cadenaSha256,
          tamperSealHash,
          status: "VALIDATED_AND_SEALED",
          csvCode: csvRef,
          verifiedAt: now.toISOString(),
        };

        const dutyAmount = decl.dutiesAmount ?? 0;
        const taxAmount = decl.taxesAmount ?? 0;
        totalDisbursement = decl.totalPayable ?? dutyAmount + taxAmount;

        if (totalDisbursement > 0) {
          const costId = `cost_disb_${uniqueSuffix()}`;
          const revId = `rev_disb_${uniqueSuffix()}`;
          const duaLabel = decl.duaNumber || decl.id;

          await tx.insert(costs).values({
            id: costId,
            shipmentId: decl.shipmentId,
            amount: totalDisbursement,
            currency: "EUR",
            description: `Disbursement (Suplidos) DUA ${duaLabel} — Arancel (€${dutyAmount.toFixed(2)}) + IVA (€${taxAmount.toFixed(2)})`,
            createdAt: now,
            updatedAt: now,
          });

          await tx.insert(revenues).values({
            id: revId,
            shipmentId: decl.shipmentId,
            amount: totalDisbursement,
            currency: "EUR",
            description: `Reimbursement (Suplidos) DUA ${duaLabel} — Cobro suplidos al cliente (Zero-Markup)`,
            createdAt: now,
            updatedAt: now,
          });

          disbursementInfo = {
            amount: totalDisbursement,
            currency: "EUR",
            costId,
            revenueId: revId,
            zeroMarkupVerified: true,
          };
        }

        const eventId = `evt_${uniqueSuffix()}`;
        const eventLocation = `Aduana Marítima ES000811 (Barcelona) — Levante Otorgado (Canal Verde)${csvRef ? ` [CSV: ${csvRef}]` : ""}`;

        await tx.insert(shipmentEventLogs).values({
          id: eventId,
          shipmentId: decl.shipmentId,
          status: "CUSTOMS_CLEARED",
          location: eventLocation,
          recordedAt: now,
        });

        milestoneRecord = {
          id: eventId,
          shipmentId: decl.shipmentId,
          status: "CUSTOMS_CLEARED",
          location: eventLocation,
          recordedAt: now,
        };

        if (shipment) {
          await tx
            .update(shipments)
            .set({
              status: "CUSTOMS_CLEARED",
              updatedAt: now,
            })
            .where(eq(shipments.id, decl.shipmentId));
        }

        await tx.insert(scmOutboxMessages).values({
          eventId: `evt_outbox_cr_${uniqueSuffix()}`,
          eventType: "CARRIER_EDI_CUSTOMS_RELEASE",
          schemaVersion: 1,
          producerContext: "customs-clearance",
          aggregateType: "SHIPMENT",
          aggregateId: decl.shipmentId,
          aggregateVersion: 1,
          correlationId: decl.duaNumber || decl.id,
          causationId: decl.id,
          actorContextJson: JSON.stringify({
            userId: request.user?.id ?? "customs_broker",
            role: request.user?.role ?? "CUSTOMS_AGENT",
            stationLocode: "ESBCN",
          }),
          payloadJson: JSON.stringify({
            declarationId: decl.id,
            duaNumber: decl.duaNumber,
            shipmentId: decl.shipmentId,
            status: "CUSTOMS_CLEARED",
            channel: "Green Channel",
            csvCode: csvRef,
            clearedAt: now.toISOString(),
            totalDisbursement,
          }),
          status: "PENDING",
          occurredAt: now,
        });
      }

      existingDuaData.box54_customsRelease = {
        channel: body.channel,
        status: isGreenChannel ? "LEVANTE_CONCEDIDO" : "EN_TRAMITACION",
        clearedAt: now.toISOString(),
        csvCode: csvRef,
        remarks:
          body.remarks ||
          (isGreenChannel
            ? "Despacho autorizado por Aduana Marítima Barcelona"
            : "Actualización de canal aduanero"),
      };

      await tx
        .update(customsDeclarations)
        .set({
          status: body.channel,
          riskScore: isGreenChannel ? 0 : decl.riskScore,
          updatedAt: now,
          duaData: JSON.stringify(existingDuaData),
        })
        .where(eq(customsDeclarations.id, id));
    });

    // Publish only after the release is committed.
    if (isGreenChannel) {
      await domainEventBus.publish("customs:cleared", decl.id, {
        declarationId: decl.id,
        channel: "GREEN",
        duaReference: decl.duaNumber || decl.id,
        totalDutyPayable: totalDisbursement,
      });
    }

    const semanticStatus = isGreenChannel
      ? "CLEARED"
      : mapCustomsEventSemanticStatus(
          body.channel,
          body.channel.toUpperCase().includes("RED")
            ? "RED"
            : body.channel.toUpperCase().includes("ORANGE")
              ? "ORANGE"
              : "PENDING",
        );

    await outboxBus.publish({
      eventType: "customs.status.changed",
      producerContext: "customs-declarations",
      aggregateType: "CustomsDeclaration",
      aggregateId: decl.id,
      correlationId: decl.duaNumber || decl.id,
      causationId: decl.id,
      actor: {
        ...DEFAULT_OPERATOR_ACTOR,
        userId: request.user?.id || "customs_broker",
        roles: [request.user?.role || "CUSTOMS"],
        organizationId:
          shipment?.companyId || DEFAULT_OPERATOR_ACTOR.organizationId,
      },
      payload: {
        declarationId: decl.id,
        duaNumber: decl.duaNumber,
        shipmentId: decl.shipmentId,
        companyId: shipment?.companyId ?? null,
        channel: body.channel,
        status: isGreenChannel ? "CLEARED" : body.channel,
        semanticStatus,
        totalDisbursement,
        updatedAt: now.toISOString(),
      },
    });

    return reply.send({
      success: true,
      channel: body.channel,
      cleared: isGreenChannel,
      duaNumber: decl.duaNumber,
      shipmentId: decl.shipmentId,
      efirma: efirmaStamp,
      milestone: milestoneRecord,
      financialDisbursement: disbursementInfo,
    });
  } catch (error: unknown) {
    if (error instanceof TenantAccessDeniedError) {
      return reply.code(403).send({ error: error.message });
    }
    if (error instanceof ClearanceAlreadyGrantedError) {
      return reply.code(409).send({
        error: "Customs release already granted",
        code: "CLEARANCE_ALREADY_GRANTED",
      });
    }
    if (error instanceof ClearanceSealNotConfiguredError) {
      request.log.error({ err: error }, "customs seal secret missing");
      return reply.code(503).send({
        error: "Customs clearance is not configured",
        code: "CUSTOMS_SEAL_NOT_CONFIGURED",
      });
    }
    if (error instanceof z.ZodError) {
      return reply.code(400).send({
        error: "Validation error",
        details: { issues: error.issues },
      });
    }
    request.log.error({ err: error }, "customs clearance dispatch failed");
    return reply.code(500).send({ error: "Failed to dispatch clearance" });
  }
}

export async function handleCreateDeclaration(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const body = CreateDeclarationSchema.parse(request.body);

    const [parentShipment] = await db
      .select()
      .from(shipments)
      .where(eq(shipments.id, body.shipmentId))
      .limit(1);

    if (parentShipment) {
      assertTenantAccess(parentShipment.companyId);
    }

    const declId = `decl_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 6)}`;
    // The DUA (MRN) number is assigned by AEAT when the declaration is
    // admitted; it stays empty until then instead of being invented here.
    const duaNumber: string | null = null;

    const tariff = await TariffService.calculateCustomsDuties({
      hsCode: body.hsCode,
      fobValue: body.customsValue,
      originCountry: body.originCountry,
      destinationCountry: body.destinationCountry,
      grossWeightKg: body.grossWeightKg,
      hasPreferentialOriginCert: body.hasPreferentialOriginCert,
    });

    const audit = await ComplianceService.auditDeclaration({
      eoriNumber: body.eoriNumber,
      consigneeName: body.consigneeName,
      originCountry: body.originCountry,
      destinationCountry: body.destinationCountry,
      hsCode: body.hsCode,
      customsValue: body.customsValue,
      grossWeightKg: body.grossWeightKg,
      hasPreferentialOriginCert: body.hasPreferentialOriginCert,
      attachedDocumentTypes: body.attachedDocumentTypes,
    });

    const duaDataJson = JSON.stringify({
      box1_declarationType: `${body.type === "Export" ? "EX1" : "IM4"} - Declaracion ${body.type}`,
      box2_exporter: body.exporterName || "Global Logistics Exporter Ltd",
      box8_consignee: `${body.consigneeName || "Iberica Forwarding SL"} (EORI: ${body.eoriNumber || "ESB88492019"})`,
      box14_declarant:
        "Atlas Logistics Customs Brokerage SL (EORI: ESB88492019)",
      box20_deliveryTerms: "CIF - Puerto de Barcelona",
      box22_currency: "EUR",
      box22_totalAmount: body.customsValue,
      box31_packages: `Bultos comerciales - ${tariff.hsDescription}`,
      box33_hsCode: tariff.hsCode,
      box34_originCountry: body.originCountry,
      box36_preference: body.hasPreferentialOriginCert
        ? "300 - Trato arancelario preferencial (EUR.1)"
        : "100 - Arancel terceros paises",
      box44_documents: body.attachedDocumentTypes || ["N935", "N705", "N714"],
      box46_customsValue: tariff.customsValueCif,
      box47_taxes: tariff.taxBreakdown,
      box47_total: tariff.totalCustomsPayable,
      box54_placeDate: `Barcelona, ${new Date().toLocaleDateString("es-ES")}`,
    });

    await db.insert(customsDeclarations).values({
      id: declId,
      shipmentId: body.shipmentId,
      brokerId: body.brokerId,
      hsCodeId: body.hsCodeId,
      blNumber: `BL-${body.shipmentId.substring(0, 8).toUpperCase()}`,
      duaNumber,
      type: body.type,
      customsValue: tariff.customsValueCif,
      dutiesAmount: tariff.importDuty,
      taxesAmount: tariff.vatAmount,
      totalPayable: tariff.totalCustomsPayable,
      status: audit.channel,
      riskScore: audit.riskScore,
      riskFlags: JSON.stringify(audit.triggeredFlags),
      eoriNumber: body.eoriNumber || "ESB88492019",
      originCountry: body.originCountry,
      destinationCountry: body.destinationCountry,
      duaData: duaDataJson,
      aiRiskScore: audit.riskScore,
      aiRiskFlag: audit.statusSummary,
    });

    if (audit.isCleared) {
      await domainEventBus.publish("customs:cleared", declId, {
        declarationId: declId,
        channel: audit.channel.toUpperCase().includes("GREEN")
          ? "GREEN"
          : "ORANGE",
        duaReference: duaNumber ?? declId,
        totalDutyPayable: tariff.totalCustomsPayable,
      });
    }

    return reply.code(201).send({
      success: true,
      id: declId,
      duaNumber,
      status: audit.channel,
      tariff,
      audit,
    });
  } catch (error: unknown) {
    if (error instanceof TenantAccessDeniedError) {
      return reply.code(403).send({ error: error.message });
    }
    if (error instanceof z.ZodError) {
      return reply.code(400).send({
        error: "Validation error",
        details: { issues: error.issues },
      });
    }
    request.log.error({ err: error }, "customs declaration create failed");
    return reply.code(500).send({ error: "Failed to create declaration" });
  }
}
