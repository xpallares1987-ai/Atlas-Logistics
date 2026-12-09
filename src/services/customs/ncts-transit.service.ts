/**
 * @file ncts-transit.service.ts
 * @description Domain Service orchestrating NCTS Phase 5 transit lifecycles, guarantee exposure reservations,
 * digital message persistence, and state transitions.
 * @module @atlas/services/customs/ncts-transit
 * @see {@link docs/adr/0044-ncts-phase-5-transit-gateway-and-guarantee-ledger.md}
 */

import { eq, desc } from "drizzle-orm";
import { db } from "../../db/index.js";
import {
  nctsTransitOperations,
  nctsMessageTransmissions,
} from "../../db/schema/ncts_transit.js";
import { customsGuarantees } from "../../db/schema/customs_warehouse.js";
import {
  buildCc015cXml,
  buildCc007aXml,
  parseNctsResponseXml,
  NctsDeclarationType,
} from "../../scm/engines/ncts-p5.engine.js";
import { customsSimulatorService } from "./customs-simulator.service.js";
import { assertSandboxIntegrationEnabled } from "../../lib/demo-data.js";

export interface CreateTransitOperationDto {
  tenantId?: string;
  shipmentId: string;
  clearanceId?: string;
  declarationType: NctsDeclarationType;
  customsOfficeOfDeparture: string;
  customsOfficeOfDestination: string;
  holderOfTransitEori: string;
  holderOfTransitName: string;
  consigneeEori?: string;
  consigneeName?: string;
  carrierEori?: string;
  carrierName?: string;
  guaranteeReferenceNumber?: string;
  guaranteeAmountEur: number;
  totalGrossMassKg: number;
  totalNetMassKg: number;
  numberOfPackages: number;
  containerNumber?: string;
  sealNumber?: string;
  securityLevel?: "NO_SECURITY" | "SAFETY_SECURITY_ENS" | "COMBINED";
  notes?: string;
}

export class NctsTransitService {
  /**
   * Generates a unique Local Reference Number (LRN) for transit filing
   */
  generateLrn(officeCode: string): string {
    const year = "2026";
    const officePrefix = officeCode.slice(0, 4).toUpperCase();
    const randomSeq = Math.floor(100000 + Math.random() * 900000).toString();
    return `LRN-${year}-${officePrefix}-${randomSeq}`;
  }

  /**
   * Lists all NCTS Phase 5 transit operations with optional status filtering
   */
  async listOperations(tenantId = "tenant-default") {
    return db
      .select()
      .from(nctsTransitOperations)
      .where(eq(nctsTransitOperations.tenantId, tenantId))
      .orderBy(desc(nctsTransitOperations.createdAt));
  }

  /**
   * Gets a single operation by ID including message transmission history
   */
  async getOperationById(id: string) {
    const [op] = await db
      .select()
      .from(nctsTransitOperations)
      .where(eq(nctsTransitOperations.id, id))
      .limit(1);

    if (!op) return null;

    const transmissions = await db
      .select()
      .from(nctsMessageTransmissions)
      .where(eq(nctsMessageTransmissions.transitOperationId, id))
      .orderBy(desc(nctsMessageTransmissions.createdAt));

    return { ...op, transmissions };
  }

