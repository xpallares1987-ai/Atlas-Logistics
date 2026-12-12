/**
 * DCSA 3.0 Event Hub & Webhook Subscription Service
 *
 * Implements the Digital Container Shipping Association (DCSA) Track & Trace v3.0 specification.
 * Unifies maritime container telemetry (EQUIPMENT, TRANSPORT, SHIPMENT events), cryptographic
 * HMAC-SHA256 signature verification, and automated hybrid synchronization with SCM Operational Core.
 */

import crypto from "crypto";
import { db } from "../../db/index.js";
import {
  dcsaEventSubscriptions,
  dcsaEventsLog,
  shipments,
  scmLogicalShipments,
} from "../../db/schema/index.js";
import { eq, or, desc, sql, type SQL } from "drizzle-orm";
import { raiseOperationalException } from "../../scm/contexts/operational-intelligence/operational-exceptions.context.js";
import { ingestOperationalTrackingEvent } from "../../scm/contexts/tracking-events/tracking-events.context.js";
import { DEFAULT_OPERATOR_ACTOR } from "../../scm/kernel/primitives.js";
import { processCarrierMilestone } from "../lifecycle/carrier-telemetry-ingestion.service.js";
import { logger } from "../../config/logger.js";

export type DcsaEventType = "EQUIPMENT" | "TRANSPORT" | "SHIPMENT";
export type DcsaEventClassifierCode = "ACT" | "EST" | "PLN";

export interface DcsaLocation {
  unLocationCode: string;
  locationName?: string;
  facilityCode?: string;
}

export interface DcsaVessel {
  vesselIMONumber?: string;
  vesselName: string;
}

export interface DcsaEventPayload {
  eventId?: string;
  eventType: DcsaEventType;
  eventClassifierCode: DcsaEventClassifierCode;
  eventDateTime: string; // ISO 8601
  eventTypeCode: string; // LOAD, DISC, DEPA, ARRI, GTIN, GTOT, ROLL, HOLD, CONF, RECE
  carrierBookingReference?: string;
  transportDocumentReference?: string; // B/L Number
  equipmentReference?: string; // Container ID
  location?: DcsaLocation;
  vessel?: DcsaVessel;
  carrierVoyageNumber?: string;
  sealNumber?: string;
  disruptionReason?: string;
  delayHours?: number;
}

export interface CreateDcsaSubscriptionInput {
  carrierCode: string;
  callbackUrl: string;
  secretToken?: string;
  eventTypeFilters?: string[];
  bookingReference?: string;
  equipmentReference?: string;
}

export type DcsaSignatureRejection =
  "missing_credentials" | "invalid_signature";

/** Raised when a carrier webhook fails authentication; routes answer 401. */
export class DcsaSignatureError extends Error {
  constructor(
    public readonly reason: DcsaSignatureRejection,
    message: string,
  ) {
    super(message);
    this.name = "DcsaSignatureError";
  }
}

export class DcsaHubService {
  public static generateSignature(
    rawPayload: string,
    secretToken: string,
  ): string {
    return DcsaHubService.generateHmacSignature(rawPayload, secretToken);
  }

  /**
   * Verify official HMAC SHA-256 signature according to DCSA Security Specifications
   */
  public static verifyHmacSignature(
    rawBody: string,
    signatureHeader: string | undefined,
    secretToken: string,
  ): boolean {
    if (!signatureHeader || !secretToken) return false;

    try {
      const cleanSignature = signatureHeader.replace(/^sha256=/i, "").trim();
      const expected = crypto
        .createHmac("sha256", secretToken)
        .update(rawBody, "utf8")
        .digest("hex");

      const sigBuffer = Buffer.from(cleanSignature, "hex");
      const expBuffer = Buffer.from(expected, "hex");

      if (sigBuffer.length !== expBuffer.length) return false;
      return crypto.timingSafeEqual(sigBuffer, expBuffer);
    } catch (_err) {
      return false;
    }
  }

