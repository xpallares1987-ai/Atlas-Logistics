/**
 * @file cbam-certificates.handlers.ts
 * @description Fastify route handlers for definitive CBAM EEX carbon auction benchmark quotes, certificate lots, FIFO surrenders, and ISO 20022 pain.001 wire generation.
 * @module @atlas/api/modules/cbam/certificates-handlers
 */

import type { FastifyReply, FastifyRequest } from "fastify";
import { desc } from "drizzle-orm";
import { db } from "../../db/index.js";
import { cbamCertificateSurrenders } from "../../db/schema/index.js";
import { getErrorMessage } from "../../routes/openapi.schemas.js";
import { CbamCertificateService } from "./cbam-certificate.service.js";
import { CbamEexService } from "./cbam-eex.service.js";

export async function handleListEexQuotes(
  req: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const quotes = await CbamEexService.listQuotes();
    return reply.send(quotes);
  } catch (err: unknown) {
    req.log.error(err);
    return reply.status(500).send({
      error: "Database error",
      message: getErrorMessage(err),
    });
  }
}

export async function handleRecordEexQuote(
  req: FastifyRequest,
  reply: FastifyReply,
) {
  const body = req.body as {
    quoteWeek: string;
    validFrom: string;
    validUntil: string;
    auctionAveragePriceEur: number;
    source?: "EEX_AUCTION" | "COMMISSION_PUBLICATION" | "CONFIGURED_FALLBACK";
  };

  if (!body.quoteWeek || !body.validFrom || !body.validUntil) {
    return reply.status(400).send({
      error: "Validation error",
      message:
        "Missing mandatory fields: quoteWeek, validFrom, and validUntil are required.",
    });
  }

  try {
    const recorded = await CbamEexService.recordQuote(body);
    return reply.status(201).send(recorded);
  } catch (err: unknown) {
    req.log.error(err);
    return reply.status(500).send({
      error: "Quote recording error",
      message: getErrorMessage(err),
    });
  }
}

export async function handleResolveActiveEexQuote(
  req: FastifyRequest,
  reply: FastifyReply,
) {
  const query = req.query as { date?: string };
  const targetDate = query.date ? new Date(query.date) : new Date();

  try {
    const resolved = await CbamEexService.resolveActiveQuote(targetDate);
    return reply.send(resolved);
  } catch (err: unknown) {
    req.log.error(err);
    return reply.status(500).send({
      error: "Resolution error",
      message: getErrorMessage(err),
    });
  }
}

export async function handleGetCbamCertificateInventory(
  req: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const summary = await CbamCertificateService.getInventorySummary();
    const lots = await CbamCertificateService.listInventory();
    return reply.send({ summary, lots });
  } catch (err: unknown) {
    req.log.error(err);
    return reply.status(500).send({
      error: "Database error",
      message: getErrorMessage(err),
    });
  }
}

export async function handlePurchaseCbamCertificateLot(
  req: FastifyRequest,
  reply: FastifyReply,
) {
  const body = req.body as {
    lotReference: string;
    purchaseDate: string;
    ncaRegistryAccountId: string;
    quantityPurchased: number;
    unitPriceEur: number;
    paymentReference?: string;
  };

  if (
    !body.lotReference ||
    !body.purchaseDate ||
    !body.ncaRegistryAccountId ||
    !body.quantityPurchased ||
    !body.unitPriceEur
  ) {
    return reply.status(400).send({
      error: "Validation error",
      message:
        "Missing required fields: lotReference, purchaseDate, ncaRegistryAccountId, quantityPurchased, and unitPriceEur.",
    });
  }

  try {
    const lot = await CbamCertificateService.purchaseLot(body);
    return reply.status(201).send(lot);
  } catch (err: unknown) {
    req.log.error(err);
    return reply.status(500).send({
      error: "Lot registration error",
      message: getErrorMessage(err),
    });
  }
}

