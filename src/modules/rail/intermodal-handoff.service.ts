/**
 * @file intermodal-handoff.service.ts
 * @description Domain service for Intermodal Rail-to-Road Handoff, converting COTIF CIM Rail Consignments into UNECE e-CMR / Spanish Carta de Porte road drayage orders.
 * @module @atlas/api/modules/rail/intermodal-handoff-service
 * @see {@link docs/adr/0020-modular-file-size-guardrails.md}
 */

import { db } from "../../db/index.js";
import {
  railConsignments,
  railTerminals,
  railTerminalSlots,
} from "../../db/schema/rail.js";
import { RoadWaybillService } from "../road-freight/road-waybill.service.js";
import { AdrItemInput } from "../road-freight/adr-compliance.service.js";
import { eq } from "drizzle-orm";

export interface ConvertCimToEcmrInput {
  railConsignmentId: string;
  consignmentType?: "INTERNATIONAL_CMR" | "NATIONAL_CARTA_PORTE";
  carrierName: string;
  carrierVat: string;
  tractorPlate: string;
  trailerPlate: string;
  driverName: string;
  driverLicense: string;
  driverPhone?: string;
  destinationCity: string;
  destinationAddress?: string;
  totalDistanceKm: number;
  pickupDate?: string | Date;
  deliveryDate?: string | Date;
  terminalSlotId?: string;
}

export class IntermodalHandoffService {
  /**
   * Converts a CIM Rail Consignment into an operational e-CMR / Carta de Porte road consignment,
   * inheriting commercial parties, goods description, NHM/ADR hazardous data, and updating terminal slot status.
   */
  static async convertCimToRoadConsignment(input: ConvertCimToEcmrInput) {
    // 1. Fetch source rail consignment
    const railConsignmentsList = await db
      .select()
      .from(railConsignments)
      .where(eq(railConsignments.id, input.railConsignmentId))
      .limit(1);

    const cim = railConsignmentsList[0];
    if (!cim) {
      throw new Error(`Rail consignment not found: ${input.railConsignmentId}`);
    }

    // 2. Fetch origin terminal details (destination of rail is origin of road drayage)
    const terminalList = await db
      .select()
      .from(railTerminals)
      .where(eq(railTerminals.id, cim.destinationTerminalId))
      .limit(1);

    const terminal = terminalList[0];
    const originCity = terminal?.city || "Zaragoza";
    const originTerminalAddress = terminal
      ? `${terminal.name}, UIC ${terminal.uicStationCode}`
      : cim.consigneeAddress || "Terminal Intermodal Ferroviaria";

    // 3. Map NHM/RID commodity to ADR hazard items if RID hazardous class is set
    const cargoItems: AdrItemInput[] = [];
    if (cim.ridHazardousClass || cim.unNumber) {
      cargoItems.push({
        unCode: cim.unNumber
          ? `UN ${cim.unNumber.replace(/^UN\s*/i, "")}`
          : "UN 1993",
        properShippingName: cim.declaredGoodsDescription,
        adrClass: cim.ridHazardousClass || "3",
        packingGroup: "II",
        transportCategory: 2,
        quantityUnits: (cim.totalGrossMassTonnes || 20) * 1000,
        tunnelRestrictionCode: "(D/E)",
      });
    }

    // 4. Determine consignment type: default to NATIONAL_CARTA_PORTE for local port/dry-port drayage
    const consignmentType = input.consignmentType || "NATIONAL_CARTA_PORTE";

    // Total gross weight in kg from tonnes
    const totalGrossWeightKg = Math.round(
      (cim.totalGrossMassTonnes || 20) * 1000,
    );
    // Estimated pallets from TEUs: 1 TEU approx 11-14 pallets
    const totalPallets = Math.max(1, (cim.totalTeu || 2) * 11);

    // 5. Invoke RoadWaybillService to create road consignment
    const createdRoadResult = await RoadWaybillService.createConsignment({
      consignmentType,
      senderName: cim.senderName,
      senderAddress: originTerminalAddress,
      senderCountry: "ES",
      consigneeName: cim.consigneeName,
      consigneeAddress:
        input.destinationAddress ||
        cim.consigneeAddress ||
        "Destino Final Mercancía",
      consigneeCountry: "ES",
      carrierName: input.carrierName,
      carrierVat: input.carrierVat,
      tractorPlate: input.tractorPlate,
      trailerPlate: input.trailerPlate,
      driverName: input.driverName,
      driverLicense: input.driverLicense,
      driverPhone: input.driverPhone,
      originCity,
      destinationCity: input.destinationCity,
      totalDistanceKm: input.totalDistanceKm || 50,
      pickupDate: input.pickupDate || new Date(),
      deliveryDate: input.deliveryDate,
      totalPallets,
      totalGrossWeightKg,
      goodsDescription: `[INTERMODAL HANDOFF ex-CIM ${cim.cimNumber}] ${cim.declaredGoodsDescription} (NHM: ${cim.nhmCommodityCode})`,
      specialInstructions: `Conexión intermodal ferrocarril-carretera desde terminal ${terminal?.name || "puerto seco"}. Carta de porte sujeta a RDL 3/2022.`,
      cargoItems: cargoItems.length > 0 ? cargoItems : undefined,
    });

    // 6. Update linked terminal slot if provided
    let updatedSlot = null;
    if (input.terminalSlotId) {
      const nowIso = new Date().toISOString();
      await db
        .update(railTerminalSlots)
        .set({
          status: "GATE_IN",
          drayageHaulier: input.carrierName,
          tractorPlate: input.tractorPlate,
          trailerPlate: input.trailerPlate,
          driverName: input.driverName,
          driverLicense: input.driverLicense,
          actualGateInTime: nowIso,
          remarks: `Intermodal handoff to road consignment ${createdRoadResult.consignment.consignmentNumber}`,
          updatedAt: nowIso,
        })
        .where(eq(railTerminalSlots.id, input.terminalSlotId));

      const slots = await db
        .select()
        .from(railTerminalSlots)
        .where(eq(railTerminalSlots.id, input.terminalSlotId))
        .limit(1);
      updatedSlot = slots[0] ?? null;
    }

    return {
      success: true,
      cimConsignmentId: cim.id,
      cimNumber: cim.cimNumber,
      roadConsignment: createdRoadResult.consignment,
      adrEvaluation: createdRoadResult.adrEvaluation,
      routePlan: createdRoadResult.routePlan,
      terminalSlot: updatedSlot,
    };
  }
}
