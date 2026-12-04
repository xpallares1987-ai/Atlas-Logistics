/**
 * @file intermodal-dispatch.service.ts
 * @description Operational service managing Inland Waterway Corridors, Barges,
 * Scheduled Rotations, and Multi-Modal Intermodal Dispatch Orders in SQLite WAL mode.
 * @module @atlas/services/operations/intermodal-dispatch
 * @see {@link docs/adr/0046-intermodal-rail-and-barge-corridor-dispatch-engine.md}
 */

import { eq, desc, type SQL } from "drizzle-orm";
import { db } from "../../db/index.js";
import {
  inlandWaterwayCorridors,
  inlandBarges,
  bargeRotations,
  intermodalDispatchOrders,
  NewIntermodalDispatchOrder,
} from "../../db/schema/intermodal_barge.js";
import {
  evaluateMultimodalRoutes,
  RoutingEvaluationRequest,
  MultiModalComparison,
} from "../../scm/engines/intermodal-dispatch.engine.js";

export class IntermodalDispatchService {
  /**
   * Initializes and seeds canonical European inland waterway corridors if database is unseeded.
   */
  async ensureSeededCorridors(): Promise<void> {
    const existing = await db
      .select({ id: inlandWaterwayCorridors.id })
      .from(inlandWaterwayCorridors)
      .limit(1);

    if (existing.length === 0) {
      const now = new Date().toISOString();
      await db.insert(inlandWaterwayCorridors).values([
        {
          id: "corr_rhine_alpine",
          code: "RHINE_ALPINE_CORRIDOR",
          name: "Rhine-Alpine Inland Waterway Corridor (Rotterdam - Duisburg - Basel)",
          riverName: "Rhine",
          originPortCode: "NLRTM",
          destinationPortCode: "DEDUI",
          referenceGaugeStation: "Kaub / Rhine Mile 546",
          normalGaugeDraughtMeters: 2.5,
          criticalLowWaterDraughtMeters: 1.5,
          maxBargeLengthMeters: 135,
          maxBargeBeamMeters: 14.2,
          distanceKm: 235.0,
          createdAt: now,
        },
        {
          id: "corr_danube_east",
          code: "DANUBE_CORRIDOR",
          name: "Danube Inland Freight Corridor (Passau - Vienna - Budapest)",
          riverName: "Danube",
          originPortCode: "DEPAS",
          destinationPortCode: "ATVIE",
          referenceGaugeStation: "Pfelling / Danube Km 2305",
          normalGaugeDraughtMeters: 2.7,
          criticalLowWaterDraughtMeters: 1.6,
          maxBargeLengthMeters: 110,
          maxBargeBeamMeters: 11.45,
          distanceKm: 310.0,
          createdAt: now,
        },
        {
          id: "corr_seine_nord",
          code: "SEINE_SCHELDT_CORRIDOR",
          name: "Seine-Scheldt Canal & River Corridor (Le Havre - Rouen - Paris)",
          riverName: "Seine",
          originPortCode: "FRLEH",
          destinationPortCode: "FRPAR",
          referenceGaugeStation: "Rouen Maritime Gauge",
          normalGaugeDraughtMeters: 3.2,
          criticalLowWaterDraughtMeters: 2.0,
          maxBargeLengthMeters: 125,
          maxBargeBeamMeters: 11.4,
          distanceKm: 185.0,
          createdAt: now,
        },
      ]);

      await db.insert(inlandBarges).values([
        {
          id: "barge_atlas_rhine_01",
          eniNumber: "02325411",
          name: "Atlas Rhine Trader I",
          bargeType: "CONTAINER_BARGE",
          maxTeuCapacity: 192,
          deadweightTonnes: 2680.0,
          emptyDraughtMeters: 0.85,
          maxLadenDraughtMeters: 3.2,
          airDraughtEmptyMeters: 6.4,
          operatingCorridorId: "corr_rhine_alpine",
          status: "AVAILABLE",
          createdAt: now,
        },
        {
          id: "barge_atlas_convoy_02",
          eniNumber: "02334812",
          name: "Atlas Albatross Push Convoy",
          bargeType: "PUSH_CONVOY_4_BARGES",
          maxTeuCapacity: 384,
          deadweightTonnes: 4950.0,
          emptyDraughtMeters: 1.1,
          maxLadenDraughtMeters: 3.5,
          airDraughtEmptyMeters: 7.2,
          operatingCorridorId: "corr_rhine_alpine",
          status: "COMMITTED_IN_ROTATION",
          createdAt: now,
        },
      ]);

      await db.insert(bargeRotations).values([
        {
          id: "rot_rhine_2026_01",
          rotationNumber: "ROT-RHINE-2026-081",
          bargeId: "barge_atlas_rhine_01",
          corridorId: "corr_rhine_alpine",
          originTerminal: "Rotterdam ECT Delta Terminal",
          destinationTerminal: "Duisburg Gateway Terminal (DGT)",
          scheduledDeparture: "2026-12-01T08:00:00Z",
          scheduledArrival: "2026-12-02T14:00:00Z",
          currentWaterGaugeReadingMeters: 2.1,
          isLowWaterRestricted: false,
          allocatedTeu: 142,
          maxPermissibleTeu: 192,
          status: "PLANNED",
          createdAt: now,
        },
      ]);
    }
  }