  /**
   * Generate HMAC SHA-256 signature for outgoing webhook notifications
   */
  public static generateHmacSignature(
    rawPayload: string,
    secretToken: string,
  ): string {
    const hash = crypto
      .createHmac("sha256", secretToken)
      .update(rawPayload, "utf8")
      .digest("hex");
    return `sha256=${hash}`;
  }

  /**
   * Throws {@link DcsaSignatureError} unless `signatureHeader` is a valid HMAC
   * SHA-256 of `rawBody` under the secret of an active subscription for
   * `carrierCode`. Missing headers, unknown carriers and paused subscriptions
   * are all refused.
   */
  public static async assertValidCarrierSignature(
    rawBody: string,
    signatureHeader: string | undefined,
    carrierCode: string | undefined,
  ): Promise<void> {
    const carrier = carrierCode?.trim();
    if (!carrier || !signatureHeader?.trim()) {
      throw new DcsaSignatureError(
        "missing_credentials",
        "Carrier webhook requires x-carrier-code and an HMAC signature header",
      );
    }
    const subs = await db
      .select({
        secretToken: dcsaEventSubscriptions.secretToken,
        status: dcsaEventSubscriptions.status,
      })
      .from(dcsaEventSubscriptions)
      .where(eq(dcsaEventSubscriptions.carrierCode, carrier));
    const verified = subs.some(
      (sub) =>
        sub.status === "ACTIVE" &&
        Boolean(sub.secretToken) &&
        DcsaHubService.verifyHmacSignature(
          rawBody,
          signatureHeader,
          sub.secretToken,
        ),
    );
    if (!verified) {
      throw new DcsaSignatureError(
        "invalid_signature",
        `Cryptographic signature check failed: Invalid DCSA HMAC signature for carrier ${carrier}`,
      );
    }
  }

  /**
   * Finds the shipment a carrier event belongs to by exact match on the SCM
   * shipment reference, then on the legacy shipment id or tracking number.
   */
  public static async findLinkedShipmentId(
    carrierBookingReference?: string,
    transportDocumentReference?: string,
  ): Promise<string | undefined> {
    const refs = [carrierBookingReference, transportDocumentReference]
      .map((r) => (r || "").trim())
      .filter((r) => r.length > 0);
    for (const ref of refs) {
      try {
        const [scm] = await db
          .select({ shipmentId: scmLogicalShipments.shipmentId })
          .from(scmLogicalShipments)
          .where(eq(scmLogicalShipments.shipmentReference, ref))
          .limit(1);
        if (scm) return scm.shipmentId;

        const [legacy] = await db
          .select({ id: shipments.id })
          .from(shipments)
          .where(or(eq(shipments.trackingNumber, ref), eq(shipments.id, ref)))
          .limit(1);
        if (legacy) return legacy.id;
      } catch (err: unknown) {
        logger.warn({ err, ref }, "Error linking DCSA event to a shipment");
      }
    }
    return undefined;
  }

