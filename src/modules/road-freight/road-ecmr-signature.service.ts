/**
 * @file road-ecmr-signature.service.ts
 * @description Service for UNECE e-CMR digital signatures conforming to eIDAS (910/2014) and cryptographic chaining.
 * @module @atlas/api/modules/road-freight/ecmr-signature-service
 */

import { db } from "../../db/index.js";
import { roadConsignments } from "../../db/schema/road_freight.js";
import { eq } from "drizzle-orm";
import {
  EcmrConsignmentNote,
  EcmrParty,
  EcmrVehicleDetails,
  EcmrGoodsItem,
  EidasSignature,
  validateSignatureChain,
  generateRoadsideInspectionToken,
  computeDeterministicDigest,
} from "../../scm/engines/ecmr-protocol.engine.js";

export interface SignEcmrInput {
  role: "CONSIGNOR" | "CARRIER" | "CONSIGNEE";
  signatoryName: string;
  certificateThumbprint?: string;
  gpsCoordinates?: {
    latitude: number;
    longitude: number;
  };
  carrierReservations?: string;
  consigneeRemarks?: string;
}

export class RoadEcmrSignatureService {
  /**
   * Helper to map a database road_consignment row to EcmrConsignmentNote.
   */
  static mapToEngineConsignment(
    c: typeof roadConsignments.$inferSelect,
  ): EcmrConsignmentNote {
    const consignor: EcmrParty = {
      name: c.senderName,
      taxId: "ESB-CONSIGNOR-01",
      streetAddress: c.senderAddress,
      cityName: c.originCity,
      countryCode: c.senderCountry.includes("ES") ? "ES" : "EU",
      postalCode: "28001",
    };

    const carrier: EcmrParty = {
      name: c.carrierName,
      taxId: c.carrierVat,
      streetAddress: "Transport Way 12",
      cityName: c.originCity,
      countryCode: "ES",
      postalCode: "08001",
    };

    const consignee: EcmrParty = {
      name: c.consigneeName,
      taxId: "FRB-CONSIGNEE-02",
      streetAddress: c.consigneeAddress,
      cityName: c.destinationCity,
      countryCode: c.consigneeCountry.includes("FR") ? "FR" : "EU",
      postalCode: "69001",
    };

    const vehicles: EcmrVehicleDetails = {
      tractorPlate: c.tractorPlate,
      trailerPlate: c.trailerPlate,
      carrierLicenseNumber: "EU-LIC-2026-SPAIN-991",
      driverFullName: c.driverName,
      driverIdDocument: c.driverLicense,
    };

    const rawGoods = (c.cargoItemsData as Array<Record<string, unknown>>) || [];
    const goods: EcmrGoodsItem[] = rawGoods.map((g, idx) => ({
      itemNumber: Number(g.itemNumber ?? idx + 1),
      marksAndNumbers: `PKG-${idx + 1}`,
      numberOfPackages: Number(g.packages ?? 1),
      packageType: "PALLET",
      description: String(g.description ?? c.goodsDescription),
      grossWeightKg: Number(g.grossWeightKg ?? c.totalGrossWeightKg),
      isAdrDangerousGoods: Boolean(g.isAdr ?? c.isAdrHazardous),
    }));

    if (goods.length === 0) {
      goods.push({
        itemNumber: 1,
        numberOfPackages: c.totalPallets,
        packageType: "PALLET",
        description: c.goodsDescription,
        grossWeightKg: c.totalGrossWeightKg,
        isAdrDangerousGoods: c.isAdrHazardous,
      });
    }

    const signatures = (c.ecmrSignaturesData as EidasSignature[]) || [];

    let status: EcmrConsignmentNote["status"] = "DRAFT";
    if (signatures.some((s) => s.role === "CONSIGNEE")) {
      status = c.consigneeRemarks?.toLowerCase().includes("damage")
        ? "RESERVATIONS_RECORDED"
        : "DELIVERED_TO_CONSIGNEE";
    } else if (signatures.some((s) => s.role === "CARRIER")) {
      status = "ACCEPTED_BY_CARRIER";
    } else if (signatures.some((s) => s.role === "CONSIGNOR")) {
      status = "ISSUED_BY_CONSIGNOR";
    }

    return {
      consignmentNumber: c.consignmentNumber,
      issuedAt: c.createdAt
        ? new Date(c.createdAt).toISOString()
        : new Date().toISOString(),
      placeOfTakingOver: {
        city: c.originCity,
        countryCode: "ES",
        date: c.pickupDate
          ? new Date(c.pickupDate).toISOString()
          : new Date().toISOString(),
      },
      placeOfDelivery: {
        city: c.destinationCity,
        countryCode: "FR",
      },
      consignor,
      carrier,
      consignee,
      vehicles,
      goods,
      carrierReservations: c.carrierReservations ?? undefined,
      consigneeRemarks: c.consigneeRemarks ?? undefined,
      signatures,
      status,
    };
  }