  /**
   * Creates a draft transit operation and reserves guarantee bond capacity
   */
  async createOperation(dto: CreateTransitOperationDto) {
    const tenantId = dto.tenantId ?? "tenant-default";
    const id = `ncts_tx_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    const lrn = this.generateLrn(dto.customsOfficeOfDeparture);

    // Verify guarantee sufficiency if GRN is provided
    if (dto.guaranteeReferenceNumber && dto.guaranteeAmountEur > 0) {
      const [guarantee] = await db
        .select()
        .from(customsGuarantees)
        .where(eq(customsGuarantees.id, dto.guaranteeReferenceNumber))
        .limit(1);

      if (guarantee) {
        const available = guarantee.availableCreditEur ?? 0;
        if (available < dto.guaranteeAmountEur) {
          throw new Error(
            `Insufficient customs guarantee balance: Available €${available.toFixed(2)}, required €${dto.guaranteeAmountEur.toFixed(2)}`,
          );
        }

        // Increment committed debt and decrement available credit
        const newCommitted =
          (guarantee.committedSuspendedDebtEur ?? 0) + dto.guaranteeAmountEur;
        const newAvailable = Math.max(
          0,
          (guarantee.totalGuaranteeAmountEur ?? 0) - newCommitted,
        );
        await db
          .update(customsGuarantees)
          .set({
            committedSuspendedDebtEur: newCommitted,
            availableCreditEur: newAvailable,
            updatedAt: new Date().toISOString(),
          })
          .where(eq(customsGuarantees.id, guarantee.id));
      }
    }

    const [inserted] = await db
      .insert(nctsTransitOperations)
      .values({
        id,
        tenantId,
        shipmentId: dto.shipmentId,
        clearanceId: dto.clearanceId,
        lrn,
        declarationType: dto.declarationType,
        transitStatus: "DRAFT",
        customsOfficeOfDeparture: dto.customsOfficeOfDeparture,
        customsOfficeOfDestination: dto.customsOfficeOfDestination,
        guaranteeReferenceNumber: dto.guaranteeReferenceNumber,
        guaranteeAmountEur: dto.guaranteeAmountEur,
        holderOfTransitEori: dto.holderOfTransitEori,
        holderOfTransitName: dto.holderOfTransitName,
        consigneeEori: dto.consigneeEori,
        consigneeName: dto.consigneeName,
        carrierEori: dto.carrierEori,
        carrierName: dto.carrierName,
        totalGrossMassKg: dto.totalGrossMassKg,
        totalNetMassKg: dto.totalNetMassKg,
        numberOfPackages: dto.numberOfPackages,
        containerNumber: dto.containerNumber,
        sealNumber: dto.sealNumber,
        securityLevel: dto.securityLevel ?? "NO_SECURITY",
        notes: dto.notes,
      })
      .returning();

    return inserted;
  }

  /**
   * Submits a Departure Declaration (CC015C) to the customs office of departure
   */
  async submitDeparture(operationId: string) {
    const op = await this.getOperationById(operationId);
    if (!op) throw new Error(`Transit operation '${operationId}' not found.`);

    if (op.transitStatus !== "DRAFT" && op.transitStatus !== "REJECTED") {
      throw new Error(
        `Cannot submit departure in status '${op.transitStatus}'. Only DRAFT or REJECTED operations can be submitted.`,
      );
    }

    // Only the customs gateway simulator exists: never file against it (and
    // store its MRN/release) unless sandbox integrations are allowed.
    assertSandboxIntegrationEnabled("NCTS Phase 5 customs gateway");

    // 1. Synthesize CC015C XML Envelope
    const cc015c = buildCc015cXml({
      lrn: op.lrn,
      declarationType: op.declarationType as NctsDeclarationType,
      customsOfficeOfDeparture: op.customsOfficeOfDeparture,
      customsOfficeOfDestination: op.customsOfficeOfDestination,
      holderOfTransitEori: op.holderOfTransitEori,
      holderOfTransitName: op.holderOfTransitName,
      consigneeEori: op.consigneeEori ?? undefined,
      consigneeName: op.consigneeName ?? undefined,
      carrierEori: op.carrierEori ?? undefined,
      carrierName: op.carrierName ?? undefined,
      guaranteeReferenceNumber: op.guaranteeReferenceNumber ?? undefined,
      guaranteeAmountEur: op.guaranteeAmountEur,
      totalGrossMassKg: op.totalGrossMassKg,
      totalNetMassKg: op.totalNetMassKg,
      numberOfPackages: op.numberOfPackages,
      containerNumber: op.containerNumber ?? undefined,
      sealNumber: op.sealNumber ?? undefined,
      securityLevel: op.securityLevel as
        "NO_SECURITY" | "SAFETY_SECURITY_ENS" | "COMBINED",
    });

    // 2. Transmit via Customs Gateway Simulator
    const exchange = customsSimulatorService.simulateAuthorityExchange(
      "NCTS_P5",
      cc015c.canonicalXml,
    );

    // 3. Parse Inbound Response (expecting CC029C Release for Transit)
    const parsedResponse = parseNctsResponseXml(exchange.rawResponseXml);

    const mrn =
      parsedResponse.mrn ??
      exchange.mrn ??
      customsSimulatorService.generateMrn("NCTS_P5");
    const nextStatus =
      parsedResponse.statusCode === "RELEASED_FOR_TRANSIT"
        ? "RELEASED_FOR_TRANSIT"
        : "SUBMITTED";

    // 4. Update Operation state
    const [updated] = await db
      .update(nctsTransitOperations)
      .set({
        mrn,
        transitStatus: nextStatus,
        departureDate: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      })
      .where(eq(nctsTransitOperations.id, op.id))
      .returning();

    // 5. Save Outbound CC015C transmission
    await db.insert(nctsMessageTransmissions).values({
      id: `ncts_msg_${Date.now()}_01`,
      tenantId: op.tenantId,
      transitOperationId: op.id,
      messageType: "CC015C_DECLARATION",
      direction: "OUTBOUND",
      messagePayload: cc015c.canonicalXml,
      payloadSha256: cc015c.payloadSha256,
      rawResponseXml: exchange.rawResponseXml,
      httpStatus: exchange.httpStatus,
      sentAt: cc015c.timestamp,
      receivedAt: new Date().toISOString(),
    });

    // 6. Save Inbound CC029C response
    await db.insert(nctsMessageTransmissions).values({
      id: `ncts_msg_${Date.now()}_02`,
      tenantId: op.tenantId,
      transitOperationId: op.id,
      messageType: "CC029C_RELEASE",
      direction: "INBOUND",
      messagePayload: exchange.rawResponseXml,
      payloadSha256: parsedResponse.rawResponseSha256,
      httpStatus: exchange.httpStatus,
      receivedAt: new Date().toISOString(),
    });

    return { operation: updated, exchange, parsedResponse };
  }

  /**
   * Submits an Arrival Notification (CC007A) at the destination office and discharges transit
   */
  async notifyArrival(
    operationId: string,
    arrivalData?: { sealsIntact?: boolean; incidentDetails?: string },
  ) {
    const op = await this.getOperationById(operationId);
    if (!op) throw new Error(`Transit operation '${operationId}' not found.`);

    if (op.transitStatus !== "RELEASED_FOR_TRANSIT") {
      throw new Error(
        `Cannot notify arrival for transit in status '${op.transitStatus}'. Operation must be 'RELEASED_FOR_TRANSIT'.`,
      );
    }

    if (!op.mrn) throw new Error("Transit operation lacks an assigned MRN.");

    // The discharge (CC025A) below is synthesized locally, not received.
    assertSandboxIntegrationEnabled("NCTS Phase 5 customs gateway");

    // 1. Synthesize CC007A XML
    const cc007a = buildCc007aXml({
      mrn: op.mrn,
      lrn: op.lrn,
      customsOfficeOfDestination: op.customsOfficeOfDestination,
      consigneeEori: op.consigneeEori ?? undefined,
      arrivalTimestamp: new Date().toISOString(),
      sealsIntact: arrivalData?.sealsIntact ?? true,
      incidentDetails: arrivalData?.incidentDetails,
    });

    // 2. Synthesize CC025A Goods Release / Discharge Response
    const dischargeXml = `<?xml version="1.0" encoding="UTF-8"?>
<ncts:CC025A xmlns:ncts="http://ncts.dgtaxud.ec/ncts5/v1">
  <ncts:TransitOperation>
    <ncts:MRN>${op.mrn}</ncts:MRN>
    <ncts:DischargeDate>${new Date().toISOString()}</ncts:DischargeDate>
    <ncts:StatusCode>RELEASED_DISCHARGED</ncts:StatusCode>
  </ncts:TransitOperation>
</ncts:CC025A>`;

    const parsedDischarge = parseNctsResponseXml(dischargeXml);

    // 3. Discharge Transit Operation
    const [updated] = await db
      .update(nctsTransitOperations)
      .set({
        transitStatus: "DISCHARGED_COMPLETED",
        actualArrivalDate: new Date().toISOString(),
        dischargeDate: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      })
      .where(eq(nctsTransitOperations.id, op.id))
      .returning();

    // 4. Liberate guarantee bond balance
    if (op.guaranteeReferenceNumber && op.guaranteeAmountEur > 0) {
      const [guarantee] = await db
        .select()
        .from(customsGuarantees)
        .where(eq(customsGuarantees.id, op.guaranteeReferenceNumber))
        .limit(1);

      if (guarantee) {
        const newCommitted = Math.max(
          0,
          (guarantee.committedSuspendedDebtEur ?? 0) - op.guaranteeAmountEur,
        );
        const newAvailable = Math.min(
          guarantee.totalGuaranteeAmountEur,
          (guarantee.availableCreditEur ?? 0) + op.guaranteeAmountEur,
        );
        await db
          .update(customsGuarantees)
          .set({
            committedSuspendedDebtEur: newCommitted,
            availableCreditEur: newAvailable,
            updatedAt: new Date().toISOString(),
          })
          .where(eq(customsGuarantees.id, guarantee.id));
      }
    }

    // 5. Save Outbound CC007A transmission
    await db.insert(nctsMessageTransmissions).values({
      id: `ncts_msg_${Date.now()}_arr_01`,
      tenantId: op.tenantId,
      transitOperationId: op.id,
      messageType: "CC007A_ARRIVAL",
      direction: "OUTBOUND",
      messagePayload: cc007a.canonicalXml,
      payloadSha256: cc007a.payloadSha256,
      sentAt: cc007a.timestamp,
      receivedAt: new Date().toISOString(),
    });

    // 6. Save Inbound CC025A discharge
    await db.insert(nctsMessageTransmissions).values({
      id: `ncts_msg_${Date.now()}_arr_02`,
      tenantId: op.tenantId,
      transitOperationId: op.id,
      messageType: "CC025A_DISCHARGE",
      direction: "INBOUND",
      messagePayload: dischargeXml,
      payloadSha256: parsedDischarge.rawResponseSha256,
      receivedAt: new Date().toISOString(),
    });

    return { operation: updated, parsedDischarge };
  }
}

export const nctsTransitService = new NctsTransitService();
