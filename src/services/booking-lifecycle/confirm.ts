/**
 * @file confirm.ts
 * @description Booking confirmation handler materializing shipments, B/L drafts, drayage dispatch orders, and customs declarations.
 * @module @atlas/api/services/booking-lifecycle/confirm
 * @see {@link docs/adr/0014-rate-comparer-port-drayage-booking-dispatch.md}
 */

import crypto from "crypto";
import { v4 as uuidv4 } from "uuid";
import { db } from "../../db/index.js";
import {
  bookings,
  shipments,
  shipmentContainers,
  customsDeclarations,
  hsCodes,
} from "../../db/schema/operations.js";
import { shipmentEventLogs } from "../../db/schema/audit.js";
import { documents } from "../../db/schema/support.js";
import { addresses, AddressType } from "../../db/schema/core.js";
import { drayageTransportOrders } from "../../db/schema/drayage.js";
import { eq, or, and, inArray } from "drizzle-orm";
import { ensureOperationsSeedData } from "../../routes/operations/seed-data.js";
import {
  TERMINAL_CODES,
  PICKUP_DELIVERY_LOCATION_CODES,
  HAULIER_CODES,
} from "@atlas/shared";
import type {
  AddressRow,
  ConfirmBookingInput,
  CustomsDeclarationRow,
  MaterializedCustomsDeclarationSummary,
  MaterializedDrayageOrderSummary,
} from "./types.js";
import {
  formatBookingRecord,
  parseCargoDetails,
  resolveBlPartiesSnapshot,
} from "./parties.js";
import { outboxBus } from "../../scm/kernel/outbox-bus.js";
import { assertBookingConfirmable } from "../lifecycle/operational-lifecycle-guard.js";

