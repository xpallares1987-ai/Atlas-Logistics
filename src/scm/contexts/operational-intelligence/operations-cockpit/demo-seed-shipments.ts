/**
 * @file demo-seed-shipments.ts
 * @description Seeds the canonical SCM Operations Cockpit demonstration orders,
 * shipments, route plans, cargo declarations, and equipment allocations.
 * @module @atlas/scm/contexts/operational-intelligence/operations-cockpit/demo-seed-shipments
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

import type { SecurityActorContext } from "../../../kernel/primitives.js";
import { createCustomerOrder } from "../../orders/order.context.js";
import { createShipmentExecution } from "../../shipment-execution/shipment.context.js";
import { publishShipmentRoutePlan } from "../../transport-planning/route-plan.context.js";
import {
  assignShipmentEquipment,
  declareShipmentCargo,
} from "../../cargo-equipment/cargo-equipment.context.js";

// ============================================================================
// 1. DEMO SHIPMENT & ORDER FIXTURE SEEDERS
// ============================================================================

export interface SeededCockpitShipmentRef {
  id: string;
  shipmentReference: string;
  customerName: string;
}

/**
 * Seeds the two baseline multimodal demo shipments (Sea FCL DG + Air Pharma Cold-Chain).
 */
export async function seedCockpitDemoShipments(
  actor: SecurityActorContext,
): Promise<{ shp1: SeededCockpitShipmentRef; shp2: SeededCockpitShipmentRef }> {
  // ==========================================================================
  // SEED EXPEDIENTE 1: ATLS-2026-84102 (SEA FCL — Lithium-Ion DG, AT_RISK)
  // ==========================================================================
  const ord1 = await createCustomerOrder(
    {
      orderNumber: "ORD-2026-90101",
      customerPartyId: "pty_iberian_ev_motors",
      customerName: "Iberian EV Motors & Energy S.A.",
      serviceMode: "FCL",
      incoterm: "FOB",
      movementScope: "PORT_TO_DOOR",
      originLocationId: "CNSHA",
      destinationLocationId: "ESBCN",
      cargoReadyDate: "2026-11-02",
      requiredDeliveryDate: "2026-12-04",
      autoConfirm: true,
      cargoRequirements: [
        {
          commodityDescription: "EV High-Voltage Battery Modules (UN3480)",
          hsCode: "8507.60.00",
          packageCount: 80,
          grossWeightKg: 21600,
          volumeCbm: 58,
          requestedEquipmentType: "40HC",
          isDangerousGoods: true,
        },
      ],
    },
    actor,
  );

  const shp1 = await createShipmentExecution(
    {
      shipmentReference: "ATLS-2026-84102",
      customerAccountId: "pty_iberian_ev_motors",
      customerName: "Iberian EV Motors & Energy S.A.",
      serviceMode: "SEA",
      serviceType: "FCL",
      incoterm: "FOB",
      direction: "IMPORT",
      originLocationId: "CNSHA",
      destinationLocationId: "ESBCN",
      orderAllocations: [
        {
          orderId: ord1.id,
          orderNumber: ord1.orderNumber,
          allocatedPackages: 80,
          allocatedWeightKg: 21600,
          allocatedVolumeCbm: 58,
        },
      ],
      externalRefs: [
        { type: "CARRIER_BOOKING", value: "MAEU-26094811", isPrimary: true },
        { type: "MASTER_BL", value: "MAEU991028471", isPrimary: false },
        { type: "HOUSE_BL", value: "HBL-ATLS-84102", isPrimary: false },
        { type: "CUSTOMER_PO", value: "PO-IBEV-7741", isPrimary: false },
      ],
    },
    actor,
  );

  await publishShipmentRoutePlan(
    {
      shipmentId: shp1.id,
      changeReason: "Initial v1 Route via Singapore Hub",
      stops: [
        {
          stopId: "st_sha",
          sequenceNo: 1,
          locationId: "CNSHA",
          locationName: "Shanghai Yangshan Deepwater Port",
          stopRole: "POL",
          cutOffs: {
            vgmCutOffAt: "2026-10-30T16:00:00Z",
            siCutOffAt: "2026-10-30T18:00:00Z",
            gateInCutOffAt: "2026-10-31T12:00:00Z",
          },
        },
        {
          stopId: "st_sin",
          sequenceNo: 2,
          locationId: "SGSIN",
          locationName: "PSA Singapore Transshipment Terminal",
          stopRole: "TRANSSHIPMENT",
        },
        {
          stopId: "st_bcn",
          sequenceNo: 3,
          locationId: "ESBCN",
          locationName: "BEST Terminal Port of Barcelona",
          stopRole: "POD",
        },
      ],
      legs: [
        {
          sequenceNo: 1,
          originStopId: "st_sha",
          destinationStopId: "st_sin",
          originLocode: "CNSHA",
          destinationLocode: "SGSIN",
          mode: "SEA",
          legCategory: "MAIN_CARRIAGE",
          carrierName: "Maersk",
          vesselOrFlight: "MAERSK MC-KINNEY MOLLER",
          voyageNumber: "618W",
          plannedDepartureAt: "2026-11-02T08:00:00Z",
          plannedArrivalAt: "2026-11-08T14:00:00Z",
        },
        {
          sequenceNo: 2,
          originStopId: "st_sin",
          destinationStopId: "st_bcn",
          originLocode: "SGSIN",
          destinationLocode: "ESBCN",
          mode: "SEA",
          legCategory: "MAIN_CARRIAGE",
          carrierName: "Maersk",
          vesselOrFlight: "MAERSK HANOI",
          voyageNumber: "620W",
          plannedDepartureAt: "2026-11-10T06:00:00Z",
          plannedArrivalAt: "2026-11-28T07:00:00Z",
        },
      ],
    },
    actor,
  );

  const crg1 = await declareShipmentCargo(
    {
      shipmentId: shp1.id,
      packages: [
        {
          packageType: "PALLET",
          quantity: 50,
          dimensionsCm: { length: 120, width: 100, height: 145 },
          grossWeightKg: 14600,
          volumeCbm: 40,
          stackable: false,
          marksAndNumbers: "IBEV-BAT-2026 / UN3480",
          goods: [
            {
              description: "Lithium-Ion Traction Battery Packs 800V",
              hsCode: "8507.60.00",
              countryOfOrigin: "CN",
              dangerousGoods: {
                unNumber: "UN3480",
                imoClass: "9",
                packingGroup: "II",
              },
            },
          ],
        },
        {
          packageType: "CRATE",
          quantity: 30,
          dimensionsCm: { length: 100, width: 80, height: 110 },
          grossWeightKg: 7000,
          volumeCbm: 18,
          stackable: true,
          marksAndNumbers: "IBEV-INV-2026",
          goods: [
            {
              description: "SiC Power Inverters & BMS Controllers",
              hsCode: "8504.40.85",
              countryOfOrigin: "CN",
            },
          ],
        },
      ],
    },
    actor,
  );

  await assignShipmentEquipment(
    {
      shipmentId: shp1.id,
      equipmentCategory: "CONTAINER",
      isoTypeCode: "40HC",
      equipmentNumber: "MSKU9482710",
      seals: ["SL-MAEU-99182", "SL-CUST-4401"],
      tareWeightKg: 3850,
      vgmWeightKg: 25450,
      pickupPin: "8842",
      status: "SEALED",
      cargoAllocations: [
        {
          cargoId: crg1.id,
          allocatedPackages: 80,
          allocatedWeightKg: 21600,
          allocatedVolumeCbm: 58,
        },
      ],
    },
    actor,
  );

  // ==========================================================================
  // SEED EXPEDIENTE 2: ATLS-2026-84215 (AIR PHARMA COLD-CHAIN — CRITICAL)
  // ==========================================================================
  const ord2 = await createCustomerOrder(
    {
      orderNumber: "ORD-2026-90102",
      customerPartyId: "pty_biopharma_iberia",
      customerName: "BioPharma Nordics & Iberia Labs",
      serviceMode: "AIR",
      incoterm: "CIP",
      movementScope: "DOOR_TO_DOOR",
      originLocationId: "DEFRA",
      destinationLocationId: "ESMAD",
      cargoReadyDate: "2026-10-29",
      requiredDeliveryDate: "2026-10-31",
      autoConfirm: true,
      cargoRequirements: [
        {
          commodityDescription: "Oncology Monoclonal Antibodies (+2°C to +8°C)",
          hsCode: "3002.15.00",
          packageCount: 12,
          grossWeightKg: 1840,
          volumeCbm: 9.6,
          requestedEquipmentType: "RKN_ENVIROTAINER",
          isTemperatureControlled: true,
        },
      ],
    },
    actor,
  );

  const shp2 = await createShipmentExecution(
    {
      shipmentReference: "ATLS-2026-84215",
      customerAccountId: "pty_biopharma_iberia",
      customerName: "BioPharma Nordics & Iberia Labs",
      serviceMode: "AIR",
      serviceType: "AIR_PHARMA_EXPRESS",
      incoterm: "CIP",
      direction: "IMPORT",
      originLocationId: "DEFRA",
      destinationLocationId: "ESMAD",
      orderAllocations: [
        {
          orderId: ord2.id,
          orderNumber: ord2.orderNumber,
          allocatedPackages: 12,
          allocatedWeightKg: 1840,
          allocatedVolumeCbm: 9.6,
        },
      ],
      externalRefs: [
        { type: "MAWB", value: "020-88492014", isPrimary: true },
        { type: "HAWB", value: "ATLS-FRA-9910", isPrimary: false },
      ],
    },
    actor,
  );

  await publishShipmentRoutePlan(
    {
      shipmentId: shp2.id,
      changeReason: "Direct Lufthansa Cargo Cool-Center Charter",
      stops: [
        {
          stopId: "st_fra",
          sequenceNo: 1,
          locationId: "DEFRA",
          locationName: "Frankfurt Pharma Hub Terminal",
          stopRole: "POL",
        },
        {
          stopId: "st_mad",
          sequenceNo: 2,
          locationId: "ESMAD",
          locationName: "Madrid-Barajas Air Cargo Cold Storage",
          stopRole: "POD",
        },
      ],
      legs: [
        {
          sequenceNo: 1,
          originStopId: "st_fra",
          destinationStopId: "st_mad",
          originLocode: "DEFRA",
          destinationLocode: "ESMAD",
          mode: "AIR",
          legCategory: "MAIN_CARRIAGE",
          carrierName: "Lufthansa Cargo",
          vesselOrFlight: "LH8314",
          voyageNumber: "29OCT",
          plannedDepartureAt: "2026-10-29T18:00:00Z",
          plannedArrivalAt: "2026-10-29T20:45:00Z",
        },
      ],
    },
    actor,
  );

  const crg2 = await declareShipmentCargo(
    {
      shipmentId: shp2.id,
      packages: [
        {
          packageType: "PALLET",
          quantity: 12,
          dimensionsCm: { length: 120, width: 80, height: 100 },
          grossWeightKg: 1840,
          volumeCbm: 9.6,
          stackable: false,
          marksAndNumbers: "PHARMA-GDP-2C8C",
          goods: [
            {
              description: "Biologic Therapeutic Vials (+2°C to +8°C Active)",
              hsCode: "3002.15.00",
              countryOfOrigin: "DE",
              temperatureControl: {
                minCelsius: 2,
                maxCelsius: 8,
                setPointCelsius: 5,
              },
            },
          ],
        },
      ],
    },
    actor,
  );

  await assignShipmentEquipment(
    {
      shipmentId: shp2.id,
      equipmentCategory: "ULD",
      isoTypeCode: "RKN",
      equipmentNumber: "RKN40912LH",
      seals: ["SL-GDP-77109"],
      tareWeightKg: 265,
      // Air ULD: SOLAS VGM does not apply (IATA chargeable weight governs)
      status: "GATED_IN",
      cargoAllocations: [
        {
          cargoId: crg2.id,
          allocatedPackages: 12,
          allocatedWeightKg: 1840,
          allocatedVolumeCbm: 9.6,
        },
      ],
    },
    actor,
  );

  return { shp1, shp2 };
}
