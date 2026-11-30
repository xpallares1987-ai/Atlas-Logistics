/**
 * @file port-call-jit-optimization.test.ts
 * @description Unit tests for Autonomous Port Call Optimization & Just-In-Time (JIT) Vessel Arrival Engine.
 * Verifies Admiralty cubic fuel propulsion calculations, slow steaming speed resolution,
 * anchorage idling elimination, and DCSA Port Call 2.0 nautical milestone validation.
 * @module @atlas/tests/maritime
 * @see {@link docs/adr/0062-autonomous-port-call-optimization-and-jit-vessel-arrival-engine.md}
 */

import { describe, it, expect } from "vitest";
import {
  calculateDailyFuelConsumption,
  calculateVoyageFuelConsumption,
  validateDcsaMilestoneSequence,
  optimizeVoyageForJit,
  VesselVoyageProfile,
  TerminalBerthWindow,
  PortCallMilestoneEvent,
} from "../../src/scm/engines/port-call-jit-optimization.engine.js";

describe("Port Call JIT Optimization Engine", () => {
  const sampleVessel: VesselVoyageProfile = {
    vesselId: "ves_panamax_01",
    vesselName: "Atlas Mediterranean",
    vesselImo: "IMO9482914",
    distanceToPbpNm: 720, // 720 NM (e.g. Algeciras to Valencia/Barcelona)
    designSpeedKnots: 18.0, // 18 kts design speed
    minimumSafeSpeedKnots: 11.0, // 11 kts engine safe lower bound
    maximumSpeedKnots: 21.0,
    designFuelRateMtPerDay: 48.0, // 48 MT/day at 18 kts
    fuelPricePerMtUsd: 600.0,
    euEtsCarbonPriceEur: 80.0,
  };

  it("calculates daily fuel consumption according to the cubic propulsion power curve", () => {
    // At design speed (18 kts), consumption should equal design fuel rate (48 MT/day)
    const atDesign = calculateDailyFuelConsumption(18.0, 18.0, 48.0);
    expect(atDesign).toBe(48.0);

    // At 14 kts (slow steaming), consumption = 48 * (14/18)^3 ≈ 48 * 0.4705 = 22.584 MT/day
    const atSlow = calculateDailyFuelConsumption(14.0, 18.0, 48.0);
    expect(atSlow).toBeCloseTo(22.584, 1);

    // At 0 kts, consumption should be 0
    expect(calculateDailyFuelConsumption(0, 18.0, 48.0)).toBe(0);
  });

  it("calculates total voyage fuel consumption accurately", () => {
    // 720 NM at 18 kts takes 40 hours = 1.6667 days
    // Total fuel = 1.6667 * 48 = 80.0 MT
    const voyageFuelAtDesign = calculateVoyageFuelConsumption(
      720,
      18.0,
      18.0,
      48.0,
    );
    expect(voyageFuelAtDesign).toBeCloseTo(80.0, 1);

    // 720 NM at 14 kts takes 51.43 hours = 2.143 days
    // Daily rate ≈ 22.584 MT/day
    // Total fuel = 2.143 * 22.584 ≈ 48.39 MT
    const voyageFuelAtSlow = calculateVoyageFuelConsumption(
      720,
      14.0,
      18.0,
      48.0,
    );
    expect(voyageFuelAtSlow).toBeCloseTo(48.39, 1);
    expect(voyageFuelAtSlow).toBeLessThan(voyageFuelAtDesign);
  });

  it("optimizes voyage speed when vessel is ahead of terminal berth window (JIT Feasible)", () => {
    // Departure at T = 0
    const departureTimeIso = "2026-06-01T00:00:00.000Z";
    // At 18 kts, 720 NM takes 40h voyage + 2h PBP transit = 42h (arrival at 2026-06-02T18:00:00Z)
    // Terminal berth is ready at T + 56h (2026-06-03T08:00:00Z) -> 14h waiting at anchorage unoptimized
    const berthWindow: TerminalBerthWindow = {
      portUnlocode: "ESVLC",
      terminalCode: "NOATUM_VLC",
      berthCode: "BERTH_02",
      requestedBerthTimeIso: "2026-06-03T08:00:00.000Z",
      pbpToBerthTransitHours: 2.0,
    };

    const result = optimizeVoyageForJit(
      sampleVessel,
      berthWindow,
      departureTimeIso,
      18.0,
    );

    expect(result.status).toBe("JIT_FEASIBLE");
    expect(result.anchorageWaitHours).toBe(14.0);
    // Target PBP arrival = Berth RTA (56h) - 2h = 54h available
    // JIT Speed = 720 / 54 ≈ 13.33 knots
    expect(result.jitRecommendedSpeedKnots).toBeCloseTo(13.33, 1);
    expect(result.speedReductionKnots).toBeCloseTo(4.67, 1);
    expect(result.fuelSavedMt).toBeGreaterThan(30.0); // Significant bunker savings
    expect(result.monetaryFuelSavingsUsd).toBeGreaterThan(15000);
    expect(result.co2ReductionMetricTons).toBeGreaterThan(90);
    expect(result.euEtsSurrenderSavingsEur).toBeGreaterThan(7000);
  });

  it("clamps JIT speed to engine minimum safe speed if berth is delayed excessively", () => {
    const departureTimeIso = "2026-06-01T00:00:00.000Z";
    // Berth ready in 120 hours (5 days)
    // Required speed = 720 / (120 - 2) = 6.1 knots, which is below safe min speed of 11.0 knots
    const delayedBerthWindow: TerminalBerthWindow = {
      portUnlocode: "ESBCN",
      terminalCode: "BEST_BCN",
      berthCode: "BERTH_01",
      requestedBerthTimeIso: "2026-06-06T00:00:00.000Z",
      pbpToBerthTransitHours: 2.0,
    };

    const result = optimizeVoyageForJit(
      sampleVessel,
      delayedBerthWindow,
      departureTimeIso,
      18.0,
    );

    expect(result.status).toBe("BELOW_MINIMUM_SPEED");
    expect(result.jitRecommendedSpeedKnots).toBe(11.0); // Clamped to min safe speed
    expect(result.fuelSavedMt).toBeGreaterThan(0);
  });

  it("handles scenario where vessel is already late or berth window has elapsed", () => {
    const departureTimeIso = "2026-06-01T00:00:00.000Z";
    // Berth requested at T + 30h, but vessel at 18 kts needs 40h to PBP
    const tightBerthWindow: TerminalBerthWindow = {
      portUnlocode: "ESVLC",
      terminalCode: "MSCT",
      berthCode: "BERTH_03",
      requestedBerthTimeIso: "2026-06-02T06:00:00.000Z", // 30h from departure
      pbpToBerthTransitHours: 2.0,
    };

    const result = optimizeVoyageForJit(
      sampleVessel,
      tightBerthWindow,
      departureTimeIso,
      18.0,
    );

    expect(result.status).toBe("ALREADY_OPTIMIZED");
    expect(result.jitRecommendedSpeedKnots).toBe(18.0);
    expect(result.fuelSavedMt).toBe(0);
  });

  it("validates DCSA Port Call 2.0 nautical milestone sequence integrity", () => {
    const validEvents: PortCallMilestoneEvent[] = [
      {
        milestone: "PBP",
        timestampType: "ATA",
        eventTimeIso: "2026-06-02T10:00:00Z",
        stationOrPort: "ESVLC",
      },
      {
        milestone: "PBG",
        timestampType: "ATA",
        eventTimeIso: "2026-06-02T11:00:00Z",
        stationOrPort: "ESVLC",
      },
      {
        milestone: "BERTH",
        timestampType: "ATA",
        eventTimeIso: "2026-06-02T12:00:00Z",
        stationOrPort: "ESVLC",
      },
      {
        milestone: "START_OPS",
        timestampType: "ATA",
        eventTimeIso: "2026-06-02T13:00:00Z",
        stationOrPort: "ESVLC",
      },
      {
        milestone: "END_OPS",
        timestampType: "ATA",
        eventTimeIso: "2026-06-03T02:00:00Z",
        stationOrPort: "ESVLC",
      },
      {
        milestone: "UNBERTH",
        timestampType: "ATD",
        eventTimeIso: "2026-06-03T03:30:00Z",
        stationOrPort: "ESVLC",
      },
    ];

    const reportValid = validateDcsaMilestoneSequence(validEvents);
    expect(reportValid.isValid).toBe(true);
    expect(reportValid.chronologicalAnomalies).toHaveLength(0);
    expect(reportValid.missingMilestones).toHaveLength(0);

    // Out-of-order sequence (e.g. START_OPS recorded before BERTH)
    const corruptedEvents: PortCallMilestoneEvent[] = [
      {
        milestone: "START_OPS",
        timestampType: "ATA",
        eventTimeIso: "2026-06-02T10:00:00Z",
        stationOrPort: "ESVLC",
      },
      {
        milestone: "BERTH",
        timestampType: "ATA",
        eventTimeIso: "2026-06-02T11:00:00Z",
        stationOrPort: "ESVLC",
      },
    ];

    const reportInvalid = validateDcsaMilestoneSequence(corruptedEvents);
    expect(reportInvalid.isValid).toBe(false);
    expect(reportInvalid.chronologicalAnomalies.length).toBeGreaterThan(0);
    expect(reportInvalid.chronologicalAnomalies[0]).toContain("out of order");
  });
});