export async function confirmBookingToShipment(
  idOrRef: string,
  input: ConfirmBookingInput = {},
) {
  await ensureOperationsSeedData();

  const existing = await db
    .select()
    .from(bookings)
    .where(or(eq(bookings.id, idOrRef), eq(bookings.referenceNumber, idOrRef)))
    .limit(1);

  if (existing.length === 0) {
    throw new Error(`Booking '${idOrRef}' not found`);
  }

  const bkg = existing[0];
  const details = parseCargoDetails(bkg.cargoDetails);
  const existingShipmentId = bkg.shipmentId || details.shipmentId || null;
  const confirmCheck = assertBookingConfirmable({
    id: bkg.id,
    referenceNumber: bkg.referenceNumber,
    status: bkg.status,
    shipmentId: existingShipmentId,
  });

  if (confirmCheck.alreadyConfirmed && existingShipmentId) {
    const existingShipment = await db
      .select()
      .from(shipments)
      .where(eq(shipments.id, existingShipmentId))
      .limit(1);
    const existingDoc = details.blDocumentId
      ? await db
          .select()
          .from(documents)
          .where(eq(documents.id, details.blDocumentId))
          .limit(1)
      : [];
    const existingEvents = await db
      .select()
      .from(shipmentEventLogs)
      .where(eq(shipmentEventLogs.shipmentId, existingShipmentId));
    const existingDrayage = await db
      .select()
      .from(drayageTransportOrders)
      .where(eq(drayageTransportOrders.shipmentId, existingShipmentId))
      .limit(1);
    const existingDecl = await db
      .select()
      .from(customsDeclarations)
      .where(eq(customsDeclarations.shipmentId, existingShipmentId))
      .limit(1);

    return {
      alreadyConfirmed: true,
      booking: formatBookingRecord(bkg),
      shipment: existingShipment[0] || null,
      container: {
        containerNumber: details.containerNumber,
        sealNumber: details.sealNumber,
        containerType: bkg.equipment || "40HC",
      },
      milestones: existingEvents,
      events: existingEvents,
      blDocument: existingDoc[0] || null,
      drayageOrder: existingDrayage[0] || null,
      customsDeclaration: existingDecl[0] || null,
    };
  }

  const now = new Date();
  const year = now.getFullYear();
  const randCode = crypto.randomInt(10000, 100000);

  const shipmentId = details.shipmentId || `shp_${uuidv4().substring(0, 8)}`;
  const trackingNumber = details.trackingNumber || `ATLS-${year}-${randCode}`;
  const blDocumentId =
    details.blDocumentId || `doc_${uuidv4().substring(0, 8)}`;
  const blReference = details.blReference || `BL-${trackingNumber}`;

  const carrierName = details.carrier || "Maersk";
  const scacPrefix = carrierName.substring(0, 4).toUpperCase().padEnd(4, "U");
  const carrierBookingNumber =
    input.carrierBookingNumber ||
    input.bookingNumber ||
    details.carrierBookingNumber ||
    `${scacPrefix}${crypto.randomInt(1000000, 10000000)}`;

  const containerNumber =
    input.containerNumber ||
    details.containerNumber ||
    `${scacPrefix}${crypto.randomInt(1000000, 9999999)}`;

  const sealNumber =
    input.sealNumber ||
    details.sealNumber ||
    `SL-${crypto.randomInt(10000, 99999)}`;
  const vesselName =
    input.vesselName || bkg.vessel || `${carrierName.toUpperCase()} TITAN`;
  const voyageNumber = input.voyageNumber || bkg.voyage || "2611E";
  const incoterm = input.incoterm || details.incoterm || "FOB";
  const weightKg = Number(details.weightKg) || 12000;

  return await db.transaction(async (tx) => {
    // 1. Insert or Update Active Shipment
    const existingShp = await tx
      .select({ id: shipments.id })
      .from(shipments)
      .where(eq(shipments.id, shipmentId))
      .limit(1);

    if (existingShp.length === 0) {
      await tx.insert(shipments).values({
        id: shipmentId,
        status: "BOOKED",
        incoterm,
        serviceType: bkg.serviceType || "FCL",
        vesselName,
        voyageNumber,
        trackingNumber,
        origin: bkg.origin || "CNSHA",
        destination: bkg.destination || "ESBCN",
        weight: weightKg,
        companyId: bkg.customerId || "c-1",
        createdAt: now,
        updatedAt: now,
      });
    }

    // 2. Insert Assigned Container Record
    await tx
      .insert(shipmentContainers)
      .values({
        id: `cnt_${uuidv4().substring(0, 8)}`,
        shipmentId,
        containerNumber,
        containerType: bkg.equipment || "40HC",
        sealNumber,
        weight: weightKg,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();

    // 3. Initialize Standard Operational Milestones in shipment_event_logs
    const milestoneEvents = [
      {
        id: `evt_${uuidv4().substring(0, 8)}`,
        shipmentId,
        status: "BOOKING_CONFIRMED",
        location: `${bkg.origin || "Origin"} — Carrier Ref: ${carrierBookingNumber}`,
        recordedAt: now,
      },
      {
        id: `evt_${uuidv4().substring(0, 8)}`,
        shipmentId,
        status: "CONTAINER_ASSIGNED",
        location: `${bkg.origin || "Origin"} Depot — Container ${containerNumber} / Seal ${sealNumber}`,
        recordedAt: new Date(now.getTime() + 1000),
      },
      {
        id: `evt_${uuidv4().substring(0, 8)}`,
        shipmentId,
        status: "CARGO_READY_FOR_RECEIPT",
        location: `${bkg.origin || "Origin"} Port Terminal — Vessel ${vesselName} (${voyageNumber})`,
        recordedAt: new Date(now.getTime() + 2000),
      },
    ];

    for (const evt of milestoneEvents) {
      await tx.insert(shipmentEventLogs).values(evt);
    }

    // 4. Emit and Persist Draft Bill of Lading (B/L) in documents
    const shipperNameVal =
      input.shipperName ||
      details.customerName ||
      (bkg.customerId === "c-1" ? "Demo Customer Ltd" : bkg.customerId);
    const consigneeNameVal =
      input.consigneeName ||
      details.consigneeName ||
      "Continental Distribution Hub";

    const resolvedBlSnapshot = await resolveBlPartiesSnapshot(
      {
        shipperAddressId:
          input.shipperAddressId || bkg.shipperAddressId || undefined,
        consigneeAddressId:
          input.consigneeAddressId || bkg.consigneeAddressId || undefined,
        notifyAddressId:
          input.notifyAddressId || bkg.notifyAddressId || undefined,
        dischargeAgentAddressId:
          input.dischargeAgentAddressId ||
          bkg.dischargeAgentAddressId ||
          undefined,
        isToOrder:
          input.isToOrder !== undefined
            ? input.isToOrder
            : bkg.isToOrder || undefined,
        orderOf: input.orderOf || bkg.orderOf || undefined,
        fallbackShipperName: shipperNameVal,
        fallbackConsigneeName: consigneeNameVal,
      },
      tx,
    );

    const blPayload = {
      blNumber: blReference,
      bookingReference: bkg.referenceNumber,
      carrierBookingNumber,
      trackingNumber,
      carrier: carrierName,
      shipperName: shipperNameVal,
      consigneeName: consigneeNameVal,
      shipper: {
        name: shipperNameVal,
      },
      consignee: {
        name: consigneeNameVal,
      },
      notifyParty: input.isToOrder
        ? "Mandatory Notify Party"
        : "Same as Consignee",
      blParties: resolvedBlSnapshot,
      shipperBox: resolvedBlSnapshot.shipper.rawBlock,
      consigneeBox: resolvedBlSnapshot.consignee.rawBlock,
      notifyBox: resolvedBlSnapshot.notify.rawBlock,
      agentBox: resolvedBlSnapshot.agent.rawBlock,
      vesselName,
      voyageNumber,
      portOfLoading: bkg.origin || "CNSHA",
      portOfDischarge: bkg.destination || "ESBCN",
      equipment: bkg.equipment || "40HC",
      containerNumber,
      sealNumber,
      commodity: details.commodity || "General Cargo",
      grossWeightKg: weightKg,
      incoterm,
      freightRate: details.rateAmount ?? 2450,
      currency: details.currency || "USD",
      issuedAt: now.toISOString(),
    };

    const sha256Hash = crypto
      .createHash("sha256")
      .update(JSON.stringify(blPayload))
      .digest("hex");

    await tx
      .insert(documents)
      .values({
        id: blDocumentId,
        shipmentId,
        name: `Draft_Bill_of_Lading_${blReference}.pdf`,
        type: "BILL_OF_LADING",
        documentReference: blReference,
        sha256Hash,
        status: "DRAFT",
        payloadData: blPayload,
        fileSize: 48200,
        url: `/api/bookings/${bkg.id}/bol`,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();

    // 5. Materialize Port Drayage Transport Order if drayageQuote is present
    let createdDrayageOrder: MaterializedDrayageOrderSummary | null = null;
    const drayageData = details.drayageQuote;
    if (drayageData) {
      try {
        // 5.1 Resolve origin port terminal address
        const terminalUnLocode = bkg.destination || "ESBCN";
        const terminalCandidates = await tx
          .select()
          .from(addresses)
          .where(
            and(
              inArray(addresses.addressType, [
                ...TERMINAL_CODES,
              ] as AddressType[]),
              eq(addresses.unLocode, terminalUnLocode),
            ),
          )
          .limit(1);

        let originTerminal: AddressRow | undefined = terminalCandidates[0];
        if (!originTerminal) {
          const anyTerminal = await tx
            .select()
            .from(addresses)
            .where(
              inArray(addresses.addressType, [
                ...TERMINAL_CODES,
              ] as AddressType[]),
            )
            .limit(1);
          originTerminal = anyTerminal[0];
        }

        // 5.2 Resolve destination delivery address
        const targetDestId =
          input.drayageDestinationAddressId ||
          drayageData.destinationAddressId ||
          details.drayageDestinationAddressId ||
          input.consigneeAddressId ||
          bkg.consigneeAddressId;

        let destinationAddress: AddressRow | null = null;
        if (targetDestId) {
          const destRows = await tx
            .select()
            .from(addresses)
            .where(eq(addresses.id, targetDestId))
            .limit(1);
          destinationAddress = destRows[0] || null;
        }

        if (!destinationAddress) {
          const warehouseRows = await tx
            .select()
            .from(addresses)
            .where(
              inArray(addresses.addressType, [
                ...PICKUP_DELIVERY_LOCATION_CODES,
              ] as AddressType[]),
            )
            .limit(1);
          destinationAddress = warehouseRows[0] || null;
        }

        // 5.3 Resolve haulier address
        const targetHaulierId =
          input.haulierAddressId ||
          drayageData.haulierAddressId ||
          details.haulierAddressId;

        let haulierAddress: AddressRow | null = null;
        if (targetHaulierId) {
          const haulierRows = await tx
            .select()
            .from(addresses)
            .where(eq(addresses.id, targetHaulierId))
            .limit(1);
          haulierAddress = haulierRows[0] || null;
        }

        if (!haulierAddress) {
          const anyHaulier = await tx
            .select()
            .from(addresses)
            .where(
              inArray(addresses.addressType, [
                ...HAULIER_CODES,
              ] as AddressType[]),
            )
            .limit(1);
          haulierAddress = anyHaulier[0] || null;
        }

        // 5.4 Insert drayage transport order if all 3 addresses are present
        if (originTerminal && destinationAddress && haulierAddress) {
          const orderId = `dry_${uuidv4().substring(0, 8)}`;
          let orderNumber = `DRY-${year}${String(now.getMonth() + 1).padStart(2, "0")}-${crypto.randomInt(1000, 10000)}`;
          for (let attempt = 0; attempt < 5; attempt++) {
            const candidate = `DRY-${year}${String(now.getMonth() + 1).padStart(2, "0")}-${crypto.randomInt(1000, 10000)}`;
            const existing = await tx
              .select({ id: drayageTransportOrders.id })
              .from(drayageTransportOrders)
              .where(eq(drayageTransportOrders.orderNumber, candidate))
              .limit(1);
            if (existing.length === 0) {
              orderNumber = candidate;
              break;
            }
          }

          const distKm = Number(drayageData.distanceKm) || 42.5;
          const bRate =
            Number(drayageData.baseRate ?? drayageData.baseRateEuro) || 280;
          const fuelSur =
            Number(
              drayageData.fuelSurcharge ?? drayageData.fuelSurchargeEuro,
            ) || 42;
          const tolls =
            Number(drayageData.tollsCost ?? drayageData.tollsEurovignette) ||
            12;
          const extras = Number(drayageData.extraSurcharges) || 0;
          const subtotal =
            Number(drayageData.subtotalCost ?? drayageData.subtotalNet) ||
            bRate + fuelSur + tolls + extras;
          const margin =
            Number(drayageData.profitMargin) ||
            Number((subtotal * 0.15).toFixed(2));
          const totalGross =
            Number(drayageData.totalGrossCost ?? drayageData.totalGross) ||
            subtotal + margin;

          const co2Wtw =
            Number(
              drayageData.co2WtwKg ?? drayageData.conventionalDieselKgCO2e,
            ) || 38.2;
          const co2Ttw =
            Number(drayageData.co2TtwKg) || Number((co2Wtw * 0.8).toFixed(1));
          const co2Wte =
            Number(drayageData.co2WteKg) || Number((co2Wtw * 0.2).toFixed(1));
          const intensity =
            Number(drayageData.emissionsIntensityFactor) || 0.062;

          const pin = String(crypto.randomInt(1000, 10000));
          const qrDigest = crypto
            .createHash("sha256")
            .update(
              `${orderNumber}:${haulierAddress.companyName}:${totalGross}:${pin}`,
            )
            .digest("hex");

          const windowStart = new Date(
            now.getTime() + 24 * 60 * 60 * 1000,
          ).toISOString();
          const windowEnd = new Date(
            now.getTime() + 28 * 60 * 60 * 1000,
          ).toISOString();

          await tx.insert(drayageTransportOrders).values({
            id: orderId,
            orderNumber,
            status: "DISPATCHED",
            shipmentId,
            bookingReference: bkg.referenceNumber,
            containerNumber,
            containerType: bkg.equipment || "40HC",
            cargoWeightKg: weightKg,
            isDangerousGoods: !!drayageData.isDangerousGoods,
            requiresGenset: !!drayageData.requiresGenset,
            haulierAddressId: haulierAddress.id,
            originAddressId: originTerminal.id,
            destinationAddressId: destinationAddress.id,
            distanceKm: distKm,
            baseRate: bRate,
            fuelSurcharge: fuelSur,
            tollsCost: tolls,
            extraSurcharges: extras,
            subtotalCost: subtotal,
            profitMargin: margin,
            totalGrossCost: totalGross,
            currency: drayageData.currency || "EUR",
            co2WtwKg: co2Wtw,
            co2TtwKg: co2Ttw,
            co2WteKg: co2Wte,
            emissionsIntensityFactor: intensity,
            driverPickupPin: pin,
            qrDigest,
            appointmentWindowStart: windowStart,
            appointmentWindowEnd: windowEnd,
            notes: `Port Drayage dispatched from booking ${bkg.referenceNumber} to inland destination.`,
            createdAt: now.toISOString(),
            updatedAt: now.toISOString(),
          });

          const drayageEvt = {
            id: `evt_${uuidv4().substring(0, 8)}`,
            shipmentId,
            status: "DRAYAGE_DISPATCHED",
            location: `${originTerminal.companyName || terminalUnLocode} ➔ ${destinationAddress.city || "Inland"} (${distKm} km)`,
            recordedAt: new Date(now.getTime() + 3000),
          };
          await tx.insert(shipmentEventLogs).values(drayageEvt);
          milestoneEvents.push(drayageEvt);

          createdDrayageOrder = {
            id: orderId,
            orderNumber,
            status: "DISPATCHED",
            originTerminal: originTerminal.companyName,
            destination:
              destinationAddress.companyName || destinationAddress.city,
            haulier: haulierAddress.companyName,
            distanceKm: distKm,
            totalGrossCost: totalGross,
            currency: drayageData.currency || "EUR",
            co2WtwKg: co2Wtw,
          };
        }
      } catch (drayageErr) {
        console.error(
          "Failed to auto-materialize drayage transport order:",
          drayageErr,
        );
      }
    }

    // 5.5 Auto-Materialize Customs Clearance Declaration Docket (DUA) if not present
    let createdCustomsDeclaration:
      CustomsDeclarationRow | MaterializedCustomsDeclarationSummary | null =
      null;
    try {
      const existingDecl = await tx
        .select()
        .from(customsDeclarations)
        .where(eq(customsDeclarations.shipmentId, shipmentId))
        .limit(1);

      if (existingDecl.length > 0) {
        createdCustomsDeclaration = existingDecl[0];
      } else {
        const destUnlocode = (bkg.destination || "ESBCN").toUpperCase();
        const brokerCandidates = await tx
          .select()
          .from(addresses)
          .where(
            and(
              eq(addresses.addressType, "CBA"),
              eq(addresses.unLocode, destUnlocode),
            ),
          )
          .limit(1);

        const resolvedBroker =
          brokerCandidates[0] ||
          (
            await tx
              .select()
              .from(addresses)
              .where(eq(addresses.addressType, "CBA"))
              .limit(1)
          )[0];

        const hsCodeRows = await tx
          .select()
          .from(hsCodes)
          .where(eq(hsCodes.code, "8504.40.90.90"))
          .limit(1);
        const resolvedHs =
          hsCodeRows[0] || (await tx.select().from(hsCodes).limit(1))[0];

        const declId = `dec_${uuidv4().substring(0, 8)}`;
        // AEAT assigns the DUA number on admission; none exists yet.
        const duaNumber: string | null = null;
        const customsVal = details.rateAmount ? details.rateAmount * 8 : 25000;
        const dutyRate = resolvedHs?.adValoremDuty ?? 0.033;
        const vatRateVal = resolvedHs?.vatRate ?? 0.21;
        const dutyAmt = Math.round(customsVal * dutyRate * 100) / 100;
        const taxAmt =
          Math.round((customsVal + dutyAmt) * vatRateVal * 100) / 100;
        const totalPay = Math.round((dutyAmt + taxAmt) * 100) / 100;
        const origCountry =
          bkg.origin && bkg.origin.length >= 2
            ? bkg.origin.substring(0, 2).toUpperCase()
            : "CN";
        const destCountry =
          bkg.destination && bkg.destination.length >= 2
            ? bkg.destination.substring(0, 2).toUpperCase()
            : "ES";

        const duaDataJson = JSON.stringify({
          box1_declaration: "IM",
          box2_consignor: shipperNameVal,
          box8_consignee: consigneeNameVal,
          box14_declarant: resolvedBroker?.companyName || "AEO Customs Broker",
          box15_countryOfExport: origCountry,
          box17_countryOfDestination: destCountry,
          box33_commodityCode: resolvedHs?.code || "8504.40.90.90",
          box38_netMassKg: weightKg,
          box47_calculationOfTaxes: {
            customsValue: customsVal,
            dutiesAmount: dutyAmt,
            taxesAmount: taxAmt,
            totalPayable: totalPay,
          },
        });

        await tx.insert(customsDeclarations).values({
          id: declId,
          shipmentId,
          brokerId: resolvedBroker ? resolvedBroker.id : null,
          hsCodeId: resolvedHs ? resolvedHs.id : null,
          blNumber: blReference,
          duaNumber,
          type: "Import",
          customsValue: customsVal,
          dutiesAmount: dutyAmt,
          taxesAmount: taxAmt,
          totalPayable: totalPay,
          status: "Orange Channel",
          eoriNumber: "ESA12345678",
          originCountry: origCountry,
          destinationCountry: destCountry,
          duaData: duaDataJson,
          createdAt: now,
          updatedAt: now,
        });

        const customsEvt = {
          id: `evt_${uuidv4().substring(0, 8)}`,
          shipmentId,
          status: "CUSTOMS_DECLARATION_LODGED",
          location: `Customs Port Entry (${destUnlocode}) — DUA ${duaNumber ?? declId} (Canal Naranja)`,
          recordedAt: new Date(now.getTime() + 4000),
        };
        await tx.insert(shipmentEventLogs).values(customsEvt);
        milestoneEvents.push(customsEvt);

        createdCustomsDeclaration = {
          id: declId,
          shipmentId,
          duaNumber,
          blNumber: blReference,
          status: "Orange Channel",
          customsValue: customsVal,
          totalPayable: totalPay,
          brokerName: resolvedBroker?.companyName || "AEO Customs Broker",
        };
      }
    } catch (customsErr) {
      console.error(
        "Failed to auto-materialize customs declaration:",
        customsErr,
      );
    }

    // 6. Update Booking Status to CONFIRMED with full linkage
    const updatedDetails = {
      ...details,
      carrierBookingNumber,
      shipmentId,
      trackingNumber,
      blDocumentId,
      blReference,
      containerNumber,
      sealNumber,
      drayageOrderId: createdDrayageOrder?.id || details.drayageOrderId || null,
      customsDeclarationId: createdCustomsDeclaration?.id || null,
      confirmedAt: now.toISOString(),
    };

    const updatedBookingRows = await tx
      .update(bookings)
      .set({
        status: "CONFIRMED",
        shipmentId,
        vessel: vesselName,
        voyage: voyageNumber,
        cargoDetails: JSON.stringify(updatedDetails),
        shipperAddressId:
          input.shipperAddressId || bkg.shipperAddressId || null,
        consigneeAddressId:
          input.consigneeAddressId || bkg.consigneeAddressId || null,
        notifyAddressId: input.notifyAddressId || bkg.notifyAddressId || null,
        dischargeAgentAddressId:
          input.dischargeAgentAddressId || bkg.dischargeAgentAddressId || null,
        isToOrder:
          input.isToOrder !== undefined ? !!input.isToOrder : !!bkg.isToOrder,
        orderOf:
          input.orderOf !== undefined ? input.orderOf : bkg.orderOf || null,
        blPartiesSnapshot: JSON.stringify(resolvedBlSnapshot),
        updatedAt: now,
      })
      .where(eq(bookings.id, bkg.id))
      .returning();

    // 7. Emit unified ADR 0082 `booking.confirmed` event inside the transaction
    await outboxBus.publish(
      {
        eventType: "booking.confirmed",
        producerContext: "booking-lifecycle",
        aggregateType: "Booking",
        aggregateId: bkg.id,
        correlationId: bkg.referenceNumber || bkg.id,
        causationId: bkg.quoteId || bkg.id,
        payload: {
          bookingId: bkg.id,
          shipmentId,
          companyId: bkg.customerId || "c-1",
          quoteId: bkg.quoteId || null,
          referenceNumber: bkg.referenceNumber,
          trackingNumber,
          origin: bkg.origin || "CNSHA",
          destination: bkg.destination || "ESBCN",
          equipment: bkg.equipment || "40HC",
          weightKg,
          commodity: details.commodity || "General Commercial Cargo",
          rateAmount: details.rateAmount ?? 2450,
          currency: details.currency || "USD",
        },
      },
      tx,
    );

    const createdShipment = await tx
      .select()
      .from(shipments)
      .where(eq(shipments.id, shipmentId))
      .limit(1);

    const createdDoc = await tx
      .select()
      .from(documents)
      .where(eq(documents.id, blDocumentId))
      .limit(1);

    return {
      booking: formatBookingRecord(updatedBookingRows[0]),
      shipment: createdShipment[0],
      container: {
        containerNumber,
        sealNumber,
        containerType: bkg.equipment || "40HC",
        weight: weightKg,
      },
      milestones: milestoneEvents,
      events: milestoneEvents,
      blDocument: createdDoc[0] || {
        id: blDocumentId,
        documentReference: blReference,
        status: "DRAFT",
        sha256Hash,
        payloadData: blPayload,
      },
      drayageOrder: createdDrayageOrder,
      customsDeclaration: createdCustomsDeclaration,
    };
  });
}