export async function handleGenerateLotPaymentOrder(
  req: FastifyRequest,
  reply: FastifyReply,
) {
  const { id } = req.params as { id: string };
  const body = req.body as {
    debtorName: string;
    debtorIban: string;
    debtorBic: string;
    creditorNcaName?: string;
    creditorNcaIban?: string;
    creditorNcaBic?: string;
  };

  if (!body.debtorName || !body.debtorIban || !body.debtorBic) {
    return reply.status(400).send({
      error: "Validation error",
      message:
        "debtorName, debtorIban, and debtorBic are mandatory to generate ISO 20022 wire.",
    });
  }

  try {
    const paymentOrder = CbamCertificateService.generatePaymentOrderXml({
      lotId: id,
      ...body,
    });

    return reply.send({
      lotId: id,
      messageId: paymentOrder.messageId,
      messageType: "PAIN_001",
      ["schema"]: "pain.001.001.09",
      xml: paymentOrder.xml,
    });
  } catch (err: unknown) {
    req.log.error(err);
    return reply.status(500).send({
      error: "Payment order generation error",
      message: getErrorMessage(err),
    });
  }
}

export async function handleSurrenderCbamCertificates(
  req: FastifyRequest,
  reply: FastifyReply,
) {
  const { id } = req.params as { id: string };
  const body = req.body as {
    verifierName: string;
    verifierAccreditationNumber: string;
    verificationReportId: string;
    surrenderDate?: string;
  };

  if (
    !body.verifierName ||
    !body.verifierAccreditationNumber ||
    !body.verificationReportId
  ) {
    return reply.status(400).send({
      error: "Validation error",
      message:
        "verifierName, verifierAccreditationNumber, and verificationReportId are required (EU Reg 2023/956 Art. 8).",
    });
  }

  try {
    const result = await CbamCertificateService.surrenderCertificates({
      declarationId: id,
      ...body,
    });

    return reply.send({
      success: true,
      message: "CBAM certificates surrendered successfully.",
      result,
    });
  } catch (err: unknown) {
    const errMsg = getErrorMessage(err);
    if (errMsg.includes("not found")) {
      return reply.status(404).send({ error: errMsg });
    }
    if (
      errMsg.includes("INSUFFICIENT_CBAM_CERTIFICATES") ||
      errMsg.includes("already been surrendered") ||
      errMsg.includes("compliance violation")
    ) {
      return reply.status(400).send({ error: errMsg });
    }
    req.log.error(err);
    return reply.status(500).send({
      error: "Surrender execution error",
      message: errMsg,
    });
  }
}

export async function handleListCbamSurrenders(
  req: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const surrenders = await db
      .select()
      .from(cbamCertificateSurrenders)
      .orderBy(desc(cbamCertificateSurrenders.createdAt));
    return reply.send(surrenders);
  } catch (err: unknown) {
    req.log.error(err);
    return reply.status(500).send({
      error: "Database error",
      message: getErrorMessage(err),
    });
  }
}

export async function handleGenerateSurrenderPaymentOrder(
  req: FastifyRequest,
  reply: FastifyReply,
) {
  const { id } = req.params as { id: string };
  const body = req.body as {
    debtorName: string;
    debtorIban: string;
    debtorBic: string;
    creditorNcaName?: string;
    creditorNcaIban?: string;
    creditorNcaBic?: string;
  };

  if (!body.debtorName || !body.debtorIban || !body.debtorBic) {
    return reply.status(400).send({
      error: "Validation error",
      message:
        "debtorName, debtorIban, and debtorBic are mandatory to generate ISO 20022 surrender settlement wire.",
    });
  }

  try {
    const result =
      await CbamCertificateService.generateSurrenderPaymentOrderXml({
        surrenderId: id,
        ...body,
      });

    return reply.send({
      surrenderId: id,
      surrenderReference: result.surrenderReference,
      messageId: result.messageId,
      messageType: "PAIN_001",
      ["schema"]: "pain.001.001.09",
      totalAmountEur: result.totalAmountEur,
      xml: result.xml,
    });
  } catch (err: unknown) {
    const errMsg = getErrorMessage(err);
    if (errMsg.includes("not found")) {
      return reply.status(404).send({ error: errMsg });
    }
    req.log.error(err);
    return reply.status(500).send({
      error: "Surrender payment order generation error",
      message: errMsg,
    });
  }
}
