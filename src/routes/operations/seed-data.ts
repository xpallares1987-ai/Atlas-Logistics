/**
 * @file seed-data.ts
 * @description Operations domain seeder initializing demo shipments, containers, warehouse traffic, and inventory.
 * @module @atlas/routes/operations/seed-data
 * @see {@link docs/superpowers/plans/2026-11-15-issue-9-strict-eslint-restoration-routes.md}
 */

import crypto from "crypto";
import { db } from "../../db/index.js";
import {
  shipments,
  shipmentContainers,
  bookings,
  warehouseTraffic,
} from "../../db/schema/operations.js";
import { companies, locations } from "../../db/schema/core.js";
import { warehouseInventory } from "../../db/schema/support.js";
import { eq } from "drizzle-orm";
import { getOperatorCompanyId } from "../../lib/tenancy/tenancy-context.js";
import { isRuntimeDemoDataEnabled } from "../../lib/demo-data.js";

export async function ensureOperationsSeedData() {
  // Demo rows are for development and tests only; production reads real data.
  if (!isRuntimeDemoDataEnabled()) return;

  // 1. Companies - Unconditionally ensure all required companies exist
  await db
    .insert(companies)
    .values([
      { id: "c-1", name: "Demo Customer Ltd", taxId: "ESA12345678" },
      { id: "c-2", name: "Tech Solutions", taxId: "ESB12345678" },
      { id: "c-3", name: "Food Logistics", taxId: "ESC12345678" },
      { id: "c-4", name: "Global Packaging", taxId: "ESD12345678" },
      { id: "comp_1", name: "Atlas Forwarding", taxId: "ESE12345678" },
    ])
    .onConflictDoNothing();

  // 2. Locations - Unconditionally ensure all required locations exist
  await db
    .insert(locations)
    .values([
      {
        id: "WH-BCN-01",
        type: "WAREHOUSE",
        name: "Barcelona Hub",
        address: "BCN Port",
        companyId: "c-1",
      },
      {
        id: "WH-EXT-VAL",
        type: "WAREHOUSE",
        name: "Valencia Logistics",
        address: "VAL Port",
        companyId: "c-2",
      },
    ])
    .onConflictDoNothing();

  // 3. Demo Shipment for cargo items / containers
  const existingShip = await db
    .select()
    .from(shipments)
    .where(eq(shipments.id, "sh_demo_master"))
    .limit(1);
  if (existingShip.length === 0) {
    await db
      .insert(shipments)
      .values({
        id: "sh_demo_master",
        status: "Pending",
        serviceType: "LCL",
        origin: "Shanghai, CN",
        destination: "Barcelona, ES",
        companyId: "c-1",
      })
      .onConflictDoNothing();
  }

  // 3a. Canonical Demo Shipment sh_demo_01 (BK-2026-67116)
  const existingDemo01 = await db
    .select()
    .from(shipments)
    .where(eq(shipments.id, "sh_demo_01"))
    .limit(1);
  if (existingDemo01.length === 0) {
    await db
      .insert(shipments)
      .values({
        id: "sh_demo_01",
        trackingNumber: "BK-2026-67116",
        status: "IN_TRANSIT",
        incoterm: "CIF",
        serviceType: "FCL",
        vesselName: "MSC ISABELLA",
        voyageNumber: "VOY-2026-88",
        origin: "Puerto de Valencia (ESVLC)",
        destination: "New York Container Terminal (USNYC)",
        weight: 28450,
        companyId: "c-1",
      })
      .onConflictDoNothing();
  }

  // 3b. Seed Containers for sh_demo_master and sh_demo_01
  const existingContainers = await db
    .select()
    .from(shipmentContainers)
    .where(eq(shipmentContainers.shipmentId, "sh_demo_master"))
    .limit(1);
  if (existingContainers.length === 0) {
    await db
      .insert(shipmentContainers)
      .values([
        {
          id: "c-1",
          shipmentId: "sh_demo_master",
          containerNumber: "MSCU-827491-0",
          containerType: "40HC",
          sealNumber: "SL-99182",
          weight: 18450,
        },
        {
          id: "c-2",
          shipmentId: "sh_demo_master",
          containerNumber: "CMAU-554129-3",
          containerType: "20DC",
          sealNumber: "SL-44102",
          weight: 12200,
        },
        {
          id: "demo-cont-1",
          shipmentId: "sh_demo_master",
          containerNumber: "HLCU-902811-4",
          containerType: "40ft High Cube",
          sealNumber: "SL-77123",
          weight: 21000,
        },
      ])
      .onConflictDoNothing();
  }

  // Ensure MSKU9284712 container for sh_demo_01
  await db
    .insert(shipmentContainers)
    .values({
      id: "cnt_msku_9284712",
      shipmentId: "sh_demo_01",
      containerNumber: "MSKU9284712",
      containerType: "40HC",
      sealNumber: "ISO-17712-H-881920",
      weight: 28450,
    })
    .onConflictDoNothing();

  // Ensure BK-2026-67116 booking
  const existingBk = await db
    .select()
    .from(bookings)
    .where(eq(bookings.referenceNumber, "BK-2026-67116"))
    .limit(1);
  if (existingBk.length === 0) {
    await db
      .insert(bookings)
      .values({
        id: "bk_demo_01",
        referenceNumber: "BK-2026-67116",
        customerId: "c-1",
        status: "Confirmed",
        origin: "Puerto de Valencia (ESVLC)",
        destination: "New York Container Terminal (USNYC)",
        serviceType: "FCL",
        vessel: "MSC ISABELLA",
        voyage: "VOY-2026-88",
        cargoDetails: JSON.stringify([
          {
            description: "Industrial Robotics & Tooling",
            grossWeightKg: 28450,
          },
        ]),
      })
      .onConflictDoNothing();
  }

  // 4. Bookings
  const existingBooking = await db.select().from(bookings).limit(1);
  if (existingBooking.length === 0) {
    const { randomUUID } = crypto;
    const mockBookings = [
      {
        id: randomUUID(),
        referenceNumber: "BKG-A1B2C3",
        customerId: "c-1",
        status: "Pending",
        origin: "Shanghai, CN",
        destination: "Los Angeles, US",
        serviceType: "FCL",
        equipment: "40HC",
        cargoDetails: JSON.stringify([
          { description: "Electronics", grossWeightKg: 12000 },
        ]),
        estimatedDeparture: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000),
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: randomUUID(),
        referenceNumber: "BKG-X9Y8Z7",
        customerId: "c-2",
        status: "Pending",
        origin: "Rotterdam, NL",
        destination: "New York, US",
        serviceType: "LCL",
        equipment: "Pallets",
        cargoDetails: JSON.stringify([
          { description: "Machinery Parts", grossWeightKg: 3500 },
        ]),
        estimatedDeparture: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000),
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: randomUUID(),
        referenceNumber: "BKG-M5N6O7",
        customerId: "c-1",
        status: "Confirmed",
        origin: "Shenzhen, CN",
        destination: "Hamburg, DE",
        serviceType: "FCL",
        equipment: "20DC",
        vessel: "CMA CGM Marco Polo",
        voyage: "043E",
        cargoDetails: JSON.stringify([
          { description: "Toys", grossWeightKg: 8000 },
        ]),
        estimatedDeparture: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000),
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ];
    await db.insert(bookings).values(mockBookings);
  }

  // 5. Warehouse Traffic
  const existingTraffic = await db.select().from(warehouseTraffic).limit(1);
  if (existingTraffic.length === 0) {
    const mockTraffic = [
      {
        id: "TRK-901",
        deviceNumber: "7892-LMX",
        deviceType: "TRUCK",
        status: "WAITING",
        eta: "10:30 AM",
        assignedDock: "DOCK-1",
        cargoDescription: "4 Reels (Paper Rolls)",
        totalWeightExpected: 100000,
        expectedQuantity: 4,
        type: "INBOUND",
      },
      {
        id: "TRK-902",
        deviceNumber: "7893-LMX",
        deviceType: "TRUCK",
        status: "DOCK_ASSIGNED",
        eta: "11:00 AM",
        assignedDock: "DOCK-2",
        cargoDescription: "10 Pallets (Electronics)",
        totalWeightExpected: 5000,
        expectedQuantity: 10,
        type: "OUTBOUND",
      },
    ];
    await db.insert(warehouseTraffic).values(mockTraffic);
  }

  // 6. Warehouse Inventory
  const existingInventory = await db.select().from(warehouseInventory).limit(1);
  if (existingInventory.length === 0) {
    const mockInventory = [
      {
        id: "SKU-A101-1",
        locationId: "WH-BCN-01",
        ownership: "INTERNAL",
        customer: "Global Packaging",
        productCode: "SKU-A101",
        itemDescription: "Paper Rolls",
        quantity: 4,
        status: "AVAILABLE",
        zone: "DRY",
      },
      {
        id: "SKU-B202-1",
        locationId: "WH-EXT-VAL",
        ownership: "EXTERNAL",
        customer: "Tech Solutions",
        productCode: "SKU-B202",
        itemDescription: "Electronics",
        quantity: 10,
        status: "RESERVED",
        zone: "DRY",
      },
      {
        id: "SKU-C303-1",
        locationId: "WH-BCN-01",
        ownership: "INTERNAL",
        customer: "Food Logistics",
        productCode: "SKU-C303",
        itemDescription: "Frozen Goods",
        quantity: 2,
        status: "AVAILABLE",
        zone: "COLD",
      },
    ];
    // Demo stock is the operator's own: no customer company sees it.
    const operatorCompanyId = getOperatorCompanyId();
    await db.insert(warehouseInventory).values(
      mockInventory.map((item) => ({
        ...item,
        companyId: operatorCompanyId,
      })),
    );
  }
}
