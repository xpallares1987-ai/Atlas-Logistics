/**
 * @file dry-port-intermodal-allocator.engine.ts
 * @description Autonomous Inland Logistics Hub Dry Port (ICD) Rail-Sea Intermodal Slot Allocator.
 * Synchronizes seaport vessel cut-off closing times with inland shuttle train departures,
 * enforces rail gross mass & TEU constraints, validates customs bonded ADT gate releases,
 * and optimizes wagon container sequence plans.
 * @module @atlas/scm/engines/dry-port-intermodal-allocator
 * @see {@link docs/adr/0072-autonomous-dry-port-intermodal-slot-allocator.md}
 */

// ============================================================================
// 1. DOMAIN INTERFACES & CATALOGS
// ============================================================================

export type DryPortCode =
  "COSLADA_MADRID" | "TMZ_ZARAGOZA" | "AZUQUECA_HENARES" | "DUISBURG_DIT";

export type SeaportCode = "ESVLC" | "ESBCN" | "ESALG" | "NLRTM";

export interface DryPortHub {
  code: DryPortCode;
  name: string;
  bondedWarehouseAdtCode: string; // e.g. "ESADT28001"
  railTrackLengthM: number; // e.g. 750m standard
  reachStackersCount: number;
}

export const DRY_PORT_HUBS: Record<DryPortCode, DryPortHub> = {
  COSLADA_MADRID: {
    code: "COSLADA_MADRID",
    name: "Puerto Seco de Coslada (Madrid)",
    bondedWarehouseAdtCode: "ESADT28001COSLADA",
    railTrackLengthM: 750,
    reachStackersCount: 4,
  },
  TMZ_ZARAGOZA: {
    code: "TMZ_ZARAGOZA",
    name: "Terminal Marítima de Zaragoza (tmZ)",
    bondedWarehouseAdtCode: "ESADT50001TMZ",
    railTrackLengthM: 750,
    reachStackersCount: 5,
  },
  AZUQUECA_HENARES: {
    code: "AZUQUECA_HENARES",
    name: "Puerto Seco de Azuqueca de Henares",
    bondedWarehouseAdtCode: "ESADT19001AZUQ",
    railTrackLengthM: 600,
    reachStackersCount: 3,
  },
  DUISBURG_DIT: {
    code: "DUISBURG_DIT",
    name: "Duisburg Intermodal Terminal (DIT)",
    bondedWarehouseAdtCode: "DEADT47001DIT",
    railTrackLengthM: 750,
    reachStackersCount: 6,
  },
};

export interface RailShuttleService {
  serviceId: string; // e.g. "SHUTTLE-COSLADA-VALENCIA-01"
  dryPortOrigin: DryPortCode;
  seaportDestination: SeaportCode;
  scheduledDepartureTime: string; // ISO string
  railTransitHours: number; // e.g. 6.5 hours
  maxTeuCapacity: number; // e.g. 60 TEU
  maxGrossWeightTonnes: number; // e.g. 1400 t
  railwayUndertaking: string; // e.g. "Renfe Mercancías", "Captrain"
}

export interface ContainerBookingCandidate {
  containerNumber: string; // e.g. "MSKU1234567"
  sizeTeu: 1 | 2; // 1 = 20ft (1 TEU), 2 = 40ft/45ft (2 TEU)
  grossWeightKg: number;
  vesselName: string;
  vesselClosingTime: string; // Cargo Cut-Off (ISO string)
  destinationPort: SeaportCode;
  customsStatus: "ADT_CLEARED" | "CUSTOMS_HOLD" | "T1_TRANSIT_ACTIVE";
  imdgClass?: string; // e.g. "3", "8"
  bookingRef: string;
}

export interface AllocatedContainerPlan {
  containerNumber: string;
  sizeTeu: 1 | 2;
  grossWeightKg: number;
  vesselClosingTime: string;
  hoursToCutOff: number;
  windowStatus: "SCHEDULED_SAFE" | "TIGHT_WINDOW_EXPEDITE" | "CUT_OFF_BREACH";
  assignedWagonIndex: number;
  customsCleared: boolean;
}

export interface TrainSlotAllocationResult {
  serviceId: string;
  dryPortOrigin: DryPortCode;
  seaportDestination: SeaportCode;
  scheduledDeparture: string;
  estimatedArrivalAtPort: string;
  totalTeuAllocated: number;
  totalTeuCapacity: number;
  teuUtilizationPercent: number;
  totalGrossMassTonnes: number;
  maxGrossMassTonnes: number;
  overallStatus:
    "OPTIMAL_SCHEDULED" | "EXPEDITE_REQUIRED" | "OVERCAPACITY_REJECTED";
  allocatedContainers: AllocatedContainerPlan[];
  rejectedContainers: Array<{
    containerNumber: string;
    rejectionReason: string;
  }>;
  outboxDirectives: string[];
}

// ============================================================================
// 2. CORE ENGINE IMPLEMENTATION
// ============================================================================