  /**
   * Lists all inland waterway corridors.
   */
  async listCorridors() {
    await this.ensureSeededCorridors();
    return db.select().from(inlandWaterwayCorridors);
  }

  /**
   * Lists all inland barges with corridor links.
   */
  async listBarges() {
    await this.ensureSeededCorridors();
    return db.select().from(inlandBarges);
  }

  /**
   * Lists all barge voyage rotations.
   */
  async listRotations() {
    await this.ensureSeededCorridors();
    return db
      .select()
      .from(bargeRotations)
      .orderBy(desc(bargeRotations.createdAt));
  }

  /**
   * Evaluates multimodal route alternatives comparing Pure Road, Rail, and Inland Barge.
   */
  evaluateRoute(request: RoutingEvaluationRequest): MultiModalComparison {
    return evaluateMultimodalRoutes(request);
  }

  /**
   * Creates a confirmed intermodal dispatch order.
   */
  async createDispatchOrder(orderData: {
    tenantId?: string;
    shipmentId: string;
    shipmentReference: string;
    selectedCorridorType: "PURE_ROAD" | "RAIL_INTERMODAL" | "BARGE_INTERMODAL";
    originLocation: string;
    destinationLocation: string;
    containerNumber: string;
    totalTeu?: number;
    cargoGrossWeightKg: number;
    preCarriageDrayageDistanceKm?: number;
    mainHaulDistanceKm: number;
    onCarriageDrayageDistanceKm?: number;
    totalTransitTimeHours: number;
    totalFreightCostEur: number;
    totalCo2eEmissionsKg: number;
    co2eSavingsPercentVsRoad?: number;
    assignedTrainConsistId?: string;
    assignedBargeRotationId?: string;
  }) {
    await this.ensureSeededCorridors();
    const now = new Date().toISOString();
    const dispatchId = `disp_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const dispatchOrderNumber = `DISP-2026-${Math.floor(1000 + Math.random() * 9000)}`;

    const newOrder: NewIntermodalDispatchOrder = {
      id: dispatchId,
      dispatchOrderNumber,
      tenantId: orderData.tenantId || "c-1",
      shipmentId: orderData.shipmentId,
      shipmentReference: orderData.shipmentReference,
      selectedCorridorType: orderData.selectedCorridorType,
      originLocation: orderData.originLocation,
      destinationLocation: orderData.destinationLocation,
      containerNumber: orderData.containerNumber,
      totalTeu: orderData.totalTeu ?? 1,
      cargoGrossWeightKg: orderData.cargoGrossWeightKg,
      preCarriageDrayageDistanceKm: orderData.preCarriageDrayageDistanceKm ?? 0,
      mainHaulDistanceKm: orderData.mainHaulDistanceKm,
      onCarriageDrayageDistanceKm: orderData.onCarriageDrayageDistanceKm ?? 0,
      totalTransitTimeHours: orderData.totalTransitTimeHours,
      totalFreightCostEur: orderData.totalFreightCostEur,
      totalCo2eEmissionsKg: orderData.totalCo2eEmissionsKg,
      co2eSavingsPercentVsRoad: orderData.co2eSavingsPercentVsRoad ?? 0,
      assignedTrainConsistId: orderData.assignedTrainConsistId || null,
      assignedBargeRotationId: orderData.assignedBargeRotationId || null,
      status: "CONFIRMED",
      createdAt: now,
      updatedAt: now,
    };

    await db.insert(intermodalDispatchOrders).values(newOrder);

    const [created] = await db
      .select()
      .from(intermodalDispatchOrders)
      .where(eq(intermodalDispatchOrders.id, dispatchId));

    return created;
  }

  /**
   * Lists recent intermodal dispatch orders.
   */
  async listDispatchOrders(scope?: SQL) {
    await this.ensureSeededCorridors();
    return db
      .select()
      .from(intermodalDispatchOrders)
      .where(scope)
      .orderBy(desc(intermodalDispatchOrders.createdAt));
  }
}

export const intermodalDispatchService = new IntermodalDispatchService();
