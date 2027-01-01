/**
 * @file erp-integrations.routes.test.ts
 * @description Route integration tests for the ERP integrations Fastify API.
 * @module @atlas/api/modules/erp-integrations/erp-integrations.routes.test
 * @see {@link src/modules/erp-integrations/erp-integrations.routes.ts}
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import Fastify, { FastifyInstance } from "fastify";
import erpIntegrationsRoutes from "./erp-integrations.routes.js";
import { ERP_DEMO_PRESETS } from "@atlas/shared";

describe("ERP Integrations Module: Fastify API Routes", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify();
    await app.register(erpIntegrationsRoutes, {
      prefix: "/api/erp-integrations",
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("GET /api/erp-integrations/status - should return connector health & telemetry", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/erp-integrations/status",
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(Array.isArray(body.connectors)).toBe(true);
    expect(body.connectors.length).toBe(3);

    const sap = body.connectors.find(
      (c: { system: string }) => c.system === "SAP_S4HANA",
    );
    const netSuite = body.connectors.find(
      (c: { system: string }) => c.system === "ORACLE_NETSUITE",
    );
    const dynamicsBc = body.connectors.find(
      (c: { system: string }) => c.system === "MICROSOFT_DYNAMICS_365_BC",
    );

    expect(sap).toBeDefined();
    expect(sap.status).toBe("ONLINE");
    expect(sap.activeAuthMethod).toBe("ODATA_CSRF");

    expect(netSuite).toBeDefined();
    expect(netSuite.status).toBe("ONLINE");
    expect(netSuite.activeAuthMethod).toBe("SUITETALK_TBA_HMAC256");

    expect(dynamicsBc).toBeDefined();
    expect(dynamicsBc.status).toBe("ONLINE");
    expect(dynamicsBc.activeAuthMethod).toBe("OAUTH2_BEARER");
  });

  it("GET /api/erp-integrations/presets - should return demonstration presets", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/erp-integrations/presets",
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.presets.sap_automotive_tier1).toBeDefined();
    expect(body.presets.netsuite_retail_hightech).toBeDefined();
  });

  it("POST /api/erp-integrations/sap/sync-po - should ingest SAP Purchase Order", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/erp-integrations/sap/sync-po",
      payload: {
        poNumber: "PO-4500091823",
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.data.purchaseOrder).toBe("PO-4500091823");
    expect(body.data.items.length).toBe(2);
    expect(body.csrfToken).toBeTruthy();
  });

  it("POST /api/erp-integrations/sap/post-delivery - should create Inbound Delivery ASN in SAP", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/erp-integrations/sap/post-delivery",
      payload: {
        poNumber: "PO-4500091823",
        billOfLading: "MSCUBCN881920",
        carrierName: "MSC Mediterranean Shipping",
        containerId: "MSCU9918201",
        items: [{ material: "MAT-AUTO-ENG-V6", quantity: 40 }],
      },
    });

    expect(res.statusCode).toBe(201);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.deliveryDocument).toMatch(/^18000/);
    expect(body.data.status).toBe("CREATED_CONFIRMED");
  });

  it("POST /api/erp-integrations/sap/post-freight-accrual - should post Service Entry Sheet (SES)", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/erp-integrations/sap/post-freight-accrual",
      payload: {
        poNumber: "PO-4500091823",
        freightAmount: 14500,
        currency: "EUR",
        costCenter: "CC-LOG-01",
      },
    });

    expect(res.statusCode).toBe(201);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.serviceEntrySheet).toMatch(/^SES-\d{4}-/);
    expect(body.totalAccruedAmount).toBe(14500);
    expect(body.status).toBe("APPROVED_FOR_PAYMENT");
  });

  it("POST /api/erp-integrations/netsuite/sync-order - should ingest NetSuite Purchase Order", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/erp-integrations/netsuite/sync-order",
      payload: {
        orderNumber: "PO-NS-884210",
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.data.tranId).toBe("PO-NS-884210");
    expect(body.data.item.length).toBe(2);
    expect(body.tbaAuthHeader).toContain("OAuth realm=");
  });

  it("POST /api/erp-integrations/netsuite/post-receipt - should post Item Receipt with Landed Cost allocation", async () => {
    const preset = ERP_DEMO_PRESETS.netsuite_retail_hightech;
    const res = await app.inject({
      method: "POST",
      url: "/api/erp-integrations/netsuite/post-receipt",
      payload: {
        orderNumber: preset.sampleInput.referenceNumber,
        bolNumber: "HLCUTPE99120",
        totalFreight: preset.sampleInput.freightChargesUsd,
        method: "VOLUME",
        items: preset.sampleInput.items,
      },
    });

    expect(res.statusCode).toBe(201);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.receiptId).toMatch(/^IR-NS-/);
    expect(body.landedCost.totalLandedFreight).toBe(9800);
    expect(body.landedCost.items.length).toBe(3);
    expect(body.glPostingStatus).toBe("POSTED");
  });

  it("POST /api/erp-integrations/queue/batch - should refuse to fake delivery of queued mutations", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/erp-integrations/queue/batch",
      payload: {
        mutations: [
          {
            id: "tx-off-001",
            erpSystem: "SAP_S4HANA",
            operation: "POST_INBOUND_DELIVERY",
            payloadJson: "{}",
          },
          {
            id: "tx-off-002",
            erpSystem: "ORACLE_NETSUITE",
            operation: "POST_ITEM_RECEIPT",
            payloadJson: "{}",
          },
        ],
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    // No ERP transport is connected: nothing may be reported as delivered.
    expect(body.success).toBe(false);
    expect(body.processedCount).toBe(0);
    expect(body.failedCount).toBe(2);
    expect(
      body.results.every(
        (r: { status: string; error: string }) =>
          r.status === "FAILED" && r.error === "ERP_NOT_CONNECTED",
      ),
    ).toBe(true);
  });

  it("GET /api/erp-integrations/audit-logs - should return audit trail with cryptographic hashes", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/erp-integrations/audit-logs",
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(Array.isArray(body.logs)).toBe(true);
    expect(body.logs.length).toBeGreaterThan(0);
  });

  it("GET /api/erp-integrations/orders - should return orders filtered by shipmentId", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/erp-integrations/orders?shipmentId=sh_demo_01",
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(Array.isArray(body.orders)).toBe(true);
    expect(body.orders.length).toBeGreaterThanOrEqual(2);
    const sapOrder = body.orders.find(
      (o: { erpSystem: string }) => o.erpSystem === "SAP_S4HANA",
    );
    expect(sapOrder).toBeDefined();
    expect(sapOrder.poNumber).toBe("4500891234");
    expect(Array.isArray(sapOrder.items)).toBe(true);
  });

  it("POST /api/erp-integrations/sync - should trigger direct operational sync against SQLite", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/erp-integrations/sync",
      payload: {
        poNumber: "4500891234",
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.order).toBeDefined();
    expect(body.order.syncStatus).toBe("SYNCED");
    expect(body.syncLog).toBeDefined();
    expect(body.syncLog.referenceDocument).toBe("4500891234");
  });

  it("GET /api/erp-integrations/dynamics-bc/accounts - should return Business Central Chart of Accounts", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/erp-integrations/dynamics-bc/accounts",
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(Array.isArray(body.accounts)).toBe(true);
    expect(body.accounts.length).toBeGreaterThanOrEqual(8);
    const cbamAcc = body.accounts.find(
      (a: { accountNo: string }) => a.accountNo === "475100",
    );
    expect(cbamAcc).toBeDefined();
    expect(cbamAcc.name).toContain("CBAM");
  });

  it("POST /api/erp-integrations/dynamics-bc/journal - should post balanced General Journal lines", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/erp-integrations/dynamics-bc/journal",
      payload: {
        lines: [
          {
            journalTemplateName: "GENERAL",
            journalBatchName: "ATLAS_GL",
            lineNumber: 10000,
            accountType: "G/L Account",
            accountNo: "600000",
            postingDate: "2026-11-24",
            documentType: "Invoice",
            documentNo: "INV-2026-8801",
            description: "Ocean Freight Transport",
            debitAmount: 12500.0,
            creditAmount: 0,
          },
          {
            journalTemplateName: "GENERAL",
            journalBatchName: "ATLAS_GL",
            lineNumber: 20000,
            accountType: "Vendor",
            accountNo: "400000",
            postingDate: "2026-11-24",
            documentType: "Invoice",
            documentNo: "INV-2026-8801",
            description: "Accounts Payable - Ocean Carrier",
            debitAmount: 0,
            creditAmount: 12500.0,
          },
        ],
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.journalBatchName).toBe("ATLAS_GL");
    expect(body.postedLinesCount).toBe(2);
    expect(body.totalAmountEur).toBe(12500.0);
  });

  it("POST /api/erp-integrations/dynamics-bc/journal - should reject unbalanced General Journal lines with 400", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/erp-integrations/dynamics-bc/journal",
      payload: {
        lines: [
          {
            journalTemplateName: "GENERAL",
            journalBatchName: "ATLAS_GL",
            lineNumber: 10000,
            accountType: "G/L Account",
            accountNo: "600000",
            postingDate: "2026-11-24",
            documentType: "Invoice",
            documentNo: "INV-2026-8802",
            description: "Unbalanced Debit",
            debitAmount: 5000.0,
            creditAmount: 0,
          },
        ],
      },
    });

    expect(res.statusCode).toBe(400);
    const body = JSON.parse(res.body);
    expect(body.error).toBe("Dynamics 365 BC Journal Posting Error");
    expect(body.message).toContain("Unbalanced journal entry");
  });
});
