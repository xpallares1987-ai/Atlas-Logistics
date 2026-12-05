/**
 * @file booking-handlers.ts
 * @description Handlers for quote acceptance-to-booking conversion, tariff resolution, early rate invalidation, and margin checks.
 * @module @atlas/routes/quotes/booking-handlers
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
import { toCents, fromCents } from "../../lib/money.js";
import {
  createBookingRequest,
  confirmBookingToShipment,
} from "../../services/booking-lifecycle.service.js";
import { recordEscrowDeposit } from "../../modules/smart-contracts/smart-contracts.routes.js";
import { DcsaHubService } from "../../services/dcsa/dcsa-hub.service.js";
import { TariffResolutionService } from "../../services/pricing/tariff-resolution.service.js";
import { type QuoteParams, type AcceptAndBookBody } from "./types.js";

export async function handleAcceptAndBookQuote(
  request: FastifyRequest<{ Params: QuoteParams; Body: AcceptAndBookBody }>,
  reply: FastifyReply,
) {
  try {
    const { id } = request.params;
    const body = request.body || {};

    let quoteRecord: typeof quotes.$inferSelect | null = null;
    const existingQuotes = await db
      .select()
      .from(quotes)
      .where(eq(quotes.id, id))
      .limit(1);

    if (existingQuotes.length > 0) {
      quoteRecord = existingQuotes[0];
      await db
        .update(quotes)
        .set({ status: "ACCEPTED", updatedAt: new Date() })
        .where(eq(quotes.id, id));
      quoteRecord.status = "ACCEPTED";
    } else {
      // Dynamic in-memory quote initialization if not previously persisted
      const quoteId = id && id !== "dynamic" && id !== "new" ? id : uuidv4();
      const quoteNumber =
        body.quoteNumber ||
        `QT-2026-${Math.floor(10000 + Math.random() * 90000)}`;

      // A tenant-bound caller can only book a new quote for itself.
      const customerId = tenantOwnerForWrite(body.customerId);
      if (!customerId) {
        return reply.code(400).send({
          error: "customerId is required to book a quote that is not saved",
        });
      }

      const newQuote = await db
        .insert(quotes)
        .values({
          id: quoteId,
          quoteNumber,
          customerId,
          originLocationId: body.originLocationId || null,
          destinationLocationId: body.destinationLocationId || null,
          equipment: body.equipment || "40HC",
          buyRateTotalCents: toCents(
            Number(
              body.buyRateTotal ??
                (body.rateAmount ? body.rateAmount * 0.85 : 2000),
            ),
          ),
          sellMarginCents: toCents(
            Number(
              body.sellMargin ??
                (body.rateAmount ? body.rateAmount * 0.15 : 450),
            ),
          ),
          sellRateTotalCents: toCents(
            Number(body.sellRateTotal ?? (body.rateAmount || 2450)),
          ),
          status: "ACCEPTED",
          validTo: body.validTo
            ? new Date(body.validTo)
            : new Date(Date.now() + 30 * 86400000),
          createdAt: new Date(),
          updatedAt: new Date(),
        })
        .returning();
      quoteRecord = newQuote[0];
    }

    const origin = body.origin || quoteRecord?.originLocationId || "CNSHA";
    const destination =
      body.destination || quoteRecord?.destinationLocationId || "NLRTM";
    const carrier = body.carrier || "Maersk";
    const equipment = body.equipment || quoteRecord?.equipment || "40HC";
    const commodity =
      body.commodityDescription ||
      body.commodity ||
      "General Commercial Merchandise";
    const weight = Number(body.grossWeightKg || body.weight || 18500);
    const shipper = body.shipperName || "Atlas Global Shipper S.A.";
    const consignee = body.consigneeName || "Continental Distribution Hub Ltd";
    const rateAmount = Number(
      body.rateAmount ||
        (quoteRecord ? fromCents(quoteRecord.sellRateTotalCents) : 0) ||
        2450,
    );
    const currency = body.currency || "USD";
    const paymentMode: "ESCROW_SMART_CONTRACT" | "NET_30_CREDIT" =
      body.paymentMode === "NET_30_CREDIT"
        ? "NET_30_CREDIT"
        : "ESCROW_SMART_CONTRACT";

    // 1. Create booking request. The booking (and the shipment it is
    // confirmed into) belongs to the quote's customer, never the default.
    const createdBooking = await createBookingRequest({
      customerId: quoteRecord?.customerId || undefined,
      origin,
      destination,
      carrier,
      equipment,
      commodity,
      commodities: [{ description: commodity, grossWeightKg: weight }],
      weight,
      customerName: shipper,
      consigneeName: consignee,
      rateAmount,
      currency,
      transitDays: Number(body.transitDays || 28),
      status: "PENDING",
      drayageQuote:
        typeof body.drayageQuote === "object" && body.drayageQuote !== null
          ? body.drayageQuote
          : null,
      haulierAddressId: body.haulierAddressId || undefined,
      drayageDestinationAddressId:
        body.drayageDestinationAddressId || undefined,
    });

    // 2. Confirm ocean booking assigning vessel, voyage, container, and cut-off
    const confirmed = await confirmBookingToShipment(createdBooking.id, {
      shipperName: shipper,
      consigneeName: consignee,
      vesselName: body.vesselName,
      voyageNumber: body.voyageNumber,
      containerNumber: body.containerNumber,
      sealNumber: body.sealNumber,
      haulierAddressId: body.haulierAddressId || undefined,
      drayageDestinationAddressId:
        body.drayageDestinationAddressId || undefined,
    });

    // 3. Process payment modality: Smart Contract Escrow vs. Net-30
    let escrowBlock: unknown = null;
    let proformaInvoiceNumber: string | null = null;

    if (paymentMode === "ESCROW_SMART_CONTRACT") {
      escrowBlock = recordEscrowDeposit({
        contractId: `escrow_${confirmed.shipment?.id || createdBooking.id}`,
        eblNumber: `EBL-${confirmed.shipment?.trackingNumber || createdBooking.referenceNumber}`,
        sender: shipper,
        amountUsd: rateAmount,
        details: `Escrow deposit secured for freight booking ${createdBooking.referenceNumber}. Automated release via DCSA oracle (CUSTOMS_CLEARED / CONTAINER_DISCHARGED).`,
        metadata: {
          bookingReference: createdBooking.referenceNumber,
          carrierBookingNumber: confirmed.booking?.carrierBookingNumber,
          shipmentId: confirmed.shipment?.id,
          paymentMode: "ESCROW_SMART_CONTRACT",
        },
      });
    } else {
      proformaInvoiceNumber = `INV-PRO-${Date.now().toString().slice(-6)}`;
    }

    // 4. Dispatch / simulate DCSA 3.0 Telemetry Event
    let dcsaSimResult: Awaited<
      ReturnType<typeof DcsaHubService.simulateCarrierEvent>
    > | null = null;
    try {
      let scac: "MSCU" | "MAEU" | "CMDU" | "HLCU" = "MAEU";
      const carrierUpper = (carrier || "").toUpperCase();
      if (carrierUpper.includes("MSC")) scac = "MSCU";
      else if (carrierUpper.includes("CMA")) scac = "CMDU";
      else if (carrierUpper.includes("HAPAG")) scac = "HLCU";

      dcsaSimResult = await DcsaHubService.simulateCarrierEvent({
        carrierCode: scac,
        eventType: "SHIPMENT",
        eventTypeCode: "CONF",
        bookingReference:
          confirmed.booking?.carrierBookingNumber ||
          createdBooking.referenceNumber ||
          undefined,
        containerNumber: confirmed.container?.containerNumber ?? undefined,
        locode: origin,
      });
    } catch (dcsaErr: unknown) {
      request.log.warn(
        { err: dcsaErr },
        "DCSA carrier event simulation notice",
      );
    }

    const cutOffDateStr =
      (confirmed.booking as { cutOffDate?: string | null })?.cutOffDate ||
      new Date(Date.now() + 4 * 86400000).toISOString().split("T")[0];

    return reply.send({
      success: true,
      message: "Quote accepted and ocean booking issued successfully",
      quote: {
        id: quoteRecord?.id,
        quoteNumber: quoteRecord?.quoteNumber,
        status: "ACCEPTED",
      },
      booking: {
        id: createdBooking.id,
        referenceNumber: createdBooking.referenceNumber,
        carrierBookingNumber: confirmed.booking?.carrierBookingNumber,
        carrier: confirmed.booking?.carrier,
        vessel: confirmed.shipment?.vesselName || confirmed.booking?.vessel,
        voyage: confirmed.shipment?.voyageNumber || confirmed.booking?.voyage,
        origin: createdBooking.origin,
        destination: createdBooking.destination,
        equipment: createdBooking.equipment,
        cutOffDate: cutOffDateStr,
        containerNumber: confirmed.container?.containerNumber,
        sealNumber: confirmed.container?.sealNumber,
        drayageOrder: confirmed.drayageOrder || null,
      },
      shipment: confirmed.shipment,
      drayageOrder: confirmed.drayageOrder || null,
      payment: {
        mode: paymentMode,
        escrowBlock:
          paymentMode === "ESCROW_SMART_CONTRACT" ? escrowBlock : null,
        proformaInvoiceNumber,
        amount: rateAmount,
        currency,
      },
      edi: {
        dcsaEvent: dcsaSimResult?.event,
        signature: dcsaSimResult?.signature,
        verified: dcsaSimResult?.verification?.verified ?? true,
      },
      links: {
        shipment360Url: `/shipment-360?id=${confirmed.shipment?.id || createdBooking.id}`,
        ediHubUrl: `/edi?ref=${confirmed.booking?.carrierBookingNumber || createdBooking.referenceNumber}`,
        smartContractsUrl: `/smart-contracts`,
        drayageHubUrl: `/drayage`,
        quotePdfUrl: `/api/quotes/${quoteRecord?.id}/pdf`,
      },
    });
  } catch (error: unknown) {
    if (error instanceof TenantAccessDeniedError) {
      return reply.code(403).send({ error: error.message });
    }
    request.log.error(error, "Error in accept-and-book quote");
    const message =
      error instanceof Error ? error.message : "Internal Server Error";
    return reply.code(500).send({ error: message });
  }
}

export async function handleResolveQuoteTariff(
  request: FastifyRequest<{
    Body: {
      originLocode: string;
      destinationLocode: string;
      containerType?: string;
      etd: string;
      carrierId?: string;
      containerCount?: number;
      targetCurrency?: string;
      currentBunkerPrice?: number;
    };
  }>,
  reply: FastifyReply,
) {
  try {
    const {
      originLocode,
      destinationLocode,
      containerType = "40HC",
      etd,
      carrierId,
      containerCount = 1,
      targetCurrency = "USD",
      currentBunkerPrice,
    } = request.body || {};

    if (!originLocode || !destinationLocode || !etd) {
      return reply.code(400).send({
        error:
          "originLocode, destinationLocode, and etd are required parameters.",
      });
    }

    const ratedQuotes = await TariffResolutionService.resolveRatesForETD({
      originLocode,
      destinationLocode,
      containerType,
      etd,
      carrierId,
      containerCount,
      targetCurrency,
      currentBunkerPrice,
    });

    return reply.send({
      success: true,
      count: ratedQuotes.length,
      quotes: ratedQuotes,
    });
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "Internal Server Error";
    return reply.code(500).send({ error: message });
  }
}

export async function handleInvalidateRateEarly(
  request: FastifyRequest<{ Params: { id: string } }>,
  reply: FastifyReply,
) {
  try {
    const { id } = request.params;
    const result = await TariffResolutionService.invalidateRateEarly(id);
    return reply.send({
      success: true,
      message: "Rate invalidated early according to append-only policy",
      result,
    });
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "Internal Server Error";
    const code =
      error instanceof Error && error.message.includes("not found") ? 404 : 500;
    return reply.code(code).send({ error: message });
  }
}

export async function handleValidateQuoteMargin(
  request: FastifyRequest<{
    Body: {
      buyRateTotal: number;
      sellRateTotal: number;
      minMarginPercent?: number;
      currency?: string;
    };
  }>,
  reply: FastifyReply,
) {
  try {
    const {
      buyRateTotal,
      sellRateTotal,
      minMarginPercent = 15.0,
      currency = "USD",
    } = request.body || {};

    if (buyRateTotal === undefined || sellRateTotal === undefined) {
      return reply.code(400).send({
        error: "buyRateTotal and sellRateTotal are required numbers.",
      });
    }

    const marginResult = TariffResolutionService.evaluateQuoteMargin(
      buyRateTotal,
      sellRateTotal,
      minMarginPercent,
      currency,
    );

    return reply.send({
      success: true,
      margin: marginResult,
    });
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "Internal Server Error";
    return reply.code(500).send({ error: message });
  }
}
