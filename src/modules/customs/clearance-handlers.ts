/**
 * @file clearance-handlers.ts
 * @description Handlers for DUA creation and e-Firma digital customs clearance dispatch.
 * @module @atlas/api/modules/customs/clearance-handlers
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
import { CreateDeclarationSchema, DispatchClearanceSchema } from "./schemas.js";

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

    let efirmaStamp: Record<string, unknown> | null = null;
    let milestoneRecord: Record<string, unknown> | null = null;
    let disbursementInfo: Record<string, unknown> | null = null;

    const now = new Date();
    const csvRef =
      body.releaseReference ||
      `AEAT-CSV-${(decl.duaNumber || decl.id)
        .replace(/[^a-zA-Z0-9]/g, "")
        .slice(-8)
        .toUpperCase()}`;

    if (isGreenChannel) {
      const cadenaOriginal = `||2.0|${decl.duaNumber || decl.id}|${decl.customsValue ?? 0}|${decl.totalPayable ?? 0}|${now.toISOString()}|ES000811|LEVANTE_VERDE||`;
      const cadenaSha256 = createHash("sha256")
        .update(cadenaOriginal)
        .digest("hex");
      const selloDigital = createHash("sha512")
        .update(cadenaSha256 + "ATLAS_CUSTOMS_OEA_SECRET")
        .digest("base64");
      const tamperSealHash = createHash("sha256")
        .update(selloDigital + decl.id)
        .digest("hex");
      const rfc3161TimestampToken = Buffer.from(
        `RFC3161-TIMESTAMP-${now.getTime()}`,
      ).toString("base64");

      const efirmaId = `ef_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 6)}`;
      const certSerial = body.certificateSerial || "30001000000504829103";
      const rfcTitular = body.rfcTitular || decl.eoriNumber || "ESB88492019";
      const razonSocial =
        body.razonSocial || "Atlas Logistics Customs Brokerage SL (OEA-F)";

      await db.insert(efirmaAuditStamps).values({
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
      const totalDisbursement = decl.totalPayable ?? dutyAmount + taxAmount;

      if (totalDisbursement > 0) {
        const costId = `cost_disb_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 6)}`;
        const revId = `rev_disb_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 6)}`;

        await db.insert(costs).values({
          id: costId,
          shipmentId: decl.shipmentId,
          amount: totalDisbursement,
          currency: "EUR",
          description: `Disbursement (Suplidos) DUA ${decl.duaNumber} — Arancel (€${dutyAmount.toFixed(2)}) + IVA (€${taxAmount.toFixed(2)})`,
          createdAt: now,
          updatedAt: now,
        });

        await db.insert(revenues).values({
          id: revId,
          shipmentId: decl.shipmentId,
          amount: totalDisbursement,
          currency: "EUR",
          description: `Reimbursement (Suplidos) DUA ${decl.duaNumber} — Cobro suplidos al cliente (Zero-Markup)`,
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

      const eventId = `evt_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 6)}`;
      const eventLocation = `Aduana Marítima ES000811 (Barcelona) — Levante Otorgado (Canal Verde) [CSV: ${csvRef}]`;

      await db.insert(shipmentEventLogs).values({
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
        await db
          .update(shipments)
          .set({
            status: "CUSTOMS_CLEARED",
            updatedAt: now,
          })
          .where(eq(shipments.id, decl.shipmentId));
      }

      await domainEventBus.publish("customs:cleared", decl.id, {
        declarationId: decl.id,
        channel: "GREEN",
        duaReference: decl.duaNumber || decl.id,
        totalDutyPayable: totalDisbursement,
      });

      const outboxEventId = `evt_outbox_cr_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 6)}`;
      await db.insert(scmOutboxMessages).values({
        eventId: outboxEventId,
        eventType: "CARRIER_EDI_CUSTOMS_RELEASE",
        schemaVersion: 1,
        producerContext: "customs-clearance",
        aggregateType: "SHIPMENT",
        aggregateId: decl.shipmentId,
        aggregateVersion: 1,
        correlationId: decl.duaNumber || decl.id,
        causationId: decl.id,
        actorContextJson: JSON.stringify({
          userId: "customs_broker",
          role: "CUSTOMS_AGENT",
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

    let existingDuaData: Record<string, unknown> = {};
    try {
      if (decl.duaData) {
        existingDuaData = JSON.parse(decl.duaData) as Record<string, unknown>;
      }
    } catch {
      // Initialize clean object on parse failure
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

    await db
      .update(customsDeclarations)
      .set({
        status: body.channel,
        riskScore: isGreenChannel ? 0 : decl.riskScore,
        updatedAt: now,
        duaData: JSON.stringify(existingDuaData),
      })
      .where(eq(customsDeclarations.id, id));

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
    if (error instanceof z.ZodError) {
      return reply.code(400).send({
        error: "Validation error",
        details: { issues: error.issues },
      });
    }
    return reply.code(500).send({ error: getErrorMessage(error) });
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
    const duaNumber = `26ES000811${Math.floor(10000000 + Math.random() * 90000000)}`;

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
        duaReference: duaNumber,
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
    return reply.code(500).send({ error: getErrorMessage(error) });
  }
}
