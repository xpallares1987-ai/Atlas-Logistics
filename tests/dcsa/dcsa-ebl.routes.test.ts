import { describe, it, expect, beforeAll, afterAll } from "vitest";
import Fastify, { FastifyInstance } from "fastify";
import dcsaRoutes from "../../src/routes/dcsa.routes.js";
import { ensureScmFoundationTables } from "../../src/scm/kernel/outbox-bus.js";
import { MletrLedgerService } from "../../src/services/mletr/mletr-ledger.service.js";

describe("DCSA eBL Title Transfer & Decentralized Trust Engine (ADR 0047)", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify();
    await app.register(dcsaRoutes, { prefix: "/api/dcsa" });
    await app.ready();

    await ensureScmFoundationTables();
    await MletrLedgerService.ensureTables();
  });

  afterAll(async () => {
    await app.close();
  });

  let eblRecordId: string;
  const testDocRef = `DCSA-MED-${Date.now()}`;

  it("POST /api/dcsa/ebl/issue - should issue negotiable DCSA 3.0 eBL under MLETR", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/dcsa/ebl/issue",
      payload: {
        shipmentId: "sh_demo_01",
        documentReference: testDocRef,
        transportDocumentTypeCode: "BOL",
        isToOrder: true,
        carrierCode: "MSCU",
        carrierName: "Mediterranean Shipping Company S.A.",
        shipper: {
          name: "BioPharma Laboratories Catalonia S.A.",
          address: "Parc Cientific Barcelona, ES",
          countryCode: "ES",
        },
        consignee: {
          name: "NorthEast Health Distribution LLC",
          address: "450 Lexington Ave, New York, NY 10017",
          countryCode: "US",
        },
        portOfLoading: "ESBCN",
        portOfDischarge: "USNYC",
        vesselName: "MSC OSCAR",
        voyageNumber: "2601W",
        numberOfPackages: 24,
        freightPaymentTerms: "PREPAID",
        signerName: "Capitan Marco Rossi",
        signerTitle: "MASTER_MARINER_CARRIER_AGENT",
        details: "DCSA eBL original issue under UNCITRAL MLETR Model Law",
      },
    });

    expect(res.statusCode).toBe(201);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.data.recordId).toBeDefined();
    expect(body.data.documentReference).toBe(testDocRef);
    expect(body.data.status).toBe("ISSUED");
    expect(body.data.currentHolder).toBe("Mediterranean Shipping Company S.A.");
    expect(body.data.genesisHash).toBeDefined();

    eblRecordId = body.data.recordId;
  });

  it("POST /api/dcsa/ebl/:id/endorse - should endorse title to Trade Finance Bank as collateral", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/api/dcsa/ebl/${eblRecordId}/endorse`,
      payload: {
        toParty: "Banco Santander S.A. - Trade Finance Ops",
        toRole: "BANK",
        transferType: "PLEDGE_TO_BANK",
        signerName: "Carlos Delgado (Export Director)",
        details: "Pledged as collateral under Letter of Credit LC-2026-BCN9921",
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.data.newBlockNumber).toBe(2);
    expect(body.data.status).toBe("PLEDGED");
  });

  it("POST /api/dcsa/ebl/:id/endorse - should endorse title to ultimate Consignee upon LC payment", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/api/dcsa/ebl/${eblRecordId}/endorse`,
      payload: {
        toParty: "NorthEast Health Distribution LLC",
        toRole: "CONSIGNEE",
        transferType: "SPECIAL_ENDORSEMENT",
        signerName: "Elena Rodriguez (Santander LC Officer)",
        details: "LC payment settled; title endorsed to legitimate importer",
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.data.newBlockNumber).toBe(3);
    expect(body.data.status).toBe("ENDORSED");
  });

  it("GET /api/dcsa/ebl/:id/verify - should verify 100% cryptographic integrity of the endorsement ledger", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/dcsa/ebl/${eblRecordId}/verify`,
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.data.isValid).toBe(true);
    expect(body.data.totalBlocks).toBe(3);
  });

  it("POST /api/dcsa/ebl/:id/surrender - should surrender eBL to carrier and issue CARGO_RELEASE authorization", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/api/dcsa/ebl/${eblRecordId}/surrender`,
      payload: {
        carrierName: "Mediterranean Shipping Company Port Terminal",
        signerName: "James Wilson (Import Customs Broker)",
        notes: "Surrendered at Port Newark Container Terminal for pickup",
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.data.status).toBe("SURRENDERED");
    expect(body.data.isSurrendered).toBe(true);
    expect(body.data.releaseAuthorizationCode).toBeDefined();
    expect(body.data.releaseAuthorizationCode).toContain("REL-SH_DEMO_01");
  });
});
