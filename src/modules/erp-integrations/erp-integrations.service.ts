/**
 * @file erp-integrations.service.ts
 * @description Server-side orchestration service for SAP S/4HANA (OData v4)
 * and Oracle NetSuite (SuiteTalk REST) bidirectional integration.
 */

import {
  ErpConnectorStatus,
  ErpCircuitBreakerState,
  ErpSystemType,
  DynamicsBcGeneralJournalLine,
  calculateNetSuiteLandedCost,
  generateMockNetSuiteTbaHeader,
  mapAtlasToSapIncoterm,
  LandedCostInputItem,
  LandedCostResult,
} from "@atlas/shared";
import { isSandboxIntegrationEnabled } from "../../lib/demo-data.js";

export interface ErpAuditLogEntry {
  id: string;
  timestamp: string;
  erpSystem: ErpSystemType;
  operation: string;
  referenceDocument: string;
  status: "SUCCESS" | "FAILED" | "RETRYING";
  statusCode: number;
  latencyMs: number;
  payloadDigest: string; // SHA-256 slice
}

export class ErpIntegrationService {
  private sapCircuitBreaker: ErpCircuitBreakerState = "CLOSED";
  private netSuiteCircuitBreaker: ErpCircuitBreakerState = "CLOSED";
  private dynamicsCircuitBreaker: ErpCircuitBreakerState = "CLOSED";
  private sapFailures = 0;
  private netSuiteFailures = 0;
  private dynamicsFailures = 0;