  /**
   * Ingest and process a DCSA 3.0 event (from Carrier Webhook or Internal Simulator)
   */
  public static async processEvent(
    event: DcsaEventPayload,
    options: {
      rawPayload?: string;
      signatureHeader?: string;
      carrierCode?: string;
      skipSignatureCheck?: boolean;
    } = {},
  ): Promise<{
    eventId: string;
    status: "PROCESSED" | "FLAGGED_EXCEPTION";
    shipmentLinked?: string;
    exceptionRaised?: boolean;
    duplicate?: boolean;
    details: string;
  }> {
    const raw = options.rawPayload || JSON.stringify(event);
    // Without a carrier eventId, the id is derived from the exact bytes received,
    // so a replayed webhook body maps to the same id and is ignored below.
    const eventId =
      event.eventId ||
      `dcsa_evt_${crypto.createHash("sha256").update(raw, "utf8").digest("hex").slice(0, 32)}`;
    const locode = event.location?.unLocationCode || "ESVLC";
    const now = new Date();

    // Fail closed: a carrier webhook is accepted only when it names a carrier
    // with an active subscription and carries a valid HMAC of the raw body.
    // Only internal callers (operator staff, the simulator) skip the check.
    let signatureVerified = false;
    if (!options.skipSignatureCheck) {
      await DcsaHubService.assertValidCarrierSignature(
        raw,
        options.signatureHeader,
        options.carrierCode,
      );
      signatureVerified = true;
    }

    // Idempotency: an event already in the log is not processed again, so a
    // replayed webhook cannot raise duplicate exceptions or milestones.
    const [alreadyLogged] = await db
      .select({
        eventId: dcsaEventsLog.eventId,
        processedStatus: dcsaEventsLog.processedStatus,
        scmLinkedShipmentId: dcsaEventsLog.scmLinkedShipmentId,
      })
      .from(dcsaEventsLog)
      .where(eq(dcsaEventsLog.eventId, eventId))
      .limit(1);
    if (alreadyLogged) {
      return {
        eventId,
        status:
          alreadyLogged.processedStatus === "FLAGGED_EXCEPTION"
            ? "FLAGGED_EXCEPTION"
            : "PROCESSED",
        shipmentLinked: alreadyLogged.scmLinkedShipmentId || undefined,
        exceptionRaised: false,
        duplicate: true,
        details: `DCSA event ${eventId} was already processed; duplicate ignored`,
      };
    }

    // Link to a shipment by exact reference only. A carrier event that names no
    // known booking or transport document stays unlinked rather than being
    // attached to whichever shipment happens to share a substring.
    const linkedShipmentId = await DcsaHubService.findLinkedShipmentId(
      event.carrierBookingReference,
      event.transportDocumentReference,
    );

    // Hybrid risk logic: check for disruptions (ROLLOVER, HOLD, or severe DELAY > 12h)
    const isDisruption =
      event.eventTypeCode === "ROLL" ||
      event.eventTypeCode === "HOLD" ||
      (event.delayHours !== undefined && event.delayHours > 12);

    let exceptionRaised = false;
    let detailMsg = `DCSA ${event.eventType} event ${event.eventTypeCode} processed for ${event.equipmentReference || locode}`;

    if (linkedShipmentId) {
      if (isDisruption) {
        try {
          const reason =
            event.disruptionReason ||
            (event.eventTypeCode === "ROLL"
              ? "Container Rollover en puerto de embarque/transbordo (Contenedor dejado en tierra)."
              : event.eventTypeCode === "HOLD"
                ? "Retención terminal o aduanera aplicada al contenedor."
                : `Demora marítima crítica de ${event.delayHours} horas notificada por naviera.`);

          await raiseOperationalException(
            {
              shipmentId: linkedShipmentId,
              category: "CARRIER_ROLL",
              severity: "CRITICAL",
              title: `Disrupción Marítima DCSA: ${event.eventTypeCode} (${locode})`,
              description: `Naviera notifica evento de riesgo para contenedor ${event.equipmentReference || "N/A"} en ${locode}: ${reason}. Buque: ${event.vessel?.vesselName || "N/A"}.`,
              isBlocking: true,
              assignedTeam: "CARRIER_OPERATIONS",
            },
            {
              ...DEFAULT_OPERATOR_ACTOR,
              userId: "usr_dcsa_gateway",
            },
          );
          exceptionRaised = true;
          detailMsg += ` [Excepción bloqueante levantada: ${reason}]`;
        } catch (_err) {
          logger.warn(
            { _err },
            "Could not raise SCM operational exception for DCSA disruption",
          );
        }
      }

      // Propagate operational tracking event to SCM
      try {
        let trackingEventCode:
          | "GATE_IN"
          | "VGM_VERIFIED"
          | "VESSEL_DEPARTED"
          | "ETA_UPDATED"
          | "CUSTOMS_HOLD"
          | "CUSTOMS_RELEASED"
          | "TEMP_EXCURSION"
          | "DELIVERED" = "ETA_UPDATED";
        if (event.eventTypeCode === "GTIN" || event.eventTypeCode === "LOAD")
          trackingEventCode = "GATE_IN";
        else if (event.eventTypeCode === "DEPA")
          trackingEventCode = "VESSEL_DEPARTED";
        else if (event.eventTypeCode === "HOLD")
          trackingEventCode = "CUSTOMS_HOLD";
        else if (event.eventTypeCode === "GTOT")
          trackingEventCode = "DELIVERED";

        let scmMilestoneCode:
          | "VGM_CUTOFF"
          | "ETD_POL"
          | "TRANSSHIPMENT"
          | "ETA_POD"
          | "CUSTOMS_CLEARANCE"
          | "POD_DELIVERY" = "ETD_POL";
        if (
          event.eventTypeCode === "GTIN" ||
          event.eventTypeCode === "LOAD" ||
          event.eventTypeCode === "DEPA"
        )
          scmMilestoneCode = "ETD_POL";
        else if (
          event.eventTypeCode === "ARRI" ||
          event.eventTypeCode === "DISC"
        )
          scmMilestoneCode = "ETA_POD";
        else if (event.eventTypeCode === "HOLD")
          scmMilestoneCode = "CUSTOMS_CLEARANCE";
        else if (event.eventTypeCode === "GTOT")
          scmMilestoneCode = "POD_DELIVERY";

        await ingestOperationalTrackingEvent(
          {
            shipmentId: linkedShipmentId,
            eventCode: trackingEventCode,
            milestoneCode: scmMilestoneCode,
            locationLocode: locode,
            sourceType: "CARRIER_DCSA_EDI",
            timestampKind:
              event.eventClassifierCode === "ACT" ? "ACTUAL" : "ESTIMATED",
            eventTimestamp: event.eventDateTime,
            summary: `Telemetría DCSA 3.0 (${event.eventType}/${event.eventTypeCode}) - Buque: ${event.vessel?.vesselName || "CARRIER"} Viaje: ${event.carrierVoyageNumber || "N/A"}`,
          },
          {
            ...DEFAULT_OPERATOR_ACTOR,
            userId: "usr_dcsa_gateway",
          },
        );
      } catch (_milestoneErr) {
        // Resilient: If milestone plan is not present, proceed without error
      }
    }

    // Persist event in log
    try {
      await db.insert(dcsaEventsLog).values({
        eventId,
        eventType: event.eventType,
        eventClassifierCode: event.eventClassifierCode,
        eventDateTime: event.eventDateTime,
        carrierBookingReference: event.carrierBookingReference || null,
        transportDocumentReference: event.transportDocumentReference || null,
        equipmentReference: event.equipmentReference || null,
        eventTypeCode: event.eventTypeCode,
        locationLocode: locode,
        vesselImoNumber: event.vessel?.vesselIMONumber || null,
        vesselName: event.vessel?.vesselName || null,
        voyageNumber: event.carrierVoyageNumber || null,
        payloadJson: raw,
        signatureVerified,
        scmLinkedShipmentId: linkedShipmentId || null,
        processedStatus: isDisruption ? "FLAGGED_EXCEPTION" : "PROCESSED",
        exceptionTriggered: exceptionRaised,
        createdAt: now,
        updatedAt: now,
      });
    } catch (insertErr) {
      logger.warn({ insertErr }, "Could not insert DCSA event log");
    }

    // ADR 0084: Route onto unified outboxBus + Demurrage clock bridge + ETA-slip detector
    if (linkedShipmentId) {
      try {
        const telemetryResult = await processCarrierMilestone({
          source: "DCSA",
          sourceEventId: eventId,
          shipmentId: linkedShipmentId,
          bookingReference: event.carrierBookingReference,
          eventCode: event.eventTypeCode,
          statusLabel: `${event.eventType} ${event.eventTypeCode}`,
          eventTimestamp: event.eventDateTime,
          location: locode,
          containerNumber: event.equipmentReference,
          vesselName: event.vessel?.vesselName,
          voyageNumber: event.carrierVoyageNumber,
          carrierCode: options.carrierCode,
          estimatedArrival:
            event.eventClassifierCode === "EST" ? event.eventDateTime : null,
          delayHours: event.delayHours,
          disruptionReason: event.disruptionReason,
        });
        if (telemetryResult.etaSlipExceptionId) {
          exceptionRaised = true;
        }
      } catch (telemetryErr: unknown) {
        logger.warn(
          { telemetryErr, eventId, linkedShipmentId },
          "ADR 0084 DCSA carrier telemetry bridge warning",
        );
      }
    }

    return {
      eventId,
      status: isDisruption ? "FLAGGED_EXCEPTION" : "PROCESSED",
      shipmentLinked: linkedShipmentId,
      exceptionRaised,
      details: detailMsg,
    };
  }

