/**
 * @file carbon-insetting-glec.engine.test.ts
 * @description Unit tests for GLEC Framework v3.0 / ISO 14083 multimodal Scope 3 carbon engine and insetting ledger.
 * @module @atlas/tests/carbon
 * @see {@link docs/adr/0055-autonomous-multimodal-carbon-insetting-glec-engine.md}
 */

import { describe, it, expect } from "vitest";
import {
  calculateMultimodalJourneyEmissions,
  evaluateCarbonInsetting,
  issueInsettingRetirementCertificate,
  type TransportJourneyLeg,
} from "../../src/scm/engines/carbon-insetting-glec.engine.js";

describe("Multimodal Carbon Insetting & Scope 3 GLEC Framework Engine (ADR 0055 / T-83)", () => {
  const sampleLegs: TransportJourneyLeg[] = [
    {
      legId: "LEG-01-ROAD-PRECARRIAGE",
      originName: "Stuttgart Manufacturing Hub, Germany",
      destinationName: "Port of Hamburg Container Terminal, Germany",
      mode: "ROAD_HEAVY_DUTY",
      distanceKm: 650,
      cargoWeightTonnes: 22.0, // 650 * 22 = 14,300 t-km
      emptyRunningFactor: 1.0,
      capacityUtilizationFactor: 0.8,
    },
    {
      legId: "LEG-02-OCEAN-MAINHAUL",
      originName: "Port of Hamburg, Germany",
      destinationName: "Port of Singapore",
      mode: "OCEAN_CONTAINER",
      distanceKm: 15400,
      cargoWeightTonnes: 22.0, // 15,400 * 22 = 338,800 t-km
      emptyRunningFactor: 1.0,
      capacityUtilizationFactor: 0.85,
    },
    {
      legId: "LEG-03-ROAD-ONCARRIAGE",
      originName: "Port of Singapore Jurong Depot",
      destinationName: "Changi Logistics Hub, Singapore",
      mode: "ROAD_HEAVY_DUTY",
      distanceKm: 45,
      cargoWeightTonnes: 22.0, // 45 * 22 = 990 t-km
      emptyRunningFactor: 1.1,
      capacityUtilizationFactor: 0.75,
    },
  ];

  it("should calculate multimodal journey WTW, WTT, and TTW emissions adhering to GLEC v3.0", () => {
    const journey = calculateMultimodalJourneyEmissions(
      "JRN-EU-SG-2026-001",
      sampleLegs,
    );

    expect(journey.journeyReference).toBe("JRN-EU-SG-2026-001");
    expect(journey.totalDistanceKm).toBe(650 + 15400 + 45); // 16,095 km
    expect(journey.totalTonneKilometers).toBe(14300 + 338800 + 990); // 354,090 t-km
    expect(journey.legs.length).toBe(3);

    // Assert baseline emissions existence
    expect(journey.aggregateBaselineEmissionsKgCo2e.wtwKgCo2e).toBeGreaterThan(
      5000,
    );
    expect(journey.aggregateBaselineEmissionsKgCo2e.wttKgCo2e).toBeGreaterThan(
      0,
    );
    expect(journey.aggregateBaselineEmissionsKgCo2e.ttwKgCo2e).toBeGreaterThan(
      0,
    );
    expect(journey.aggregateBaselineEmissionsKgCo2e.wtwKgCo2e).toBeCloseTo(
      journey.aggregateBaselineEmissionsKgCo2e.wttKgCo2e +
        journey.aggregateBaselineEmissionsKgCo2e.ttwKgCo2e,
      0,
    );
    expect(journey.executiveSummary).toContain("JRN-EU-SG-2026-001");
  });

  it("should evaluate HVO100 biofuel insetting with significant net avoided GHG emissions", () => {
    const roadOnlyLeg: TransportJourneyLeg[] = [
      {
        legId: "LEG-ROAD-MADRID-BARCELONA",
        originName: "Madrid Dry Port Coslada",
        destinationName: "Port of Barcelona ZAL",
        mode: "ROAD_HEAVY_DUTY",
        distanceKm: 620,
        cargoWeightTonnes: 24.0, // 14,880 t-km
      },
    ];

    const journey = calculateMultimodalJourneyEmissions(
      "JRN-ES-CORRIDOR-2026",
      roadOnlyLeg,
    );
    const insettingResult = evaluateCarbonInsetting({
      journeyEvaluation: journey,
      alternativeFuel: "HVO100_BIODIESEL",
      insettingBlendPercentage: 100, // 100% HVO100 insetting
    });

    expect(insettingResult.journeyReference).toBe("JRN-ES-CORRIDOR-2026");
    expect(insettingResult.alternativeFuel).toBe("HVO100_BIODIESEL");
    expect(insettingResult.insettingBlendPercentage).toBe(100);
    expect(insettingResult.baselineWtwEmissionsKgCo2e).toBeGreaterThan(1000);

    // HVO100 achieves ~87-88% GHG reduction vs standard diesel B7
    expect(insettingResult.ghgReductionPercentage).toBeGreaterThan(85);
    expect(insettingResult.netAvoidedWtwKgCo2e).toBeGreaterThan(1200);
    expect(insettingResult.requiredBiofuelVolumeLiters).toBeGreaterThan(200);
    expect(insettingResult.estimatedInsettingPremiumCostUsd).toBeGreaterThan(0);
    expect(
      insettingResult.smartFreightCentreCompliance.chainOfCustodyModel,
    ).toBe("BOOK_AND_CLAIM");
  });

  it("should evaluate SAF (Sustainable Aviation Fuel) insetting for air cargo", () => {
    const airLeg: TransportJourneyLeg[] = [
      {
        legId: "LEG-AIR-FRA-JFK",
        originName: "Frankfurt Airport (FRA)",
        destinationName: "New York JFK Airport",
        mode: "AIR_CARGO",
        distanceKm: 6200,
        cargoWeightTonnes: 5.0, // 31,000 t-km
      },
    ];

    const journey = calculateMultimodalJourneyEmissions(
      "JRN-AIR-FRA-JFK-99",
      airLeg,
    );
    const insettingResult = evaluateCarbonInsetting({
      journeyEvaluation: journey,
      alternativeFuel: "SUSTAINABLE_AVIATION_FUEL_HEFA",
      insettingBlendPercentage: 50, // 50% SAF blend insetting
    });

    // 50% blend of ~84% reduction fuel gives ~42% overall journey reduction
    expect(insettingResult.insettingBlendPercentage).toBe(50);
    expect(insettingResult.ghgReductionPercentage).toBeGreaterThan(40);
    expect(insettingResult.netAvoidedWtwKgCo2e).toBeGreaterThan(8000);
    expect(insettingResult.requiredBiofuelVolumeLiters).toBeGreaterThan(1500);
  });

  it("should issue and cryptographically seal an SFC Book-and-Claim Scope 3 Retirement Certificate", () => {
    const roadLeg: TransportJourneyLeg[] = [
      {
        legId: "LEG-CORRIDOR-01",
        originName: "Rotterdam Maasvlakte",
        destinationName: "Duisburg Intermodal Terminal",
        mode: "ROAD_HEAVY_DUTY",
        distanceKm: 220,
        cargoWeightTonnes: 20.0,
      },
    ];

    const journey = calculateMultimodalJourneyEmissions(
      "JRN-RTM-DUI-01",
      roadLeg,
    );
    const insettingResult = evaluateCarbonInsetting({
      journeyEvaluation: journey,
      alternativeFuel: "HVO100_BIODIESEL",
      insettingBlendPercentage: 100,
    });

    const certificate = issueInsettingRetirementCertificate({
      beneficiaryCompany: "Bosch Global Logistics GmbH",
      shipmentOrHblReference: "HBL-2026-BOSCH-8812",
      insettingResult,
      proofOfSustainabilityNumber: "ISCC-EU-POS-99887711",
      feedstockType: "Waste Animal Fats / UCO (Annex IX Part A)",
      originCountry: "NL",
    });

    expect(certificate.certificateId).toMatch(/^SFC-CERT-\d{4}-\d{6}$/);
    expect(certificate.beneficiaryCompany).toBe("Bosch Global Logistics GmbH");
    expect(certificate.shipmentOrHblReference).toBe("HBL-2026-BOSCH-8812");
    expect(certificate.sha256AuditSeal).toMatch(/^INSET-[0-9A-F]{8}$/);
    expect(certificate.retiredAvoidedEmissionsKgCo2e).toBeGreaterThan(0);
    expect(certificate.sustainabilityCertification.certificationScheme).toBe(
      "ISCC_EU",
    );
    expect(certificate.xmlAttestationEnvelope).toContain(
      "<Scope3CarbonInsettingCertificate",
    );
    expect(certificate.xmlAttestationEnvelope).toContain("<AuditSeal>INSET-");
    expect(certificate.xmlAttestationEnvelope).toContain(
      "<ProofOfSustainabilityNumber>ISCC-EU-POS-99887711</ProofOfSustainabilityNumber>",
    );
  });
});
