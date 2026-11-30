/**
 * @file rail-gauge-axle-load.test.ts
 * @description Unit tests for Autonomous Cross-Border Rail Wheelset Gauge-Changing & Axle Load Dispatch Engine.
 * Verifies EN 15528 line category axle load calculation, payload asymmetry detection,
 * automated variable gauge (OGI) routing, and gantry crane transshipment fallbacks.
 * @module @atlas/tests/rail
 * @see {@link docs/adr/0064-autonomous-cross-border-rail-wheelset-gauge-changing-and-axle-load-engine.md}
 */

import { describe, it, expect } from "vitest";
import {
  auditWagonAxleLoad,
  dispatchCrossBorderTrain,
  TrainDispatchManifest,
  WagonItem,
  EN_15528_LINE_CATEGORIES,
} from "../../src/scm/engines/rail-gauge-axle-load.engine.js";

describe("Rail Gauge & Axle Load Dispatch Engine", () => {
  it("calculates wagon axle load and validates compliance with Category D4 (22.5t/axle)", () => {
    // 4-axle container flat wagon: Tare 22.0t, Container 1: 30.0t, Container 2: 30.0t
    // Total gross = 82.0t / 4 axles = 20.5t/axle <= 22.5t
    const wagon: WagonItem = {
      wagonId: "WAG-01-ES",
      wagonType: "CONTAINER_FLAT_4AXLE",
      tareWeightTons: 22.0,
      lengthOverBuffersMeters: 19.9,
      axleCount: 4,
      isVariableGaugeCapable: true,
      container1GrossWeightTons: 30.0,
      container2GrossWeightTons: 30.0,
    };

    const audit = auditWagonAxleLoad(wagon, EN_15528_LINE_CATEGORIES["D4"]);
    expect(audit.isCompliant).toBe(true);
    expect(audit.calculatedAxleLoadTons).toBe(20.5);
    expect(audit.excessAxleLoadTons).toBe(0);
    expect(audit.asymmetryDetected).toBe(false);
  });

  it("detects axle overload when gross weight exceeds line category limit", () => {
    // Overloaded 2-axle wagon on Category C2 (20.0t/axle): Tare 15.0t + Container 32.0t = 47.0t / 2 = 23.5t/axle > 20.0t
    const overloadedWagon: WagonItem = {
      wagonId: "WAG-02-OVERLOAD",
      wagonType: "CONTAINER_FLAT_2AXLE",
      tareWeightTons: 15.0,
      lengthOverBuffersMeters: 14.5,
      axleCount: 2,
      isVariableGaugeCapable: false,
      container1GrossWeightTons: 32.0,
    };

    const audit = auditWagonAxleLoad(
      overloadedWagon,
      EN_15528_LINE_CATEGORIES["C2"],
    );
    expect(audit.isCompliant).toBe(false);
    expect(audit.calculatedAxleLoadTons).toBe(23.5);
    expect(audit.excessAxleLoadTons).toBe(3.5);
  });

  it("detects container load asymmetry on multi-axle wagons", () => {
    // Container 1 = 34.0t, Container 2 = 12.0t (Difference 22.0t > 15.0t threshold)
    const asymmetricWagon: WagonItem = {
      wagonId: "WAG-03-ASYM",
      wagonType: "CONTAINER_FLAT_4AXLE",
      tareWeightTons: 20.0,
      lengthOverBuffersMeters: 19.9,
      axleCount: 4,
      isVariableGaugeCapable: true,
      container1GrossWeightTons: 34.0,
      container2GrossWeightTons: 12.0,
    };

    const audit = auditWagonAxleLoad(
      asymmetricWagon,
      EN_15528_LINE_CATEGORIES["D4"],
    );
    expect(audit.asymmetryDetected).toBe(true);
  });

  it("dispatches automated variable gauge transition (OGI) when all wagons are equipped", () => {
    const manifest: TrainDispatchManifest = {
      trainNumber: "TR-58201",
      corridorName: "RFC 4 Atlantic Corridor (Valencia - Paris)",
      governingLineCategory: "D4",
      departureStation: "Valencia-Fuente San Luis",
      originGauge: "IBERIAN_1668MM",
      destinationStation: "Paris-Valenton",
      destinationGauge: "STANDARD_UIC_1435MM",
      borderFacility: "IRUN_HENDAYE",
      wagons: [
        {
          wagonId: "WAG-OGI-01",
          wagonType: "CONTAINER_FLAT_4AXLE",
          tareWeightTons: 22.0,
          lengthOverBuffersMeters: 19.9,
          axleCount: 4,
          isVariableGaugeCapable: true,
          container1GrossWeightTons: 28.0,
          container2GrossWeightTons: 26.0,
        },
        {
          wagonId: "WAG-OGI-02",
          wagonType: "CONTAINER_FLAT_4AXLE",
          tareWeightTons: 22.0,
          lengthOverBuffersMeters: 19.9,
          axleCount: 4,
          isVariableGaugeCapable: true,
          container1GrossWeightTons: 25.0,
          container2GrossWeightTons: 25.0,
        },
      ],
    };

    const result = dispatchCrossBorderTrain(manifest);
    expect(result.isFormationCompliant).toBe(true);
    expect(result.gaugeTransitionRequired).toBe(true);
    expect(result.resolvedTransitionMode).toBe("AUTOMATED_VARIABLE_GAUGE");
    expect(result.estimatedTransitionHours).toBe(0.25); // 15 mins
    expect(result.dispatchInstructions[0]).toContain(
      "Automated OGI/Talgo variable gauge passage authorized",
    );
  });

  it("falls back to gantry crane transshipment when wagons lack variable gauge wheelsets", () => {
    const manifestWithStandardWagons: TrainDispatchManifest = {
      trainNumber: "TR-64102",
      corridorName: "RFC 6 Mediterranean Corridor (Barcelona - Lyon)",
      governingLineCategory: "D4",
      departureStation: "Barcelona-Can Tunis",
      originGauge: "IBERIAN_1668MM",
      destinationStation: "Lyon-Vénissieux",
      destinationGauge: "STANDARD_UIC_1435MM",
      borderFacility: "PORTBOU_CERBERE",
      wagons: [
        {
          wagonId: "WAG-FIXED-01",
          wagonType: "CONTAINER_FLAT_4AXLE",
          tareWeightTons: 21.0,
          lengthOverBuffersMeters: 19.9,
          axleCount: 4,
          isVariableGaugeCapable: false, // Standard fixed broad-gauge bogie
          container1GrossWeightTons: 28.0,
          container2GrossWeightTons: 28.0,
        },
      ],
    };

    const result = dispatchCrossBorderTrain(manifestWithStandardWagons);
    expect(result.isFormationCompliant).toBe(true);
    expect(result.gaugeTransitionRequired).toBe(true);
    expect(result.resolvedTransitionMode).toBe("CRANE_TRANSSHIPMENT");
    expect(result.estimatedTransitionHours).toBeGreaterThan(1.0);
    expect(result.dispatchInstructions[0]).toContain(
      "Intermodal gantry crane transshipment dispatched",
    );
  });

  it("rejects train formation if an axle load exceeds line category constraints", () => {
    const overloadedManifest: TrainDispatchManifest = {
      trainNumber: "TR-99999",
      corridorName: "Secondary feeder branch",
      governingLineCategory: "A", // Max 16.0t/axle
      departureStation: "Zaragoza-Plaza",
      originGauge: "IBERIAN_1668MM",
      destinationStation: "Cerbère",
      destinationGauge: "STANDARD_UIC_1435MM",
      borderFacility: "PORTBOU_CERBERE",
      wagons: [
        {
          wagonId: "WAG-TOO-HEAVY",
          wagonType: "CONTAINER_FLAT_2AXLE",
          tareWeightTons: 15.0,
          lengthOverBuffersMeters: 14.0,
          axleCount: 2,
          isVariableGaugeCapable: true,
          container1GrossWeightTons: 30.0, // Total 45.0t / 2 = 22.5t > 16.0t
        },
      ],
    };

    const result = dispatchCrossBorderTrain(overloadedManifest);
    expect(result.isFormationCompliant).toBe(false);
    expect(result.resolvedTransitionMode).toBe("FORMATION_REJECTED");
    expect(result.overloadedWagonsCount).toBe(1);
    expect(result.dispatchInstructions[0]).toContain(
      "Train formation REJECTED",
    );
  });
});
