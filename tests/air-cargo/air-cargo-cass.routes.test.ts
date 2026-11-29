import { describe, it, expect, beforeAll, afterAll } from "vitest";
import Fastify, { FastifyInstance } from "fastify";
import airCargoClearingRoutes from "../../src/routes/air-cargo/air-cargo-clearing.routes.js";
import { ensureScmFoundationTables } from "../../src/scm/kernel/outbox-bus.js";

describe("IATA Cargo-XML & CASS Billing Routes (ADR 0048)", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify();
    await app.register(airCargoClearingRoutes, { prefix: "/api/air" });
    await app.ready();
    await ensureScmFoundationTables();
  });

  afterAll(async () => {
    await app.close();
  });

  const testAwb = "074-88192031"; // Valid Modulo-7: 8819203 % 7 = 1

  it("POST /api/air/messaging/cargo-xml/xfwb - should generate and buffer XFWB v3.0 XML", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/air/messaging/cargo-xml/xfwb",
      payload: {
        awbNumber: testAwb,
        originAirport: "MAD",
        destinationAirport: "JFK",
        piecesCount: 20,
        grossWeightKg: 850.0,
        chargeableWeightKg: 900.0,
        natureOfGoods: "Aerospace Avionics Spare Parts",
        shipper: {
          name: "Airbus Defence & Space SAU",
          streetAddress: "Paseo John Lennon s/n",
          cityName: "Getafe",
          countryCode: "ES",
        },
        consignee: {
          name: "Delta TechOps Flight Operations",
          streetAddress: "Hartsfield-Jackson Airport",
          cityName: "Atlanta",
          countryCode: "US",
        },
        flights: [
          {
            carrierCode: "IB",
            flightNumber: "6251",
            departureDate: "2026-12-05",
            originAirport: "MAD",
            destinationAirport: "JFK",
          },
        ],
      },
    });

    expect(res.statusCode).toBe(201);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.messageId).toBeDefined();
    expect(body.awbNumber).toBe(testAwb);
    expect(body.xml).toContain(
      '<IataCargoXml MessageType="FWB" Version="3.0">',
    );
  });

  it("POST /api/air/messaging/cargo-xml/xfsu - should ingest inbound airline XFSU XML", async () => {
    const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
<IataCargoXml MessageType="FSU" Version="3.0">
  <Header>
    <MessageReference>${testAwb}-FSU-RCF-179598</MessageReference>
    <Timestamp>2026-12-05T18:00:00Z</Timestamp>
  </Header>
  <StatusEvent>
    <AwbNumber>${testAwb}</AwbNumber>
    <OriginAirport>MAD</OriginAirport>
    <DestinationAirport>JFK</DestinationAirport>
    <MilestoneCode>RCF</MilestoneCode>
    <EventTimestamp>2026-12-05T18:00:00Z</EventTimestamp>
    <PiecesCount>20</PiecesCount>
    <GrossWeightKg>850.00</GrossWeightKg>
  </StatusEvent>
</IataCargoXml>`;

    const res = await app.inject({
      method: "POST",
      url: "/api/air/messaging/cargo-xml/xfsu",
      payload: {
        xmlPayload: sampleXml,
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.parsed.messageType).toBe("FSU");
    expect(body.parsed.milestoneCode).toBe("RCF");
  });

  it("POST /api/air/clearing/cass/reconcile - should reconcile CASS statement lines and persist batch", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/air/clearing/cass/reconcile",
      payload: {
        airlineCode: "074",
        airlineName: "Iberia Lineas Aereas de Espana",
        billingPeriod: "2026-11-B2",
        cassLines: [
          {
            awbNumber: testAwb,
            billedChargeableWeightKg: 900.0,
            billedRatePerKg: 3.2,
            billedFreightEur: 2880.0,
            billedFuelSurchargeEur: 180.0,
            billedSecuritySurchargeEur: 45.0,
            billedTotalEur: 3105.0,
          },
        ],
        accruals: [
          {
            awbNumber: testAwb,
            chargeableWeightKg: 900.0,
            ratePerKg: 3.2,
            baseFreightEur: 2880.0,
            fuelSurchargeEur: 180.0,
            securitySurchargeEur: 45.0,
            totalNetEur: 3105.0,
          },
        ],
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.batchId).toBeDefined();
    expect(body.report.matchedLines).toBe(1);
    expect(body.report.discrepancyLines).toBe(0);
  });

  it("GET /api/air/clearing/cass/statements - should list historical CASS batches", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/air/clearing/cass/statements",
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.data.length).toBeGreaterThan(0);
    expect(body.data[0].airlineCode).toBe("074");
  });
});