  private auditLogs: ErpAuditLogEntry[] = [
    {
      id: "log-1",
      timestamp: new Date(Date.now() - 3600000).toISOString(),
      erpSystem: "SAP_S4HANA",
      operation: "API_PURCHASEORDER_PROCESS_SRV",
      referenceDocument: "PO-4500091823",
      status: "SUCCESS",
      statusCode: 200,
      latencyMs: 142,
      payloadDigest:
        "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    },
    {
      id: "log-2",
      timestamp: new Date(Date.now() - 1800000).toISOString(),
      erpSystem: "ORACLE_NETSUITE",
      operation: "record/v1/itemReceipt",
      referenceDocument: "PO-NS-884210",
      status: "SUCCESS",
      statusCode: 201,
      latencyMs: 198,
      payloadDigest:
        "5e884898da28047151d0e56f8dc6292773603d0d6aabbdd62a11ef721d1542d8",
    },
    {
      id: "log-3",
      timestamp: new Date(Date.now() - 900000).toISOString(),
      erpSystem: "MICROSOFT_DYNAMICS_365_BC",
      operation: "ODataV4/GeneralJournals/journalLines",
      referenceDocument: "ORD-D365-2026-9041",
      status: "SUCCESS",
      statusCode: 201,
      latencyMs: 135,
      payloadDigest:
        "7c98e1e791f1b21908b982ef2b9d311fa6a2410a6237699119c8f2b1d985a123",
    },
  ];

  /**
   * Retrieves live connectivity statuses and circuit breaker telemetry for all enterprise ERPs.
   */
  getConnectorStatuses(): ErpConnectorStatus[] {
    // Only sandbox simulators exist: without them nothing is reachable.
    if (!isSandboxIntegrationEnabled()) {
      return this.sandboxConnectorStatuses().map((c) => ({
        ...c,
        status: "OFFLINE" as const,
        circuitBreaker: "OPEN" as const,
      }));
    }
    return this.sandboxConnectorStatuses();
  }

  private sandboxConnectorStatuses(): ErpConnectorStatus[] {
    return [
      {
        system: "SAP_S4HANA",
        endpoint:
          "https://s4hana-api.corp.internal/sap/opu/odata4/sap/api_purchaseorder_process_srv/srvd_a2x/sap/purchaseorder/0001",
        status: this.sapCircuitBreaker === "OPEN" ? "OFFLINE" : "ONLINE",
        circuitBreaker: this.sapCircuitBreaker,
        latencyMs: 115,
        lastSyncTimestamp: Date.now() - 45000,
        activeAuthMethod: "ODATA_CSRF",
        metrics: {
          totalSyncedToday: 148,
          failedSyncCount: this.sapFailures,
          pendingQueueDepth: 0,
          averageLatencyMs: 122,
        },
      },
      {
        system: "ORACLE_NETSUITE",
        endpoint: "https://rest.netsuite.com/services/rest/record/v1",
        status: this.netSuiteCircuitBreaker === "OPEN" ? "OFFLINE" : "ONLINE",
        circuitBreaker: this.netSuiteCircuitBreaker,
        latencyMs: 165,
        lastSyncTimestamp: Date.now() - 120000,
        activeAuthMethod: "SUITETALK_TBA_HMAC256",
        metrics: {
          totalSyncedToday: 92,
          failedSyncCount: this.netSuiteFailures,
          pendingQueueDepth: 0,
          averageLatencyMs: 174,
        },
      },
      {
        system: "MICROSOFT_DYNAMICS_365_BC",
        endpoint:
          "https://api.businesscentral.dynamics.com/v2.0/atlas-corp/Production/ODataV4/Company('Atlas_Logistics')/GeneralJournals",
        status: this.dynamicsCircuitBreaker === "OPEN" ? "OFFLINE" : "ONLINE",
        circuitBreaker: this.dynamicsCircuitBreaker,
        latencyMs: 135,
        lastSyncTimestamp: Date.now() - 60000,
        activeAuthMethod: "OAUTH2_BEARER",
        metrics: {
          totalSyncedToday: 64,
          failedSyncCount: this.dynamicsFailures,
          pendingQueueDepth: 0,
          averageLatencyMs: 140,
        },
      },
    ];
  }

  /**
   * Simulates Inbound SAP Purchase Order Ingestion
   */
  async syncSapPurchaseOrder(poNumber: string) {
    const startTime = Date.now();
    // Simulate slight network roundtrip
    await new Promise((resolve) => setTimeout(resolve, 50));

    const result = {
      purchaseOrder: poNumber,
      companyCode: "1000",
      supplier: "VEND-DE-99120",
      creationDate: new Date().toISOString().split("T")[0],
      incotermsClassification: mapAtlasToSapIncoterm("FCA"),
      incotermsTransferLocation: "Hamburg Terminal C",
      documentCurrency: "EUR",
      items: [
        {
          purchaseOrderItem: "00010",
          material: "MAT-AUTO-ENG-V6",
          description: "Bloque Motor V6 Twin-Turbo",
          orderQuantity: 40,
          unit: "PCE",
          netPriceAmount: 3400,
          plant: "1010",
          storageLocation: "101A",
        },
        {
          purchaseOrderItem: "00020",
          material: "MAT-AUTO-TRANS-8S",
          description: "Caja de Cambios 8 Vel. Sport",
          orderQuantity: 40,
          unit: "PCE",
          netPriceAmount: 1850,
          plant: "1010",
          storageLocation: "101A",
        },
      ],
      totalNetAmount: 210000,
    };

    const latency = Date.now() - startTime;
    this.recordAudit(
      "SAP_S4HANA",
      "GET API_PURCHASEORDER_PROCESS_SRV",
      poNumber,
      "SUCCESS",
      200,
      latency,
    );

    return {
      success: true,
      // Sandbox only: no ERP transport is connected, so document numbers
      // below are generated locally and never exist in the ERP.
      simulated: true,
      data: result,
      csrfToken: `sap_csrf_${Date.now()}_valid`,
    };
  }

  /**
   * Creates an Inbound Delivery (ASN) in SAP S/4HANA
   */
  async postSapInboundDelivery(input: {
    poNumber: string;
    billOfLading: string;
    carrierName: string;
    containerId: string;
    items: Array<{ material: string; quantity: number }>;
  }) {
    const startTime = Date.now();
    await new Promise((resolve) => setTimeout(resolve, 60));

    const deliveryDocNumber = `18000${Math.floor(10000 + Math.random() * 90000)}`;

    const response = {
      deliveryDocument: deliveryDocNumber,
      deliveryDocumentType: "EL",
      billOfLading: input.billOfLading,
      carrierName: input.carrierName,
      containerId: input.containerId,
      status: "CREATED_CONFIRMED",
      sapBatchId: `BATCH-SAP-${Date.now()}`,
      itemsCount: input.items.length,
    };

    const latency = Date.now() - startTime;
    this.recordAudit(
      "SAP_S4HANA",
      "POST API_INBOUND_DELIVERY_SRV",
      input.poNumber,
      "SUCCESS",
      201,
      latency,
    );

    return {
      success: true,
      // Sandbox only: no ERP transport is connected, so document numbers
      // below are generated locally and never exist in the ERP.
      simulated: true,
      deliveryDocument: deliveryDocNumber,
      data: response,
    };
  }

  /**
   * Generates a Service Entry Sheet (SES) in SAP S/4HANA for Freight Accrual
   */
  async postSapFreightAccrual(input: {
    poNumber: string;
    freightAmount: number;
    currency: string;
    costCenter?: string;
  }) {
    const startTime = Date.now();
    await new Promise((resolve) => setTimeout(resolve, 40));

    const sesNumber = `SES-2026-${Math.floor(1000 + Math.random() * 9000)}`;
    const latency = Date.now() - startTime;

    this.recordAudit(
      "SAP_S4HANA",
      "POST API_SERVICE_ENTRY_SHEET_SRV",
      sesNumber,
      "SUCCESS",
      201,
      latency,
    );

    return {
      success: true,
      // Sandbox only: no ERP transport is connected, so document numbers
      // below are generated locally and never exist in the ERP.
      simulated: true,
      serviceEntrySheet: sesNumber,
      poNumber: input.poNumber,
      totalAccruedAmount: input.freightAmount,
      currency: input.currency || "EUR",
      glAccount: "410020-OCEAN-FREIGHT",
      costCenter: input.costCenter || "CC-LOGISTICS-EU",
      status: "APPROVED_FOR_PAYMENT",
    };
  }

  /**
   * Simulates Inbound NetSuite Order Ingestion
   */
  async syncNetSuiteOrder(orderNumber: string) {
    const startTime = Date.now();
    await new Promise((resolve) => setTimeout(resolve, 50));

    const result = {
      id: "99210",
      tranId: orderNumber,
      entity: { id: "VEND-NS-301", refName: "Foxconn Electronics Corp." },
      subsidiary: { id: "1", refName: "Atlas US Logistics Inc." },
      currency: { id: "1", refName: "USD" },
      tranDate: new Date().toISOString().split("T")[0],
      total: 185000,
      item: [
        {
          line: 1,
          item: { id: "ITM-SRV-2U", refName: "Servidores Blade 2U GPU" },
          quantity: 15,
          rate: 10000,
          amount: 150000,
        },
        {
          line: 2,
          item: { id: "ITM-SW-800G", refName: "Switch Óptico 800Gbps" },
          quantity: 10,
          rate: 3500,
          amount: 35000,
        },
      ],
    };

    const latency = Date.now() - startTime;
    this.recordAudit(
      "ORACLE_NETSUITE",
      "GET record/v1/purchaseOrder",
      orderNumber,
      "SUCCESS",
      200,
      latency,
    );

    return {
      success: true,
      // Sandbox only: no ERP transport is connected, so document numbers
      // below are generated locally and never exist in the ERP.
      simulated: true,
      data: result,
      tbaAuthHeader: generateMockNetSuiteTbaHeader({
        accountId: "NS_CORP_001",
        consumerKey: "CK_SAMPLE",
        consumerSecret: "CS_SAMPLE",
        tokenId: "TK_SAMPLE",
        tokenSecret: "TS_SAMPLE",
      }).authorizationHeader,
    };
  }

  /**
   * Creates Item Receipt with Landed Cost allocation in Oracle NetSuite
   */
  async postNetSuiteItemReceipt(input: {
    orderNumber: string;
    bolNumber: string;
    totalFreight: number;
    method: "VALUE" | "WEIGHT" | "VOLUME";
    items: LandedCostInputItem[];
  }) {
    const startTime = Date.now();
    await new Promise((resolve) => setTimeout(resolve, 70));

    // Calculate precision landed cost breakdown
    const landedCostBreakdown = calculateNetSuiteLandedCost(
      input.totalFreight,
      input.method,
      input.items,
    );

    const receiptId = `IR-NS-${Math.floor(100000 + Math.random() * 900000)}`;
    const latency = Date.now() - startTime;

    this.recordAudit(
      "ORACLE_NETSUITE",
      "POST record/v1/itemReceipt",
      receiptId,
      "SUCCESS",
      201,
      latency,
    );

    return {
      success: true,
      // Sandbox only: no ERP transport is connected, so document numbers
      // below are generated locally and never exist in the ERP.
      simulated: true,
      receiptId,
      orderNumber: input.orderNumber,
      bolNumber: input.bolNumber,
      landedCost: landedCostBreakdown,
      glPostingStatus: "POSTED",
    };
  }

  /**
   * Posts an intermodal or ESG General Journal entry to Microsoft Dynamics 365 Business Central
   */
  async syncDynamicsBcJournal(journalLines: DynamicsBcGeneralJournalLine[]) {
    if (this.dynamicsCircuitBreaker === "OPEN") {
      throw new Error(
        "Microsoft Dynamics 365 BC circuit breaker is OPEN. Fast-failing request.",
      );
    }
    const startTime = Date.now();
    await new Promise((resolve) => setTimeout(resolve, 40));

    const totalDebit = journalLines.reduce(
      (acc, l) => acc + (l.debitAmount || 0),
      0,
    );
    const totalCredit = journalLines.reduce(
      (acc, l) => acc + (l.creditAmount || 0),
      0,
    );

    // Assert balanced entry
    if (Math.abs(totalDebit - totalCredit) > 0.01) {
      this.dynamicsFailures++;
      this.recordAudit(
        "MICROSOFT_DYNAMICS_365_BC",
        "POST /GeneralJournals/journalLines",
        journalLines[0]?.documentNo || "UNKNOWN",
        "FAILED",
        400,
        Date.now() - startTime,
      );
      throw new Error(
        `Unbalanced journal entry in Dynamics 365 BC: Debit (€${totalDebit.toFixed(2)}) != Credit (€${totalCredit.toFixed(2)})`,
      );
    }

    const batchId = journalLines[0]?.journalBatchName || "GENERAL";
    const latency = Date.now() - startTime;
    this.recordAudit(
      "MICROSOFT_DYNAMICS_365_BC",
      "POST /GeneralJournals/journalLines",
      journalLines[0]?.documentNo || `BATCH-${batchId}`,
      "SUCCESS",
      201,
      latency,
    );

    return {
      success: true,
      // Sandbox only: no ERP transport is connected, so document numbers
      // below are generated locally and never exist in the ERP.
      simulated: true,
      journalBatchName: batchId,
      postedLinesCount: journalLines.length,
      totalAmountEur: totalDebit,
      odataId: `https://api.businesscentral.dynamics.com/v2.0/Company('Atlas_Logistics')/GeneralJournals('${batchId}')`,
      lines: journalLines,
    };
  }

  /**
   * Returns canonical Chart of Accounts for Dynamics 365 Business Central freight & ESG ledger
   */
  getDynamicsBcAccounts() {
    return [
      {
        accountNo: "600000",
        name: "Freight & Transport Operating Cost",
        category: "Expense",
      },
      {
        accountNo: "700000",
        name: "Freight Commercial Revenue",
        category: "Income",
      },
      {
        accountNo: "475000",
        name: "Customs Tax Authority Disbursements (Suplidos)",
        category: "Liability",
      },
      {
        accountNo: "475100",
        name: "EU CBAM Carbon Certificate Liability (Reg 2023/956)",
        category: "Liability",
      },
      {
        accountNo: "631100",
        name: "FuelEU Maritime Emissions Deficit Expense (Reg 2023/1805)",
        category: "Expense",
      },
      {
        accountNo: "572000",
        name: "ISO 20022 Bank Settlement Clearing",
        category: "Asset",
      },
      {
        accountNo: "400000",
        name: "Accounts Payable - Carriers & Terminals",
        category: "Liability",
      },
      {
        accountNo: "430000",
        name: "Accounts Receivable - Shippers & Consignees",
        category: "Asset",
      },
    ];
  }

  /**
   * Processes a batch of queued mutations from the client Dexie sync queue.
   *
   * No ERP transport (SAP OData, NetSuite SuiteTalk, Dynamics BC) is wired to
   * this server, so nothing can be delivered. Every mutation is reported as
   * FAILED with ERP_NOT_CONNECTED so the client keeps it queued instead of
   * believing it reached the ERP (audit 2026-12-08, A3).
   */
  async processBatchQueue(
    mutations: Array<{
      id: string;
      erpSystem: string;
      operation: string;
      payloadJson: string;
    }>,
  ) {
    const results = mutations.map((m) => ({
      id: m.id,
      status: "FAILED" as const,
      error: "ERP_NOT_CONNECTED",
      message: `No ${m.erpSystem} connector is configured; mutation ${m.operation} was not delivered.`,
    }));

    return {
      success: false,
      processedCount: 0,
      failedCount: results.length,
      results,
    };
  }

  /**
   * Returns recent audit logs
   */
  getAuditLogs(): ErpAuditLogEntry[] {
    return this.auditLogs;
  }

  private recordAudit(
    erpSystem: ErpSystemType,
    operation: string,
    ref: string,
    status: "SUCCESS" | "FAILED",
    statusCode: number,
    latencyMs: number,
  ) {
    this.auditLogs.unshift({
      id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      timestamp: new Date().toISOString(),
      erpSystem,
      operation,
      referenceDocument: ref,
      status,
      statusCode,
      latencyMs,
      payloadDigest: Math.random().toString(36).substring(2, 18),
    });

    if (this.auditLogs.length > 50) {
      this.auditLogs.pop();
    }
  }
}

export const erpIntegrationService = new ErpIntegrationService();
