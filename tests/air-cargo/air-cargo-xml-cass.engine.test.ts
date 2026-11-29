import { describe, it, expect } from "vitest";
import {
  validateIataAwbNumber,
  calculateAirChargeableWeight,
  synthesizeFwbXml,
  synthesizeFhlXml,
  synthesizeFsuXml,
  parseIataCargoXml,
  reconcileCassStatementLines,
  type CassBillingLineItem,
  type ExpectedAwbAccrual,
} from "../../src/scm/engines/air-cargo-xml.engine.js";

describe("IATA Cargo-XML & CASS Billing Engine (ADR 0048)", () => {
  describe("Modulo-7 AWB Check Digit Verification", () => {
    it("should accept valid Modulo-7 Master AWB numbers", () => {
      // 1234567: 1234567 % 7 = 5 -> 020-12345675
      const res = validateIataAwbNumber("020-12345675");
      expect(res.isValid).toBe(true);
      expect(res.prefix).toBe("020");
      expect(res.serial).toBe("1234567");
      expect(res.checkDigit).toBe(5);
      expect(res.computedCheckDigit).toBe(5);
    });

    it("should reject invalid Modulo-7 check digits", () => {
      // 1234567 % 7 is 5, not 6
      const res = validateIataAwbNumber("020-12345676");
      expect(res.isValid).toBe(false);
      expect(res.error).toContain("Modulo-7 check-digit mismatch");
    });
  });

  describe("TACT Volumetric Chargeable Weight", () => {
    it("should evaluate gross mass vs cubic volume at 166.67 kg/m3", () => {
      // 2.0 CBM * 166.6667 = 333.33 kg. Gross = 250 kg -> Chargeable = 333.33 kg
      const res = calculateAirChargeableWeight(250, 2.0);
      expect(res.billedBasis).toBe("VOLUMETRIC_WEIGHT");
      expect(res.volumetricWeightKg).toBeCloseTo(333.33, 1);
      expect(res.chargeableWeightKg).toBeCloseTo(333.33, 1);
    });

    it("should use gross weight when actual weight exceeds volumetric density", () => {
      // 1.0 CBM * 166.6667 = 166.67 kg. Gross = 500 kg -> Chargeable = 500 kg
      const res = calculateAirChargeableWeight(500, 1.0);
      expect(res.billedBasis).toBe("GROSS_WEIGHT");
      expect(res.chargeableWeightKg).toBe(500);
    });
  });

  describe("IATA Cargo-XML Message Generation & Parsing", () => {
    it("should synthesize valid XFWB v3.0 XML and parse it back", () => {
      const xml = synthesizeFwbXml({
        awbNumber: "074-88192031", // 8819203 % 7 = 1
        originAirport: "MAD",
        destinationAirport: "JFK",
        piecesCount: 12,
        grossWeightKg: 450.5,
        chargeableWeightKg: 500.0,
        natureOfGoods: "Medical Supplies - Critical Vaccines",
        shipper: {
          name: "BioPharma Laboratories Catalonia S.A.",
          streetAddress: "Parc Cientific de Barcelona",
          cityName: "Barcelona",
          countryCode: "ES",
        },
        consignee: {
          name: "NorthEast Health Distribution LLC",
          streetAddress: "450 Lexington Ave",
          cityName: "New York",
          countryCode: "US",
        },
        flights: [
          {
            carrierCode: "IB",
            flightNumber: "6253",
            departureDate: "2026-12-01",
            originAirport: "MAD",
            destinationAirport: "JFK",
          },
        ],
        ratePerKg: 3.85,
      });

      expect(xml).toContain('<IataCargoXml MessageType="FWB" Version="3.0">');
      expect(xml).toContain("<AwbNumber>074-88192031</AwbNumber>");
      expect(xml).toContain("<OriginAirport>MAD</OriginAirport>");
      expect(xml).toContain("<DestinationAirport>JFK</DestinationAirport>");

      const parsed = parseIataCargoXml(xml);
      expect(parsed.messageType).toBe("FWB");
      expect(parsed.awbNumber).toBe("074-88192031");
      expect(parsed.originAirport).toBe("MAD");
      expect(parsed.destinationAirport).toBe("JFK");
      expect(parsed.piecesCount).toBe(12);
      expect(parsed.grossWeightKg).toBe(450.5);
    });

    it("should synthesize and parse XFSU Status Updates (DEP, ARR, DLV)", () => {
      const fsuXml = synthesizeFsuXml({
        awbNumber: "074-88192031", // 8819203 % 7 = 1
        originAirport: "MAD",
        destinationAirport: "JFK",
        milestoneCode: "DEP",
        eventTimestamp: "2026-12-01T14:30:00Z",
        piecesCount: 12,
        grossWeightKg: 450.5,
        flight: {
          carrierCode: "IB",
          flightNumber: "6253",
          departureDate: "2026-12-01",
          originAirport: "MAD",
          destinationAirport: "JFK",
        },
      });

      expect(fsuXml).toContain(
        '<IataCargoXml MessageType="FSU" Version="3.0">',
      );
      expect(fsuXml).toContain("<MilestoneCode>DEP</MilestoneCode>");

      const parsed = parseIataCargoXml(fsuXml);
      expect(parsed.messageType).toBe("FSU");
      expect(parsed.milestoneCode).toBe("DEP");
    });
  });

  describe("CASS Statement 3-Way Variance Reconciler", () => {
    const expectedAccruals: ExpectedAwbAccrual[] = [
      {
        awbNumber: "074-88192035",
        chargeableWeightKg: 500.0,
        ratePerKg: 3.85,
        baseFreightEur: 1925.0,
        fuelSurchargeEur: 150.0,
        securitySurchargeEur: 50.0,
        totalNetEur: 2125.0,
      },
      {
        awbNumber: "020-12345675",
        chargeableWeightKg: 200.0,
        ratePerKg: 4.2,
        baseFreightEur: 840.0,
        fuelSurchargeEur: 60.0,
        securitySurchargeEur: 20.0,
        totalNetEur: 920.0,
      },
    ];

    it("should match lines with zero or within-tolerance variances", () => {
      const cassLines: CassBillingLineItem[] = [
        {
          awbNumber: "074-88192035",
          billedChargeableWeightKg: 500.0,
          billedRatePerKg: 3.85,
          billedFreightEur: 1925.0,
          billedFuelSurchargeEur: 150.0,
          billedSecuritySurchargeEur: 50.0,
          billedTotalEur: 2125.0, // Exact match
        },
      ];

      const report = reconcileCassStatementLines(cassLines, expectedAccruals);
      expect(report.totalLines).toBe(1);
      expect(report.matchedLines).toBe(1);
      expect(report.discrepancyLines).toBe(0);
      expect(report.totalVarianceEur).toBe(0);
      expect(report.results[0].status).toBe("EXACT_MATCH");
    });

    it("should flag weight and rate discrepancies exceeding tolerance", () => {
      const cassLines: CassBillingLineItem[] = [
        {
          awbNumber: "020-12345675",
          billedChargeableWeightKg: 250.0, // Overbilled +50kg
          billedRatePerKg: 4.5, // Overbilled +0.30 EUR/kg
          billedFreightEur: 1125.0,
          billedFuelSurchargeEur: 75.0,
          billedSecuritySurchargeEur: 25.0,
          billedTotalEur: 1225.0, // +305 EUR variance
        },
      ];

      const report = reconcileCassStatementLines(cassLines, expectedAccruals);
      expect(report.totalLines).toBe(1);
      expect(report.matchedLines).toBe(0);
      expect(report.discrepancyLines).toBe(1);
      expect(report.totalVarianceEur).toBe(305.0);
      expect(report.results[0].status).toBe("DISCREPANCY_FLAGGED");
      expect(report.results[0].discrepancies.length).toBeGreaterThan(0);
    });
  });
});