export class DryPortIntermodalAllocatorEngine {
  /**
   * Evaluates container roster against shuttle train capacity and vessel cut-off timings.
   */
  public allocateShuttleSlots(
    service: RailShuttleService,
    candidates: ContainerBookingCandidate[],
  ): TrainSlotAllocationResult {
    const hub = DRY_PORT_HUBS[service.dryPortOrigin];
    if (!hub) {
      throw new Error(`Unsupported dry port origin: ${service.dryPortOrigin}`);
    }

    const depDate = new Date(service.scheduledDepartureTime);
    if (isNaN(depDate.getTime())) {
      throw new Error(
        `Invalid scheduled departure time: ${service.scheduledDepartureTime}`,
      );
    }

    // Estimated arrival at seaport
    const arrivalTimeMs =
      depDate.getTime() + service.railTransitHours * 3600 * 1000;
    const estArrivalDate = new Date(arrivalTimeMs);
    const estimatedArrivalAtPort = estArrivalDate.toISOString();

    let currentTeu = 0;
    let currentGrossKg = 0;
    let wagonCounter = 1;

    const allocatedContainers: AllocatedContainerPlan[] = [];
    const rejectedContainers: Array<{
      containerNumber: string;
      rejectionReason: string;
    }> = [];
    const outboxDirectives: string[] = [];

    let hasTightWindow = false;

    for (const c of candidates) {
      // 1. Destination Match
      if (c.destinationPort !== service.seaportDestination) {
        rejectedContainers.push({
          containerNumber: c.containerNumber,
          rejectionReason: `Destination port mismatch: container destination is ${c.destinationPort}, shuttle destination is ${service.seaportDestination}`,
        });
        continue;
      }

      // 2. Customs Clearance Check (ADT/DDA Gate)
      if (c.customsStatus === "CUSTOMS_HOLD") {
        rejectedContainers.push({
          containerNumber: c.containerNumber,
          rejectionReason: `Customs hold: Container is under bonded ADT inspection and not released.`,
        });
        continue;
      }

      // 3. Cut-off Window Calculation
      const cutOffDate = new Date(c.vesselClosingTime);
      const diffHours = (cutOffDate.getTime() - arrivalTimeMs) / (3600 * 1000);

      if (diffHours < 2.0) {
        rejectedContainers.push({
          containerNumber: c.containerNumber,
          rejectionReason: `Cut-off breach: Vessel cut-off is ${c.vesselClosingTime}. Buffer after rail arrival is only ${diffHours.toFixed(1)}h (minimum 2.0h required).`,
        });
        continue;
      }

      let windowStatus: AllocatedContainerPlan["windowStatus"] =
        "SCHEDULED_SAFE";
      if (diffHours < 4.0) {
        windowStatus = "TIGHT_WINDOW_EXPEDITE";
        hasTightWindow = true;
        outboxDirectives.push(
          `PRIORITY EXPEDITE: Container ${c.containerNumber} has tight window (${diffHours.toFixed(1)}h buffer to cut-off). Request priority gate-in at ${service.seaportDestination}.`,
        );
      }

      // 4. Capacity & Gross Weight Limits
      if (currentTeu + c.sizeTeu > service.maxTeuCapacity) {
        rejectedContainers.push({
          containerNumber: c.containerNumber,
          rejectionReason: `Shuttle TEU capacity exceeded (${currentTeu + c.sizeTeu} > ${service.maxTeuCapacity} TEU).`,
        });
        continue;
      }

      const projectedTonnes = (currentGrossKg + c.grossWeightKg) / 1000;
      if (projectedTonnes > service.maxGrossWeightTonnes) {
        rejectedContainers.push({
          containerNumber: c.containerNumber,
          rejectionReason: `Shuttle weight capacity exceeded (${projectedTonnes.toFixed(1)} > ${service.maxGrossWeightTonnes} t).`,
        });
        continue;
      }

      // Allocate slot
      currentTeu += c.sizeTeu;
      currentGrossKg += c.grossWeightKg;

      allocatedContainers.push({
        containerNumber: c.containerNumber,
        sizeTeu: c.sizeTeu,
        grossWeightKg: c.grossWeightKg,
        vesselClosingTime: c.vesselClosingTime,
        hoursToCutOff: Math.round(diffHours * 10) / 10,
        windowStatus,
        assignedWagonIndex: wagonCounter,
        customsCleared:
          c.customsStatus === "ADT_CLEARED" ||
          c.customsStatus === "T1_TRANSIT_ACTIVE",
      });

      // Increment wagon position every 2 TEU (approx 1 standard wagon platform)
      if (currentTeu % 2 === 0) {
        wagonCounter++;
      }
    }

    const teuUtilizationPercent =
      Math.round((currentTeu / service.maxTeuCapacity) * 1000) / 10;
    const totalGrossMassTonnes = Math.round((currentGrossKg / 1000) * 10) / 10;

    let overallStatus: TrainSlotAllocationResult["overallStatus"] =
      "OPTIMAL_SCHEDULED";
    if (hasTightWindow) {
      overallStatus = "EXPEDITE_REQUIRED";
    }

    outboxDirectives.push(
      `Shuttle manifest compiled: ${currentTeu}/${service.maxTeuCapacity} TEU (${teuUtilizationPercent}%), ${totalGrossMassTonnes} tonnes. Dispatched to Port Community System (PCS).`,
    );

    return {
      serviceId: service.serviceId,
      dryPortOrigin: service.dryPortOrigin,
      seaportDestination: service.seaportDestination,
      scheduledDeparture: service.scheduledDepartureTime,
      estimatedArrivalAtPort,
      totalTeuAllocated: currentTeu,
      totalTeuCapacity: service.maxTeuCapacity,
      teuUtilizationPercent,
      totalGrossMassTonnes,
      maxGrossMassTonnes: service.maxGrossWeightTonnes,
      overallStatus,
      allocatedContainers,
      rejectedContainers,
      outboxDirectives,
    };
  }
}
