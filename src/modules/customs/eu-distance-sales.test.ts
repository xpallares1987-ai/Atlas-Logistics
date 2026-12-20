import { describe, it, expect } from "vitest";
import {
  calculateDistanceSaleCharges,
  validateProductIdentifiers,
  EU_CUSTOMS_MILESTONES,
  type DistanceSaleItem,
} from "./eu-distance-sales.js";

const item = (overrides: Partial<DistanceSaleItem> = {}): DistanceSaleItem => ({
  tariffClassification: "61091000",
  description: "Cotton T-shirt",
  originCountry: "CN",
  quantity: 5,
  productIdentifiers: {
    merchantPid: "SKU-001",
    manufacturerPidNonStandardised: "MFR-TS-42",
    manufacturerPidStandardised: "5901234123457",
  },
  ...overrides,
});

const base = {
  declarationDate: "2026-12-20",
  isDistanceSale: true,
  isIossOrPostal: true,
  consignmentIntrinsicValueEur: 100,
  items: [item()],
};

describe("EU distance-sales charges (customs reform)", () => {
  it("charges EUR 3 duty + EUR 2 handling fee per distinct item, not per unit", () => {
    const result = calculateDistanceSaleCharges({
      ...base,
      items: [
        item(),
        item(), // same classification/description/origin: same item
        item({ tariffClassification: "64039998", description: "Shoes" }),
      ],
    });
    expect(result.itemCount).toBe(2);
    expect(result.temporaryDutyEur).toBe(6);
    expect(result.unionHandlingFeeEur).toBe(4);
    expect(result.totalEur).toBe(10);
    expect(result.pidErrors).toEqual([]);
  });

  it("temporary EUR 3 duty stops above EUR 150; EUR 2 fee has no value threshold", () => {
    const result = calculateDistanceSaleCharges({
      ...base,
      consignmentIntrinsicValueEur: 150.01,
    });
    expect(result.temporaryDutyEur).toBe(0);
    expect(result.unionHandlingFeeEur).toBe(2);
  });

  it("applies the EUR 150 boundary inclusively to the temporary duty", () => {
    const result = calculateDistanceSaleCharges({
      ...base,
      consignmentIntrinsicValueEur: 150,
    });
    expect(result.temporaryDutyEur).toBe(3);
  });

  it("respects the application windows", () => {
    expect(
      calculateDistanceSaleCharges({ ...base, declarationDate: "2026-06-30" })
        .totalEur,
    ).toBe(0);
    // Duty in force, handling fee not yet (starts 2026-11-01).
    const october = calculateDistanceSaleCharges({
      ...base,
      declarationDate: "2026-10-31",
    });
    expect(october.temporaryDutyEur).toBe(3);
    expect(october.unionHandlingFeeEur).toBe(0);
    // Temporary duty ends when the Data Hub opens for e-commerce.
    const hub = calculateDistanceSaleCharges({
      ...base,
      declarationDate: "2028-07-01",
    });
    expect(hub.temporaryDutyEur).toBe(0);
    expect(hub.unionHandlingFeeEur).toBe(2);
  });

  it("requires the IOSS/postal channel for the duty and distance sale for both", () => {
    expect(
      calculateDistanceSaleCharges({ ...base, isIossOrPostal: false })
        .temporaryDutyEur,
    ).toBe(0);
    expect(
      calculateDistanceSaleCharges({ ...base, isDistanceSale: false })
        .totalEur,
    ).toBe(0);
  });

  it("validates PIDs: M-PID and NS-PID mandatory, S-PID or Y081", () => {
    expect(
      validateProductIdentifiers({
        merchantPid: "",
        manufacturerPidNonStandardised: "MFR-1",
        standardisedPidExemption: "Y081",
      }),
    ).toEqual(["M-PID (C127) is mandatory"]);
    expect(
      validateProductIdentifiers({
        merchantPid: "SKU-1",
        manufacturerPidNonStandardised: "MFR-1",
      }),
    ).toEqual(["S-PID (C129) required, or declare exemption Y081"]);
    expect(
      validateProductIdentifiers({
        merchantPid: "SKU-1",
        manufacturerPidNonStandardised: "MFR-1",
        manufacturerPidStandardised: "5901234123457",
        standardisedPidExemption: "Y081",
      }),
    ).toEqual(["S-PID (C129) and exemption Y081 are mutually exclusive"]);
  });

  it("keeps in-force obligations separate from future Data Hub milestones", () => {
    const future = EU_CUSTOMS_MILESTONES.filter((m) => m.status === "future");
    expect(future.map((m) => m.date)).toEqual(["2028-07-01", "2034-03-01"]);
  });
});
