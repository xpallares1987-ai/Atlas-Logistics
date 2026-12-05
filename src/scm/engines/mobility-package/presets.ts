/**
 * @file presets.ts
 * @description Preset scenarios for interactive console and smoke verification of
 * the EU Mobility Package I compliance engine.
 * @module @atlas/scm/engines/mobility-package/presets
 * @see {@link docs/adr/0078-autonomous-road-mobility-package-tachograph-cabotage-engine.md}
 */

import type { MobilityAuditInput } from "./types.js";

export interface MobilityPresetScenario {
  id: string;
  name: string;
  description: string;
  payload: MobilityAuditInput;
}

export const MOBILITY_PRESET_SCENARIOS: readonly MobilityPresetScenario[] = [
  {
    id: "compliant-madrid-lyon-cabotage",
    name: "Compliant Corridor (ES -> FR + 2 Legal Cabotage Drops)",
    description:
      "Driver performs valid 15m+30m split break, stays within 9h/56h/90h limits, returns home within 14d, holds IMI & G2V2.",
    payload: {
      driverId: "DRV-ES-1042",
      driverName: "Carlos Mendoza",
      vehicle: {
        vehiclePlate: "4821-MLG",
        establishmentMemberState: "ES",
        lastReturnToHomeBaseIso: "2026-05-18T08:00:00Z",
        evaluationTimestampIso: "2026-06-01T18:00:00Z",
        tachographGeneration: "G2V2",
        imiPostingDeclarationId: "IMI-ES-2026-88412",
      },
      weeklyContext: {
        priorWeekDrivingHours: 38,
        previousWeekReducedWeeklyRestTaken: false,
      },
      tachographBlocks: [
        {
          blockId: "B1",
          activity: "DRIVING",
          startTimeIso: "2026-06-01T06:00:00Z",
          endTimeIso: "2026-06-01T08:30:00Z",
          countryCode: "ES",
        },
        {
          blockId: "B2",
          activity: "BREAK",
          startTimeIso: "2026-06-01T08:30:00Z",
          endTimeIso: "2026-06-01T08:45:00Z",
          countryCode: "ES",
        },
        {
          blockId: "B3",
          activity: "DRIVING",
          startTimeIso: "2026-06-01T08:45:00Z",
          endTimeIso: "2026-06-01T10:30:00Z",
          countryCode: "FR",
          borderCrossingRecordedG2V2: true,
        },
        {
          blockId: "B4",
          activity: "BREAK",
          startTimeIso: "2026-06-01T10:30:00Z",
          endTimeIso: "2026-06-01T11:00:00Z",
          countryCode: "FR",
        },
        {
          blockId: "B5",
          activity: "DRIVING",
          startTimeIso: "2026-06-01T11:00:00Z",
          endTimeIso: "2026-06-01T15:00:00Z",
          countryCode: "FR",
        },
        {
          blockId: "B6",
          activity: "REST",
          startTimeIso: "2026-06-01T15:00:00Z",
          endTimeIso: "2026-06-02T02:00:00Z",
          countryCode: "FR",
        },
      ],
      incomingInternational: {
        incomingCmrRef: "ECMR-2026-5011",
        originMemberState: "ES",
        hostMemberState: "FR",
        unloadedAtIso: "2026-06-01T14:30:00Z",
        hasEcmrProof: true,
      },
      plannedCabotageOperations: [
        {
          operationId: "CAB-1",
          hostMemberState: "FR",
          loadingTimeIso: "2026-06-02T07:00:00Z",
          unloadingTimeIso: "2026-06-02T11:00:00Z",
          consignmentRef: "FR-LYO-MAR-01",
        },
        {
          operationId: "CAB-2",
          hostMemberState: "FR",
          loadingTimeIso: "2026-06-02T13:00:00Z",
          unloadingTimeIso: "2026-06-02T17:00:00Z",
          consignmentRef: "FR-MAR-TLS-02",
        },
      ],
    },
  },
  {
    id: "cabotage-cooling-off-msi-breach",
    name: "4-Day Cooling-Off Violation (MSI) + Missing IMI Posting",
    description:
      "Vehicle enters France cabotage only 48 hours after completing prior French cabotage cycle without completing the mandatory 96h cooling-off window.",
    payload: {
      driverId: "DRV-PL-9031",
      driverName: "Marek Kowalski",
      vehicle: {
        vehiclePlate: "PO-7721X",
        establishmentMemberState: "PL",
        lastReturnToHomeBaseIso: "2026-04-01T08:00:00Z",
        evaluationTimestampIso: "2026-06-01T12:00:00Z",
        tachographGeneration: "G2V2",
      },
      weeklyContext: {
        priorWeekDrivingHours: 42,
      },
      tachographBlocks: [
        {
          blockId: "B1",
          activity: "DRIVING",
          startTimeIso: "2026-06-01T06:00:00Z",
          endTimeIso: "2026-06-01T10:00:00Z",
          countryCode: "DE",
        },
        {
          blockId: "B2",
          activity: "BREAK",
          startTimeIso: "2026-06-01T10:00:00Z",
          endTimeIso: "2026-06-01T10:45:00Z",
          countryCode: "DE",
        },
        {
          blockId: "B3",
          activity: "DRIVING",
          startTimeIso: "2026-06-01T10:45:00Z",
          endTimeIso: "2026-06-01T14:45:00Z",
          countryCode: "FR",
          borderCrossingRecordedG2V2: false,
        },
      ],
      incomingInternational: {
        incomingCmrRef: "ECMR-DE-FR-992",
        originMemberState: "DE",
        hostMemberState: "FR",
        unloadedAtIso: "2026-06-01T14:30:00Z",
        hasEcmrProof: true,
      },
      priorCabotage: {
        lastHostMemberState: "FR",
        lastCabotageUnloadingIso: "2026-05-30T15:00:00Z",
      },
      plannedCabotageOperations: [
        {
          operationId: "CAB-BREACH-1",
          hostMemberState: "FR",
          loadingTimeIso: "2026-06-01T15:30:00Z",
          unloadingTimeIso: "2026-06-01T19:00:00Z",
          consignmentRef: "FR-PAR-LIL-99",
        },
      ],
    },
  },
  {
    id: "in-cab-rest-and-fortnight-breach",
    name: "In-Cab 45h Rest Ban + 90h Fortnightly Exceedance",
    description:
      "Driver performs 45h weekly rest inside vehicle cab (Art. 8(8)) and exceeds both continuous 4.5h driving and 90h fortnightly limit.",
    payload: {
      driverId: "DRV-RO-5519",
      driverName: "Andrei Popescu",
      vehicle: {
        vehiclePlate: "B-401-ATLAS",
        establishmentMemberState: "RO",
        lastReturnToHomeBaseIso: "2026-05-10T06:00:00Z",
        evaluationTimestampIso: "2026-06-01T20:00:00Z",
        tachographGeneration: "G1",
        imiPostingDeclarationId: "IMI-RO-2026-11402",
      },
      weeklyContext: {
        priorWeekDrivingHours: 56,
        previousWeekReducedWeeklyRestTaken: true,
        uncompensatedReductionHours: 21,
      },
      tachographBlocks: [
        {
          blockId: "W1",
          activity: "REST",
          startTimeIso: "2026-05-29T18:00:00Z",
          endTimeIso: "2026-05-31T16:00:00Z",
          countryCode: "DE",
          inVehicleCabRest: true,
        },
        {
          blockId: "D1",
          activity: "DRIVING",
          startTimeIso: "2026-06-01T04:00:00Z",
          endTimeIso: "2026-06-01T10:15:00Z",
          countryCode: "DE",
        },
        {
          blockId: "B1",
          activity: "BREAK",
          startTimeIso: "2026-06-01T10:15:00Z",
          endTimeIso: "2026-06-01T11:00:00Z",
          countryCode: "DE",
        },
        {
          blockId: "D2",
          activity: "DRIVING",
          startTimeIso: "2026-06-01T11:00:00Z",
          endTimeIso: "2026-06-01T17:30:00Z",
          countryCode: "DE",
        },
        {
          blockId: "W2",
          activity: "DRIVING",
          startTimeIso: "2026-06-02T05:00:00Z",
          endTimeIso: "2026-06-02T14:00:00Z",
          countryCode: "DE",
        },
        {
          blockId: "W3",
          activity: "DRIVING",
          startTimeIso: "2026-06-03T05:00:00Z",
          endTimeIso: "2026-06-03T14:00:00Z",
          countryCode: "DE",
        },
        {
          blockId: "W4",
          activity: "DRIVING",
          startTimeIso: "2026-06-04T05:00:00Z",
          endTimeIso: "2026-06-04T14:00:00Z",
          countryCode: "DE",
        },
      ],
      plannedCabotageOperations: [],
    },
  },
];
