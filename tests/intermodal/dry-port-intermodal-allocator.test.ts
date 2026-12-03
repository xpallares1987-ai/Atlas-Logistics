/**
 * @file dry-port-intermodal-allocator.test.ts
 * @description Unit tests for DryPortIntermodalAllocatorEngine (ADR 0072).
 * Tests rail-sea shuttle synchronization, vessel cut-off window validation,
 * TEU and gross tonnage capacity constraint solving, and customs ADT gate verification.
 * @module @atlas/scm/engines/dry-port-intermodal-allocator.test
 * @see {@link docs/adr/0072-autonomous-dry-port-intermodal-slot-allocator.md}
 */

import { describe, it, expect } from "vitest";
import {
  DryPortIntermodalAllocatorEngine,
  type RailShuttleService,
  type ContainerBookingCandidate,
} from "../../src/scm/engines/dry-port-intermodal-allocator.engine.js";

describe("DryPortIntermodalAllocatorEngine", () => {
  const engine = new DryPortIntermodalAllocatorEngine();

  const shuttleService: RailShuttleService = {
    serviceId: "SHUTTLE-COSLADA-VALENCIA-01",
    dryPortOrigin: "COSLADA_MADRID",
    seaportDestination: "ESVLC",
    scheduledDepartureTime: "2026-12-01T08:00:00Z",
    railTransitHours: 6.0, // Arrives at 14:00:00Z
    maxTeuCapacity: 40,
    maxGrossWeightTonnes: 1200,
    railwayUndertaking: "Captrain España",
  };

  it("should successfully allocate containers with safe cut-off buffers", () => {
    const candidates: ContainerBookingCandidate[] = [
      {
        containerNumber: "MSKU1122334",
        sizeTeu: 2,
        grossWeightKg: 28000,
        vesselName: "MSC GÜLSÜN",
        vesselClosingTime: "2026-12-01T20:00:00Z", // 6 hours buffer (14:00 to 20:00)
        destinationPort: "ESVLC",
        customsStatus: "ADT_CLEARED",
        bookingRef: "BK-VAL-001",
      },
      {
        containerNumber: "CMAU9988771",
        sizeTeu: 1,
        grossWeightKg: 14000,
        vesselName: "CMA CGM ANTOINE",
        vesselClosingTime: "2026-12-01T22:00:00Z", // 8 hours buffer
        destinationPort: "ESVLC",
        customsStatus: "T1_TRANSIT_ACTIVE",
        bookingRef: "BK-VAL-002",
      },
    ];

    const result = engine.allocateShuttleSlots(shuttleService, candidates);

    expect(result.totalTeuAllocated).toBe(3);
    expect(result.totalGrossMassTonnes).toBe(42.0);
    expect(result.overallStatus).toBe("OPTIMAL_SCHEDULED");
    expect(result.allocatedContainers.length).toBe(2);
    expect(result.rejectedContainers.length).toBe(0);
    expect(
      result.allocatedContainers.every(
        (c) => c.windowStatus === "SCHEDULED_SAFE",
      ),
    ).toBe(true);
  });

  it("should reject container when buffer to cut-off is less than 2 hours", () => {
    const candidates: ContainerBookingCandidate[] = [
      {
        containerNumber: "HLCU5544332",
        sizeTeu: 2,
        grossWeightKg: 25000,
        vesselName: "HAPAG AL JASRAH",
        vesselClosingTime: "2026-12-01T15:00:00Z", // Only 1 hour buffer after 14:00 arrival
        destinationPort: "ESVLC",
        customsStatus: "ADT_CLEARED",
        bookingRef: "BK-VAL-003",
      },
    ];

    const result = engine.allocateShuttleSlots(shuttleService, candidates);

    expect(result.totalTeuAllocated).toBe(0);
    expect(result.rejectedContainers.length).toBe(1);
    expect(result.rejectedContainers[0].rejectionReason).toContain(
      "Cut-off breach",
    );
  });

  it("should reject container held by customs under ADT inspection", () => {
    const candidates: ContainerBookingCandidate[] = [
      {
        containerNumber: "ONEU1234567",
        sizeTeu: 2,
        grossWeightKg: 24000,
        vesselName: "ONE APUS",
        vesselClosingTime: "2026-12-01T22:00:00Z",
        destinationPort: "ESVLC",
        customsStatus: "CUSTOMS_HOLD", // Not released!
        bookingRef: "BK-VAL-004",
      },
    ];

    const result = engine.allocateShuttleSlots(shuttleService, candidates);

    expect(result.totalTeuAllocated).toBe(0);
    expect(result.rejectedContainers.length).toBe(1);
    expect(result.rejectedContainers[0].rejectionReason).toContain(
      "Customs hold",
    );
  });
});