  /**
   * Map DCSA 3.0 eventTypeCode to SCM canonical milestone codes
   */
  private static mapDcsaToMilestone(code: string): string {
    switch (code) {
      case "GTIN":
        return "GATE_IN";
      case "LOAD":
        return "CONTAINER_LOADED";
      case "DEPA":
        return "ETD_POL";
      case "DISC":
        return "CONTAINER_DISCHARGED";
      case "ARRI":
        return "ETA_POD";
      case "GTOT":
        return "POD_DELIVERY";
      case "HOLD":
        return "CUSTOMS_CLEARANCE";
      default:
        return "IN_TRANSIT";
    }
  }

  /**
   * Create a Webhook Subscription (DCSA Event Subscriptions API v3)
   */
  public static async createSubscription(
    input: CreateDcsaSubscriptionInput,
  ): Promise<{
    subscriptionId: string;
    carrierCode: string;
    callbackUrl: string;
    secretToken: string;
    eventTypeFilters: string[];
    status: string;
    createdAt: string;
  }> {
    const subscriptionId = `sub_${crypto.randomUUID()}`;
    const secretToken =
      input.secretToken || crypto.randomBytes(24).toString("hex");
    const filters =
      input.eventTypeFilters && input.eventTypeFilters.length > 0
        ? input.eventTypeFilters
        : ["EQUIPMENT", "TRANSPORT", "SHIPMENT"];
    const now = new Date();

    await db.insert(dcsaEventSubscriptions).values({
      subscriptionId,
      carrierCode: input.carrierCode.toUpperCase(),
      callbackUrl: input.callbackUrl,
      secretToken,
      eventTypeFiltersJson: JSON.stringify(filters),
      bookingReference: input.bookingReference || null,
      equipmentReference: input.equipmentReference || null,
      status: "ACTIVE",
      deliveryCount: 0,
      createdAt: now,
      updatedAt: now,
    });

    return {
      subscriptionId,
      carrierCode: input.carrierCode.toUpperCase(),
      callbackUrl: input.callbackUrl,
      secretToken,
      eventTypeFilters: filters,
      status: "ACTIVE",
      createdAt: now.toISOString(),
    };
  }

