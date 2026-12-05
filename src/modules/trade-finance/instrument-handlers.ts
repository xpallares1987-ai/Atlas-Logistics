/**
 * @file instrument-handlers.ts
 * @description Handlers for Trade Finance instrument listing, issuance, UCP 600 validation, settlement, and fees.
 * @module @atlas/api/modules/trade-finance/instrument-handlers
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
  TradeInstrumentStatus,
  UcpAuditDocumentList,
  TradeFinanceFeeInput,
  CreateTradeInstrumentBody,
  CalculateFeesBody,
} from "./types.js";

export async function handleListInstruments(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const { type, status, q } = request.query as {
    type?: string;
    status?: string;
    q?: string;
  };

  const conditions: Array<SQL | undefined> = [];
  if (type && type !== "ALL") {
    conditions.push(
      eq(
        schema.tradeCreditInstruments.instrumentType,
        type as TradeInstrumentType,
      ),
    );
  }
  if (status && status !== "ALL") {
    conditions.push(
      eq(schema.tradeCreditInstruments.status, status as TradeInstrumentStatus),
    );
  }
  if (q) {
    conditions.push(
      or(
        like(schema.tradeCreditInstruments.instrumentReference, `%${q}%`),
        like(schema.tradeCreditInstruments.applicantName, `%${q}%`),
        like(schema.tradeCreditInstruments.beneficiaryName, `%${q}%`),
        like(schema.tradeCreditInstruments.issuingBankName, `%${q}%`),
      ),
    );
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const instruments = await db
    .select()
    .from(schema.tradeCreditInstruments)
    .where(whereClause)
    .orderBy(desc(schema.tradeCreditInstruments.createdAt));

  return reply.send(instruments);
}

export async function handleGetInstrumentById(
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

  const feeSchedule = await db
    .select()
    .from(schema.tradeFeeSchedules)
    .where(eq(schema.tradeFeeSchedules.instrumentId, id))
    .get();

  const swiftMessages = await db
    .select()
    .from(schema.tradeSwiftMessages)
    .where(eq(schema.tradeSwiftMessages.instrumentId, id));

  return reply.send({
    ...instrument,
    documents,
    discrepancies,
    feeSchedule,
    swiftMessages,
  });
}

export async function handleCreateInstrument(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const body = request.body as Partial<CreateTradeInstrumentBody>;
  const creditAmount = Number(body?.creditAmount);
  const missingFields = (
    [
      "applicantName",
      "beneficiaryName",
      "issuingBankBic",
      "issuingBankName",
      "issueDate",
      "latestShipmentDate",
      "expiryDate",
      "portOfLoading",
      "portOfDischarge",
      "goodsDescriptionSummary",
    ] as const
  ).filter(
    (field) =>
      typeof body?.[field] !== "string" || body[field].trim().length === 0,
  );

  if (
    missingFields.length > 0 ||
    !Number.isFinite(creditAmount) ||
    creditAmount <= 0
  ) {
    return reply.code(400).send({
      error: "INVALID_TRADE_INSTRUMENT_PAYLOAD",
      message:
        "Missing required trade credit instrument fields or invalid creditAmount",
      details:
        missingFields.length > 0
          ? { missingFields }
          : { creditAmount: "Must be a finite positive number" },
    });
  }

  const id = `lc_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

  const instrumentData: TradeInstrumentInsert = {
    id,
    instrumentReference:
      body.instrumentReference ||
      `LC-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`,
    instrumentType: body.instrumentType || "COMMERCIAL_LC_IRREVOCABLE",
    applicableRules: body.applicableRules || "UCP600",
    applicantCompanyId: body.applicantCompanyId || null,
    applicantName: body.applicantName as string,
    beneficiaryName: body.beneficiaryName as string,
    beneficiaryCountry: body.beneficiaryCountry || "ES",
    issuingBankBic: body.issuingBankBic as string,
    issuingBankName: body.issuingBankName as string,
    confirmingBankBic: body.confirmingBankBic || null,
    confirmingBankName: body.confirmingBankName || null,
    currency: body.currency || "EUR",
    creditAmount,
    tolerancePercentage: Number(body.tolerancePercentage ?? 5.0),
    issueDate: body.issueDate as string,
    latestShipmentDate: body.latestShipmentDate as string,
    expiryDate: body.expiryDate as string,
    expiryPlace: body.expiryPlace || "Counters of Beneficiary Bank",
    portOfLoading: body.portOfLoading as string,
    portOfDischarge: body.portOfDischarge as string,
    goodsDescriptionSummary: body.goodsDescriptionSummary as string,
    partialShipmentsAllowed: Boolean(body.partialShipmentsAllowed),
    transhipmentAllowed: Boolean(body.transhipmentAllowed),
    presentationPeriodDays: Number(body.presentationPeriodDays ?? 21),
    confirmationInstructions: body.confirmationInstructions || "CONFIRM",
    paymentTerms: body.paymentTerms || "SIGHT",
    tenorDays: Number(body.tenorDays ?? 0),
    status: body.status || "ISSUED",
    remarks: body.remarks || null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  await db.insert(schema.tradeCreditInstruments).values(instrumentData);

  domainEventBus.publish("trade-finance:instrument-issued", id, {
    instrumentId: id,
    instrumentType: "LETTER_OF_CREDIT",
    amount: Number(instrumentData.creditAmount),
    currency: instrumentData.currency ?? "EUR",
    applicantCompanyId:
      instrumentData.applicantCompanyId || "applicant_unknown",
    beneficiaryCompanyId: "beneficiary_unknown",
  });

  return reply.code(201).send(instrumentData);
}

export async function handleValidateUcp(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const { id } = request.params as { id: string };
  const { presentationDate } = (request.body ?? {}) as {
    presentationDate?: string;
  };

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

  const auditResult = UcpDiscrepancyValidatorService.auditPresentation(
    {
      instrumentReference: instrument.instrumentReference,
      currency: instrument.currency,
      creditAmount: instrument.creditAmount,
      tolerancePercentage: instrument.tolerancePercentage,
      issueDate: instrument.issueDate,
      latestShipmentDate: instrument.latestShipmentDate,
      expiryDate: instrument.expiryDate,
      presentationPeriodDays: instrument.presentationPeriodDays,
      portOfLoading: instrument.portOfLoading,
      portOfDischarge: instrument.portOfDischarge,
      goodsDescriptionSummary: instrument.goodsDescriptionSummary,
      presentationDate:
        presentationDate || new Date().toISOString().split("T")[0],
    },
    documents as unknown as UcpAuditDocumentList,
  );

  const newStatus = auditResult.isCompliant
    ? "ACCEPTED"
    : "DISCREPANCIES_FOUND";
  await db
    .update(schema.tradeCreditInstruments)
    .set({
      status: newStatus,
      updatedAt: new Date().toISOString(),
    })
    .where(eq(schema.tradeCreditInstruments.id, id));

  return reply.send({
    success: true,
    auditResult,
  });
}

export async function handleHonourSettlement(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const { id } = request.params as { id: string };
  const body = (request.body ?? {}) as {
    debtorIban?: string;
    debtorBic?: string;
    creditorIban?: string;
    creditorBic?: string;
  };

  try {
    const transmission =
      await swiftIso20022Service.generateTradeCreditSettlementPayment({
        instrumentId: id,
        debtorIban: body.debtorIban,
        debtorBic: body.debtorBic,
        creditorIban: body.creditorIban,
        creditorBic: body.creditorBic,
      });

    domainEventBus.publish("trade-finance:instrument-honoured", id, {
      instrumentId: id,
      transmissionId: transmission.id,
      transmissionNumber: transmission.transmissionNumber,
      totalAmount: transmission.totalAmount,
      currency: transmission.currency,
      settledAt: new Date().toISOString(),
    });

    return reply.code(200).send({
      success: true,
      instrumentId: id,
      transmissionId: transmission.id,
      transmissionNumber: transmission.transmissionNumber,
      totalAmount: transmission.totalAmount,
      currency: transmission.currency,
      messageType: transmission.messageType,
      status: transmission.status,
      payloadHashSha256: transmission.payloadHashSha256,
    });
  } catch (err: unknown) {
    const errorMessage =
      err instanceof Error ? err.message : "Error settling trade credit";
    const isNotFound = errorMessage.includes("not found");
    const statusCode = isNotFound ? 404 : 400;

    return reply.code(statusCode).send({
      error: isNotFound ? "Not Found" : "Settlement Error",
      message: errorMessage,
    });
  }
}

export async function handleCalculateFees(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const body = request.body as CalculateFeesBody;
  const feeInput: TradeFinanceFeeInput = {
    creditAmount: Number(body.creditAmount),
    currency: body.currency || "EUR",
    tenorDays: Number(body.tenorDays ?? 0),
    validityMonths: body.validityMonths
      ? Number(body.validityMonths)
      : undefined,
    openingFeeRatePct: body.openingFeeRatePct
      ? Number(body.openingFeeRatePct)
      : undefined,
    confirmationFeeRatePct: body.confirmationFeeRatePct
      ? Number(body.confirmationFeeRatePct)
      : undefined,
    discrepanciesCount: body.discrepanciesCount
      ? Number(body.discrepanciesCount)
      : 0,
    discrepancyFeeAmount: body.discrepancyFeeAmount
      ? Number(body.discrepancyFeeAmount)
      : undefined,
    amendmentsCount: body.amendmentsCount ? Number(body.amendmentsCount) : 0,
    amendmentFeeAmount: body.amendmentFeeAmount
      ? Number(body.amendmentFeeAmount)
      : undefined,
    paymentSettlementFeeAmount: body.paymentSettlementFeeAmount
      ? Number(body.paymentSettlementFeeAmount)
      : undefined,
  };
  const result = TradeFinanceFeeService.calculateFees(feeInput);

  return reply.send({
    success: true,
    feeCalculation: result,
  });
}
