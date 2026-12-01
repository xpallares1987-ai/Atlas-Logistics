/**
 * @file marine-pollutant-spill-response.test.ts
 * @description Unit tests for Dangerous Goods Marine Pollutant (MARPOL Annex III / IMDG) Spill Response Engine.
 * Verifies EmS Fire/Spill schedule resolution, PSSA geofence intersection, dynamic exclusion radius,
 * and standardized IMO POLREP packet compilation.
 * @module @atlas/tests/dangerous-goods
 * @see {@link docs/adr/0066-autonomous-dangerous-goods-marine-pollutant-spill-engine.md}
 */

import { describe, it, expect } from "vitest";
import {
  evaluatePssaGeofence,
  calculateDynamicExclusionRadius,
  triageSpillIncident,
  generateImoPolrepPacket,
  SpillIncidentReport,
} from "../../src/scm/engines/marine-pollutant-spill-response.engine.js";

describe("Marine Pollutant Spill Response Engine", () => {
  it("detects geographical intersection with MARPOL Particularly Sensitive Sea Areas (PSSAs)", () => {
    // Coordinate in the Wadden Sea (54.0°N, 7.5°E)
    const inWadden = evaluatePssaGeofence(54.0, 7.5);
    expect(inWadden.isInside).toBe(true);
    expect(inWadden.zone?.name).toContain("Wadden Sea");
    expect(inWadden.zone?.contactMrcc).toContain("MRCC Bremen");

    // Coordinate in open mid-Atlantic (35.0°N, -30.0°W)
    const openSea = evaluatePssaGeofence(35.0, -30.0);
    expect(openSea.isInside).toBe(false);
    expect(openSea.zone).toBeUndefined();
  });

  it("calculates dynamic exclusion radius based on quantity, wind, and overboard conditions", () => {
    // Base 500m, 50kg, 10 kts wind, on deck
    const calmRadius = calculateDynamicExclusionRadius(500, 50, 10, false);
    expect(calmRadius).toBe(500);

    // Overboard incident with high wind (35 kts) and 15,000 liters
    const severeRadius = calculateDynamicExclusionRadius(500, 15000, 35, true);
    expect(severeRadius).toBeGreaterThan(1000);
  });

  it("triages severe marine pollutant leak (UN3082) in a PSSA zone as CATASTROPHIC", () => {
    const report: SpillIncidentReport = {
      incidentId: "INC-2026-9901",
      vesselImo: "IMO9482914",
      vesselName: "Atlas Mediterranean",
      incidentTimestampIso: "2026-06-01T12:00:00Z",
      vesselLatitude: 28.1, // Canary Islands PSSA
      vesselLongitude: -15.4,
      windSpeedKnots: 22,
      seaStateDouglasScale: 4,
      containerId: "MSKU8472910",
      unNumber: "UN3082",
      packageType: "IBC (Intermediate Bulk Container)",
      estimatedQuantitySpilledKgOrLiters: 1200,
      leakState: "UNCONTAINED_OVERBOARD",
      fireActive: false,
    };

    const triage = triageSpillIncident(report);
    expect(triage.unNumber).toBe("UN3082");
    expect(triage.marinePollutantStatus).toBe("SEVERE_MARINE_POLLUTANT");
    expect(triage.emsFireCode).toBe("F-A");
    expect(triage.emsSpillCode).toBe("S-F");
    expect(triage.isInsidePssaZone).toBe(true);
    expect(triage.affectedPssaZoneName).toContain("Canary Islands");
    expect(triage.spillSeverityLevel).toBe("CATASTROPHIC");
    expect(triage.isPolrepDispatchRequired).toBe(true);
    expect(triage.immediateActionChecklist.length).toBeGreaterThan(3);
  });

  it("compiles a cryptographically sealed IMO POLREP broadcast packet", () => {
    const report: SpillIncidentReport = {
      incidentId: "INC-2026-9902",
      vesselImo: "IMO9482914",
      vesselName: "Atlas Mediterranean",
      incidentTimestampIso: "2026-06-01T12:00:00Z",
      vesselLatitude: 54.0, // Wadden Sea
      vesselLongitude: 7.5,
      windSpeedKnots: 15,
      seaStateDouglasScale: 3,
      containerId: "TGHU4928104",
      unNumber: "UN1203",
      packageType: "Steel Drums",
      estimatedQuantitySpilledKgOrLiters: 400,
      leakState: "CONTAINED_ON_DECK",
      fireActive: false,
    };

    const triage = triageSpillIncident(report);
    const polrep = generateImoPolrepPacket(report, triage);

    expect(polrep.polrepNumber).toContain("POLREP-IMO-IMO9482914");
    expect(polrep.transmissionTarget).toContain("MRCC Bremen");
    expect(polrep.cryptographicSealSha256).toContain("SHA256-EMERGENCY-");
    expect(polrep.substanceHeader).toContain("UN1203");
  });
});