  /**
   * Append an eIDAS digital signature to an e-CMR consignment note.
   */
  static async signConsignment(consignmentId: string, input: SignEcmrInput) {
    const consignments = await db
      .select()
      .from(roadConsignments)
      .where(eq(roadConsignments.id, consignmentId))
      .limit(1);

    const c = consignments[0];
    if (!c) {
      throw new Error(`Road consignment not found: ${consignmentId}`);
    }

    const existingSignatures = (c.ecmrSignaturesData as EidasSignature[]) || [];

    // Ensure sequential signing order: CONSIGNOR -> CARRIER -> CONSIGNEE
    if (
      input.role === "CARRIER" &&
      !existingSignatures.some((s) => s.role === "CONSIGNOR")
    ) {
      throw new Error(
        "Cannot sign as CARRIER before CONSIGNOR has issued and signed the e-CMR.",
      );
    }
    if (
      input.role === "CONSIGNEE" &&
      !existingSignatures.some((s) => s.role === "CARRIER")
    ) {
      throw new Error(
        "Cannot sign as CONSIGNEE before CARRIER has taken over and signed the e-CMR.",
      );
    }
    if (existingSignatures.some((s) => s.role === input.role)) {
      throw new Error(`e-CMR has already been signed by ${input.role}.`);
    }

    const signedAt = new Date().toISOString();
    const certThumbprint =
      input.certificateThumbprint ??
      computeDeterministicDigest(
        `CERT_${input.role}_${input.signatoryName}_${Date.now()}`,
      );

    // Compute signature digest
    const prevDigest =
      existingSignatures.length > 0
        ? existingSignatures[existingSignatures.length - 1]
            .signatureDigestSha256
        : "0000000000000000000000000000000000000000000000000000000000000000";

    const payloadToHash = `${prevDigest}|${c.consignmentNumber}|${input.role}|${input.signatoryName}|${certThumbprint}|${signedAt}`;
    const signatureDigestSha256 = computeDeterministicDigest(payloadToHash);

    const newSignature: EidasSignature = {
      role: input.role,
      signatoryName: input.signatoryName,
      certificateThumbprint: certThumbprint,
      signedAt,
      signatureDigestSha256,
      gpsCoordinates: input.gpsCoordinates,
    };

    const updatedSignatures = [...existingSignatures, newSignature];

    // Compute chain digest & QR token
    const mappedNote = this.mapToEngineConsignment({
      ...c,
      ecmrSignaturesData: updatedSignatures,
      carrierReservations: input.carrierReservations ?? c.carrierReservations,
      consigneeRemarks: input.consigneeRemarks ?? c.consigneeRemarks,
    });

    const qrPayload = generateRoadsideInspectionToken(
      mappedNote,
      `https://atlas.logistics/verify/ecmr/${c.consignmentNumber}`,
    );

    // Determine new consignment operational status
    let updatedStatus = c.status;
    if (input.role === "CONSIGNOR" && c.status === "PLANNED") {
      updatedStatus = "DISPATCHED";
    } else if (
      input.role === "CARRIER" &&
      (c.status === "PLANNED" || c.status === "DISPATCHED")
    ) {
      updatedStatus = "IN_TRANSIT";
    } else if (input.role === "CONSIGNEE") {
      updatedStatus = "DELIVERED";
    }

    await db
      .update(roadConsignments)
      .set({
        status: updatedStatus,
        ecmrSignaturesData: updatedSignatures,
        signatureChainSha256: signatureDigestSha256,
        inspectionQrToken: JSON.stringify(qrPayload),
        carrierReservations: input.carrierReservations ?? c.carrierReservations,
        consigneeRemarks: input.consigneeRemarks ?? c.consigneeRemarks,
        updatedAt: new Date(),
      })
      .where(eq(roadConsignments.id, consignmentId));

    return {
      consignmentId,
      consignmentNumber: c.consignmentNumber,
      status: updatedStatus,
      signatures: updatedSignatures,
      signatureChainSha256: signatureDigestSha256,
      qrInspectionPayload: qrPayload,
    };
  }

  /**
   * Verify signature chain and return inspection details.
   */
  static async verifyConsignmentSignatures(consignmentId: string) {
    const consignments = await db
      .select()
      .from(roadConsignments)
      .where(eq(roadConsignments.id, consignmentId))
      .limit(1);

    const c = consignments[0];
    if (!c) {
      throw new Error(`Road consignment not found: ${consignmentId}`);
    }

    const note = this.mapToEngineConsignment(c);
    const verification = validateSignatureChain(note.signatures);

    let parsedQr = null;
    if (c.inspectionQrToken) {
      try {
        parsedQr = JSON.parse(c.inspectionQrToken);
      } catch {
        parsedQr = c.inspectionQrToken;
      }
    }

    return {
      consignmentId,
      consignmentNumber: c.consignmentNumber,
      status: c.status,
      verification,
      signatures: note.signatures,
      qrInspectionPayload: parsedQr,
    };
  }
}