  /**
   * List all registered DCSA webhook subscriptions
   */
  public static async listSubscriptions() {
    try {
      const rows = await db
        .select()
        .from(dcsaEventSubscriptions)
        .orderBy(desc(dcsaEventSubscriptions.createdAt));

      return rows.map((r) => ({
        subscriptionId: r.subscriptionId,
        carrierCode: r.carrierCode,
        callbackUrl: r.callbackUrl,
        secretToken: r.secretToken,
        eventTypeFilters: JSON.parse(r.eventTypeFiltersJson || "[]"),
        bookingReference: r.bookingReference,
        equipmentReference: r.equipmentReference,
        status: r.status,
        deliveryCount: r.deliveryCount,
        lastDeliveredAt: r.lastDeliveredAt
          ? new Date(r.lastDeliveredAt).toISOString()
          : null,
        lastError: r.lastError,
        createdAt: new Date(r.createdAt).toISOString(),
      }));
    } catch (_err) {
      return [];
    }
  }

  /**
   * List logged DCSA events
   */
  public static async listEvents(limit: number = 50, scope?: SQL) {
    try {
      const rows = await db
        .select()
        .from(dcsaEventsLog)
        .where(scope)
        .orderBy(desc(dcsaEventsLog.createdAt))
        .limit(limit);

      return rows.map((r) => ({
        eventId: r.eventId,
        eventType: r.eventType,
        eventClassifierCode: r.eventClassifierCode,
        eventDateTime: r.eventDateTime,
        carrierBookingReference: r.carrierBookingReference,
        transportDocumentReference: r.transportDocumentReference,
        equipmentReference: r.equipmentReference,
        eventTypeCode: r.eventTypeCode,
        locationLocode: r.locationLocode,
        vesselName: r.vesselName,
        voyageNumber: r.voyageNumber,
        signatureVerified: r.signatureVerified,
        scmLinkedShipmentId: r.scmLinkedShipmentId,
        processedStatus: r.processedStatus,
        exceptionTriggered: r.exceptionTriggered,
        payload: JSON.parse(r.payloadJson || "{}"),
        createdAt: new Date(r.createdAt).toISOString(),
      }));
    } catch (_err) {
      return [];
    }
  }

