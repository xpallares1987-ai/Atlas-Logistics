import { describe, it, expect } from "vitest";
import {
  buildCc015cXml,
  buildCc007aXml,
  parseNctsResponseXml,
  canonicalizeNctsXml,
  computeSha256,
} from "../../src/scm/engines/ncts-p5.engine.js";

describe("NCTS Phase 5 Pure Domain Engine", () => {
  const sampleDepartureInput = {
    lrn: "LRN-2026-BCN-T1-9901",
    declarationType: "T1" as const,
    customsOfficeOfDeparture: "ES000801",
    customsOfficeOfDestination: "FR000240",
    holderOfTransitEori: "ESA12345678",
    holderOfTransitName: "Atlas Forwarding Iberia SL",
    consigneeEori: "FR98765432100",
    consigneeName: "Parisian Freight Hub SAS",
    carrierEori: "ESB88492019",
    carrierName: "Iberian Logistics Fleet",
    guaranteeReferenceNumber: "GRN-26ES000800-001",
    guaranteeAmountEur: 14500.5,
    totalGrossMassKg: 18240.0,
    totalNetMassKg: 17100.0,
    numberOfPackages: 24,
    containerNumber: "MSKU9284712",
    sealNumber: "SEAL-ES-88192",
    securityLevel: "SAFETY_SECURITY_ENS" as const,
  };

  it("synthesizes a valid CC015C Transit Declaration XML envelope with canonical hash", () => {
    const generated = buildCc015cXml(sampleDepartureInput);

    expect(generated.messageType).toBe("CC015C");
    expect(generated.lrn).toBe("LRN-2026-BCN-T1-9901");
    expect(generated.payloadSha256).toMatch(/^[a-f0-9]{64}$/);

    expect(generated.canonicalXml).toContain("<ncts:CC015C");
    expect(generated.canonicalXml).toContain(
      "<ncts:DeclarationType>T1</ncts:DeclarationType>",
    );
    expect(generated.canonicalXml).toContain(
      "<ncts:ReferenceNumber>ES000801</ncts:ReferenceNumber>",
    );
    expect(generated.canonicalXml).toContain(
      "<ncts:GRN>GRN-26ES000800-001</ncts:GRN>",
    );
    expect(generated.canonicalXml).toContain(
      "<ncts:ContainerIdentificationNumber>MSKU9284712</ncts:ContainerIdentificationNumber>",
    );
    expect(generated.canonicalXml).toContain(
      "<ncts:Identifier>SEAL-ES-88192</ncts:Identifier>",
    );
  });

  it("synthesizes a valid CC007A Arrival Advice notification XML envelope", () => {
    const sampleArrivalInput = {
      mrn: "26ES000800T1948271",
      lrn: "LRN-2026-BCN-T1-9901",
      customsOfficeOfDestination: "FR000240",
      consigneeEori: "FR98765432100",
      arrivalTimestamp: "2026-11-29T18:00:00Z",
      sealsIntact: true,
    };

    const generated = buildCc007aXml(sampleArrivalInput);

    expect(generated.messageType).toBe("CC007A");
    expect(generated.mrn).toBe("26ES000800T1948271");
    expect(generated.payloadSha256).toMatch(/^[a-f0-9]{64}$/);

    expect(generated.canonicalXml).toContain("<ncts:CC007A");
    expect(generated.canonicalXml).toContain(
      "<ncts:MRN>26ES000800T1948271</ncts:MRN>",
    );
    expect(generated.canonicalXml).toContain(
      "<ncts:ReferenceNumber>FR000240</ncts:ReferenceNumber>",
    );
    expect(generated.canonicalXml).toContain(
      "<ncts:SealsIntactFlag>1</ncts:SealsIntactFlag>",
    );
  });

  it("correctly parses a CC029C Release for Transit response", () => {
    const rawCc029c = `<?xml version="1.0" encoding="UTF-8"?>
<ncts:CC029C xmlns:ncts="http://ncts.dgtaxud.ec/ncts5/v1">
  <ncts:TransitOperation>
    <ncts:MRN>26ES000800T1948271</ncts:MRN>
    <ncts:LRN>LRN-2026-BCN-T1-9901</ncts:LRN>
    <ncts:ReleaseDate>2026-11-29T12:30:00Z</ncts:ReleaseDate>
    <ncts:StatusCode>RELEASED</ncts:StatusCode>
  </ncts:TransitOperation>
</ncts:CC029C>`;

    const parsed = parseNctsResponseXml(rawCc029c);

    expect(parsed.messageType).toBe("CC029C");
    expect(parsed.mrn).toBe("26ES000800T1948271");
    expect(parsed.lrn).toBe("LRN-2026-BCN-T1-9901");
    expect(parsed.statusCode).toBe("RELEASED_FOR_TRANSIT");
    expect(parsed.releaseDate).toBe("2026-11-29T12:30:00Z");
  });

  it("correctly parses a CC025A Goods Release / Discharge notification", () => {
    const rawCc025a = `<?xml version="1.0" encoding="UTF-8"?>
<ncts:CC025A xmlns:ncts="http://ncts.dgtaxud.ec/ncts5/v1">
  <ncts:TransitOperation>
    <ncts:MRN>26ES000800T1948271</ncts:MRN>
    <ncts:DischargeDate>2026-11-29T18:45:00Z</ncts:DischargeDate>
    <ncts:StatusCode>RELEASED_DISCHARGED</ncts:StatusCode>
  </ncts:TransitOperation>
</ncts:CC025A>`;

    const parsed = parseNctsResponseXml(rawCc025a);

    expect(parsed.messageType).toBe("CC025A");
    expect(parsed.mrn).toBe("26ES000800T1948271");
    expect(parsed.statusCode).toBe("DISCHARGED_COMPLETED");
    expect(parsed.dischargeDate).toBe("2026-11-29T18:45:00Z");
  });

  it("correctly parses a CC056C Rejection response", () => {
    const rawCc056c = `<?xml version="1.0" encoding="UTF-8"?>
<ncts:CC056C xmlns:ncts="http://ncts.dgtaxud.ec/ncts5/v1">
  <ncts:TransitOperation>
    <ncts:LRN>LRN-2026-BCN-T1-9901</ncts:LRN>
    <ncts:ErrorCode>ERR_GUARANTEE_EXHAUSTED</ncts:ErrorCode>
    <ncts:ErrorMessage>Guarantee reference balance insufficient for requested transit coverage.</ncts:ErrorMessage>
  </ncts:TransitOperation>
</ncts:CC056C>`;

    const parsed = parseNctsResponseXml(rawCc056c);

    expect(parsed.messageType).toBe("CC056C");
    expect(parsed.statusCode).toBe("REJECTED");
    expect(parsed.errorCode).toBe("ERR_GUARANTEE_EXHAUSTED");
    expect(parsed.errorMessage).toContain(
      "Guarantee reference balance insufficient",
    );
  });
});
