/**
 * @file swift-pdf-handlers.ts
 * @description Handlers for SWIFT MT700/MT734/MT760 export/ingestion and UCP 600 presentation dossier PDFs.
 * @module @atlas/api/modules/trade-finance/swift-pdf-handlers
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

import { refuseTenantBoundCaller } from "../../lib/tenancy/operator-only.js";
import { FastifyReply, FastifyRequest } from "fastify";
import { db } from "../../db/index.js";
import * as schema from "../../db/schema/index.js";
import { eq, desc, and, or, like, SQL } from "drizzle-orm";
import { UcpDiscrepancyValidatorService } from "./ucp-discrepancy-validator.service.js";
import { TradeFinanceFeeService } from "./trade-finance-fee.service.js";
import { SwiftMessageService } from "./swift-message.service.js";
import { PDFService } from "../../services/pdf.service.js";
import { swiftIso20022Service } from "../../services/swift-iso20022.service.js";
import { domainEventBus } from "../../lib/events/index.js";
import { authMiddleware, requireRole } from "../../middleware/auth.js";
import {
  OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  OPENAPI_ID_PARAMS_SCHEMA,
  buildErrorResponses,
  openApiObject,
} from "../../routes/openapi.schemas.js";
import type {
  TradeInstrumentInsert,
  TradeInstrumentType,
  Mt700Input,
} from "./types.js";

export async function handleExportSwiftMt700(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const { id } = request.params as { id: string };
  const instrument = await db
    .select()
    .from(schema.tradeCreditInstruments)
    .where(eq(schema.tradeCreditInstruments.id, id))
    .get();

  if (!instrument) {
    return reply.code(404).send({ error: "Trade credit instrument not found" });
  }

  const swiftText = SwiftMessageService.generateMt700({
    instrumentReference: instrument.instrumentReference,
    senderBic: instrument.issuingBankBic,
    receiverBic: instrument.confirmingBankBic || "BSCHESMMXXX",
    issueDate: instrument.issueDate,
    expiryDate: instrument.expiryDate,
    expiryPlace: instrument.expiryPlace,
    applicantName: instrument.applicantName,
    beneficiaryName: instrument.beneficiaryName,
    currency: instrument.currency,
    creditAmount: instrument.creditAmount,
    tolerancePercentage: instrument.tolerancePercentage,
    confirmationInstructions:
      instrument.confirmationInstructions as Mt700Input["confirmationInstructions"],
    paymentTerms: instrument.paymentTerms as Mt700Input["paymentTerms"],
    tenorDays: instrument.tenorDays,
    portOfLoading: instrument.portOfLoading,
    portOfDischarge: instrument.portOfDischarge,
    latestShipmentDate: instrument.latestShipmentDate,
    goodsDescription: instrument.goodsDescriptionSummary,
    presentationPeriodDays: instrument.presentationPeriodDays,
  });

  reply.header("Content-Type", "text/plain; charset=utf-8");
  reply.header(
    "Content-Disposition",
    `attachment; filename="SWIFT_MT700_${instrument.instrumentReference}.txt"`,
  );
  return reply.send(swiftText);
}

export async function handleExportSwiftMt734(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const { id } = request.params as { id: string };
  const instrument = await db
    .select()
    .from(schema.tradeCreditInstruments)
    .where(eq(schema.tradeCreditInstruments.id, id))
    .get();

  if (!instrument) {
    return reply.code(404).send({ error: "Trade credit instrument not found" });
  }

  const discrepancies = await db
    .select()
    .from(schema.tradeDiscrepancies)
    .where(eq(schema.tradeDiscrepancies.instrumentId, id));

  const swiftText = SwiftMessageService.generateMt734({
    instrumentReference: instrument.instrumentReference,
    senderBic: instrument.confirmingBankBic || "BSCHESMMXXX",
    receiverBic: instrument.issuingBankBic,
    currency: instrument.currency,
    creditAmount: instrument.creditAmount,
    presentationDate: new Date().toISOString().split("T")[0],
    discrepancies: discrepancies.map((d) => ({
      discrepancyRuleCode: d.discrepancyRuleCode,
      articleReference: d.articleReference,
      description: d.description,
    })),
  });

  reply.header("Content-Type", "text/plain; charset=utf-8");
  reply.header(
    "Content-Disposition",
    `attachment; filename="SWIFT_MT734_REFUSAL_${instrument.instrumentReference}.txt"`,
  );
  return reply.send(swiftText);
}

export async function handlePresentationDossierPdf(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const { id } = request.params as { id: string };
  const instrument = await db
    .select()
    .from(schema.tradeCreditInstruments)
    .where(eq(schema.tradeCreditInstruments.id, id))
    .get();

  if (!instrument) {
    return reply.code(404).send({ error: "Trade credit instrument not found" });
  }

  const documents = await db
    .select()
    .from(schema.tradeCreditDocuments)
    .where(eq(schema.tradeCreditDocuments.instrumentId, id));

  const discrepancies = await db
    .select()
    .from(schema.tradeDiscrepancies)
    .where(eq(schema.tradeDiscrepancies.instrumentId, id));

  const pdfBuffer = await PDFService.generateTradeCreditPresentationDossierPdf({
    instrument,
    documents,
    discrepancies,
  });

  reply.header("Content-Type", "application/pdf");
  reply.header(
    "Content-Disposition",
    `inline; filename="Trade_Credit_Dossier_${instrument.instrumentReference}.pdf"`,
  );
  return reply.send(pdfBuffer);
}

export async function handleDiscrepancyReportPdf(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const { id } = request.params as { id: string };
  const instrument = await db
    .select()
    .from(schema.tradeCreditInstruments)
    .where(eq(schema.tradeCreditInstruments.id, id))
    .get();

  if (!instrument) {
    return reply.code(404).send({ error: "Trade credit instrument not found" });
  }

  const discrepancies = await db
    .select()
    .from(schema.tradeDiscrepancies)
    .where(eq(schema.tradeDiscrepancies.instrumentId, id));

  const pdfBuffer = await PDFService.generateUcpDiscrepancyAuditReportPdf({
    instrument,
    discrepancies,
  });

  reply.header("Content-Type", "application/pdf");
  reply.header(
    "Content-Disposition",
    `inline; filename="UCP600_Discrepancy_Audit_${instrument.instrumentReference}.pdf"`,
  );
  return reply.send(pdfBuffer);
}

export async function handleGuaranteeCertificatePdf(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const { id } = request.params as { id: string };
  const instrument = await db
    .select()
    .from(schema.tradeCreditInstruments)
    .where(eq(schema.tradeCreditInstruments.id, id))
    .get();

  if (!instrument) {
    return reply.code(404).send({ error: "Trade credit instrument not found" });
  }

  const pdfBuffer = await PDFService.generateDemandGuaranteeCertificatePdf({
    instrument,
  });

  reply.header("Content-Type", "application/pdf");
  reply.header(
    "Content-Disposition",
    `inline; filename="Demand_Guarantee_URDG758_${instrument.instrumentReference}.pdf"`,
  );
  return reply.send(pdfBuffer);
}

export async function handleParseSwiftMessage(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const { rawMessage } = request.body as { rawMessage: string };
  if (!rawMessage || typeof rawMessage !== "string" || !rawMessage.trim()) {
    return reply.code(400).send({
      error: "Validation error",
      message: "rawMessage is mandatory and cannot be empty",
    });
  }

  try {
    const parsed = SwiftMessageService.parseMtMessage(rawMessage);
    return reply.send(parsed);
  } catch (err: unknown) {
    return reply.code(400).send({
      error: "SWIFT parse error",
      message: (err as Error).message,
    });
  }
}

export async function handleGenerateMt760(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const body = request.body as Parameters<
    typeof SwiftMessageService.generateMt760
  >[0];
  if (
    !body.instrumentReference ||
    !body.senderBic ||
    !body.receiverBic ||
    !body.applicantName ||
    !body.beneficiaryName ||
    !body.guaranteeAmount
  ) {
    return reply.code(400).send({
      error: "Validation error",
      message:
        "instrumentReference, senderBic, receiverBic, applicantName, beneficiaryName, and guaranteeAmount are required",
    });
  }

  try {
    const rawMessage = SwiftMessageService.generateMt760(body);
    return reply.send({
      messageType: "MT760",
      instrumentReference: body.instrumentReference,
      rawMessage,
    });
  } catch (err: unknown) {
    return reply.code(400).send({
      error: "Generation error",
      message: (err as Error).message,
    });
  }
}

export async function handleIngestSwiftMt(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const { rawMessage, forceUpdate, applicantCompanyId } = request.body as {
    rawMessage: string;
    forceUpdate?: boolean;
    applicantCompanyId?: string;
  };

  if (!rawMessage || typeof rawMessage !== "string" || !rawMessage.trim()) {
    return reply.code(400).send({
      error: "Validation error",
      message: "rawMessage is mandatory",
    });
  }

  let parsed;
  try {
    parsed = SwiftMessageService.parseMtMessage(rawMessage);
  } catch (err: unknown) {
    return reply.code(400).send({
      error: "SWIFT parse error",
      message: (err as Error).message,
    });
  }

  const existing = await db
    .select()
    .from(schema.tradeCreditInstruments)
    .where(
      eq(
        schema.tradeCreditInstruments.instrumentReference,
        parsed.instrumentReference,
      ),
    )
    .get();

  if (existing && !forceUpdate) {
    return reply.code(409).send({
      error: "Instrument reference already exists",
      message: `Instrument with reference '${parsed.instrumentReference}' already exists in database. Pass forceUpdate: true to overwrite non-terminal state.`,
      instrumentId: existing.id,
      instrumentReference: existing.instrumentReference,
    });
  }

  const instrumentId = existing
    ? existing.id
    : `tci_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  const now = new Date().toISOString();

  if (parsed.messageType === "MT700") {
    const instrumentData: TradeInstrumentInsert = {
      id: instrumentId,
      instrumentReference: parsed.instrumentReference,
      instrumentType: "COMMERCIAL_LC_IRREVOCABLE",
      applicableRules: parsed.applicableRules,
      applicantCompanyId:
        applicantCompanyId || existing?.applicantCompanyId || null,
      applicantName: parsed.applicantName,
      beneficiaryName: parsed.beneficiaryName,
      beneficiaryCountry: "ES",
      issuingBankBic: parsed.header.senderBic || "UNKNOWN",
      issuingBankName: parsed.header.senderBic || "Issuing Bank",
      confirmingBankBic: parsed.header.receiverBic || null,
      confirmingBankName: parsed.header.receiverBic || null,
      currency: parsed.currency,
      creditAmount: parsed.creditAmount,
      tolerancePercentage: parsed.tolerancePercentage,
      issueDate: parsed.issueDate,
      latestShipmentDate: parsed.latestShipmentDate,
      expiryDate: parsed.expiryDate,
      expiryPlace: parsed.expiryPlace,
      portOfLoading: parsed.portOfLoading,
      portOfDischarge: parsed.portOfDischarge,
      goodsDescriptionSummary: parsed.goodsDescription,
      partialShipmentsAllowed: parsed.partialShipmentsAllowed,
      transhipmentAllowed: parsed.transhipmentAllowed,
      presentationPeriodDays: 21,
      confirmationInstructions: parsed.confirmationInstructions,
      paymentTerms: parsed.paymentTerms,
      tenorDays: parsed.tenorDays,
      status: existing ? existing.status : "ISSUED",
      remarks: `Ingested from SWIFT MT700 transmission. Documents required: ${parsed.requiredDocumentsSummary.length}`,
      updatedAt: now,
    };

    if (existing) {
      await db
        .update(schema.tradeCreditInstruments)
        .set(instrumentData)
        .where(eq(schema.tradeCreditInstruments.id, existing.id));
    } else {
      await db.insert(schema.tradeCreditInstruments).values(instrumentData);
    }

    await domainEventBus.publish(
      "trade-finance:swift-mt-ingested",
      instrumentId,
      {
        instrumentId,
        instrumentReference: parsed.instrumentReference,
        messageType: "MT700",
        creditAmount: parsed.creditAmount,
        currency: parsed.currency,
        applicantName: parsed.applicantName,
        beneficiaryName: parsed.beneficiaryName,
        isUpdate: !!existing,
      },
    );

    return reply.code(existing ? 200 : 201).send({
      success: true,
      instrumentId,
      instrumentReference: parsed.instrumentReference,
      messageType: "MT700",
      status: existing ? existing.status : "ISSUED",
      parsed,
    });
  } else {
    // MT760
    const instrumentData: TradeInstrumentInsert = {
      id: instrumentId,
      instrumentReference: parsed.instrumentReference,
      instrumentType: "DEMAND_GUARANTEE_URDG758",
      applicableRules: parsed.applicableRules,
      applicantCompanyId:
        applicantCompanyId || existing?.applicantCompanyId || null,
      applicantName: parsed.applicantName,
      beneficiaryName: parsed.beneficiaryName,
      beneficiaryCountry: "ES",
      issuingBankBic: parsed.header.senderBic || "UNKNOWN",
      issuingBankName: parsed.header.senderBic || "Issuing Bank",
      confirmingBankBic: parsed.header.receiverBic || null,
      confirmingBankName: parsed.header.receiverBic || null,
      currency: parsed.currency,
      creditAmount: parsed.guaranteeAmount,
      tolerancePercentage: 0,
      issueDate: parsed.issueDate,
      latestShipmentDate: parsed.expiryDate,
      expiryDate: parsed.expiryDate,
      expiryPlace: "Counters of Beneficiary Bank",
      portOfLoading: "N/A",
      portOfDischarge: "N/A",
      goodsDescriptionSummary: parsed.guaranteeTerms.slice(0, 200),
      partialShipmentsAllowed: false,
      transhipmentAllowed: false,
      presentationPeriodDays: 21,
      confirmationInstructions: "CONFIRM",
      paymentTerms: "SIGHT",
      tenorDays: 0,
      status: existing ? existing.status : "ISSUED",
      remarks: `Ingested from SWIFT MT760 demand guarantee. Purpose: ${parsed.purposeOfGuarantee}`,
      updatedAt: now,
    };

    if (existing) {
      await db
        .update(schema.tradeCreditInstruments)
        .set(instrumentData)
        .where(eq(schema.tradeCreditInstruments.id, existing.id));
    } else {
      await db.insert(schema.tradeCreditInstruments).values(instrumentData);
    }

    await domainEventBus.publish(
      "trade-finance:swift-mt-ingested",
      instrumentId,
      {
        instrumentId,
        instrumentReference: parsed.instrumentReference,
        messageType: "MT760",
        creditAmount: parsed.guaranteeAmount,
        currency: parsed.currency,
        applicantName: parsed.applicantName,
        beneficiaryName: parsed.beneficiaryName,
        isUpdate: !!existing,
      },
    );

    return reply.code(existing ? 200 : 201).send({
      success: true,
      instrumentId,
      instrumentReference: parsed.instrumentReference,
      messageType: "MT760",
      status: existing ? existing.status : "ISSUED",
      parsed,
    });
  }
}