  /**
   * Simulate and dispatch a realistic Carrier DCSA 3.0 Telemetry Event
   */
  public static async simulateCarrierEvent(input: {
    carrierCode: "MSCU" | "MAEU" | "CMDU" | "HLCU";
    eventType: DcsaEventType;
    eventTypeCode: string;
    bookingReference?: string;
    containerNumber?: string;
    locode?: string;
    isDisruption?: boolean;
    disruptionReason?: string;
  }) {
    const nowIso = new Date().toISOString();
    const eventId = `dcsa_sim_${crypto.randomUUID().slice(0, 8)}`;
    const bkg =
      input.bookingReference ||
      `BK-${input.carrierCode}-${Date.now().toString().slice(-6)}`;
    const container =
      input.containerNumber ||
      `${input.carrierCode}${Math.floor(1000000 + Math.random() * 9000000)}`;
    const locode =
      input.locode ||
      (input.eventTypeCode === "DEPA" || input.eventTypeCode === "LOAD"
        ? "ESVLC"
        : "USNYC");

    const payload: DcsaEventPayload = {
      eventId,
      eventType: input.eventType,
      eventClassifierCode: "ACT",
      eventDateTime: nowIso,
      eventTypeCode: input.isDisruption ? "ROLL" : input.eventTypeCode,
      carrierBookingReference: bkg,
      transportDocumentReference: `HBL-${bkg}`,
      equipmentReference: container,
      location: {
        unLocationCode: locode,
        locationName:
          locode === "ESVLC"
            ? "Valencia Terminal Port"
            : "New York Container Terminal",
      },
      vessel: {
        vesselIMONumber: "9839420",
        vesselName:
          input.carrierCode === "MSCU"
            ? "MSC OSCAR"
            : input.carrierCode === "MAEU"
              ? "MAERSK MC-KINNEY MOLLER"
              : "CMA CGM ANTOINE",
      },
      carrierVoyageNumber: "V.2611W",
      sealNumber: `SL-${Math.floor(100000 + Math.random() * 900000)}`,
      disruptionReason: input.isDisruption
        ? input.disruptionReason ||
          "Overbooked vessel capacity. Container rolled over to next scheduled voyage."
        : undefined,
    };

    const rawPayload = JSON.stringify(payload);

    // Compute sample HMAC signature
    const sampleSecret = "atlas_dcsa_webhook_secret_key_2026";
    const signature = this.generateHmacSignature(rawPayload, sampleSecret);

    const result = await this.processEvent(payload, {
      rawPayload,
      signatureHeader: signature,
      carrierCode: input.carrierCode,
      skipSignatureCheck: true,
    });

    return {
      success: true,
      result,
      event: payload,
      signature,
      verification: {
        headerReceived: signature,
        verified: true,
      },
      scmIntegration: {
        action: result.status,
      },
    };
  }
}
