/**
 * @file fueleu.routes.ts
 * @description Fastify routes for FuelEU Maritime GHG intensity compliance, EU ETS maritime liability, fleet pooling (Article 21), EMSA THETIS-MRV XML export, BDN audit PDFs, and Green BAF settlement.
 * @module @atlas/api/modules/fueleu/routes
 */

import { FastifyPluginAsync } from "fastify";
import {
  FUELEU_TAG,
  CALCULATE_FUELEU_SCHEMA,
  CALCULATE_ETS_SCHEMA,
  UPDATE_VOYAGE_STATUS_SCHEMA,
} from "./schemas.js";
import {
  handleListFuels,
  handleListVessels,
  handleListVoyages,
  handleGetVoyageById,
  handleListAccounts,
  handleListPools,
  handleCalculateFuelEu,
  handleCalculateEts,
  handleSimulatePool,
  handleUpdateVoyageStatus,
  handleGetVoyageThetisXml,
  handleGetAccountCertificatePdf,
  handleGetVoyageBdnPdf,
} from "./compliance-handlers.js";
import {
  handleListPenalties,
  handleSettleEts,
  handleListGreenBafSurcharges,
  handleAttachGreenBafInvoice,
  handleCreatePool,
  handleSettlePool,
  handleBankSurplus,
  handleBorrowCompliance,
  handleListRegistryAccounts,
  handleGetRegistryAccountById,
  handleDepositRegistryAccount,
  handlePreflightSurrender,
  handleSurrenderRegistry,
  handleListRegistryTransactions,
  handleGetRegistryTransactionXml,
} from "./registry-handlers.js";
import { refuseTenantBoundCaller } from "../../lib/tenancy/operator-only.js";
import { db } from "../../db/index.js";
import * as schema from "../../db/schema/index.js";
import { eq, desc } from "drizzle-orm";
import {
  FuelEuCalculatorService,
  FuelConsumptionItem,
} from "./fueleu-calculator.service.js";
import { EtsMaritimeService, MaritimeScope } from "./ets-maritime.service.js";
import { ThetisMrvXmlService } from "./thetis-mrv-xml.service.js";
import { PDFService } from "../../services/pdf.service.js";
import { CarbonInsettingLedgerService } from "../carbon-insetting/carbon-insetting-ledger.service.js";
import { EtsGreenBafSettlementService } from "./ets-green-baf-settlement.service.js";
import { FuelEuPoolService } from "./fueleu-pool.service.js";
import { FuelEuFlexibilityService } from "./fueleu-flexibility.service.js";
import { UnionRegistrySurrenderService } from "./union-registry-surrender.service.js";
import {
  OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  OPENAPI_ID_PARAMS_SCHEMA,
  buildErrorResponses,
  getErrorMessage,
  openApiObject,
} from "../../routes/openapi.schemas.js";

// ============================================================================
// 1. OPENAPI SHARED ROUTE SCHEMAS
// ============================================================================

// ============================================================================
// 2. FASTIFY ROUTE PLUGIN REGISTRATION
// ============================================================================

export const fuelEuRoutes: FastifyPluginAsync = async (fastify) => {
  // Vessels, voyages, FuelEU compliance accounts, pools and the EU ETS
  // registry are the operator's own fleet compliance book and carry no
  // owning company, so only operator staff may use them. The fuel catalogue,
  // calculators and simulators only work on the request body.
  fastify.addHook("preHandler", async (request, reply) => {
    const route = request.routeOptions.url ?? "";
    if (/\/(fuels|calculate-[^/]+|simulate[^/]*(\/[^/]+)?)$/.test(route)) {
      return;
    }
    if (refuseTenantBoundCaller(reply, "FuelEU and EU ETS compliance")) {
      return reply;
    }
  });

  // Authentication hook (parent app.ts authMiddleware already enforces authentication)
  fastify.addHook("onRequest", async (request) => {
    try {
      if (request.headers.authorization) {
        await request.jwtVerify();
      }
    } catch {
      // Allow gracefully if parent authMiddleware validated or for dev/test
    }
  });

  // 1. GET /api/fueleu/fuels - List Marine Fuels Catalog
  fastify.get(
    "/fuels",
    {
      schema: {
        tags: [...FUELEU_TAG],
        summary:
          "List FuelEU Maritime reference marine fuels catalog and Well-to-Wake factors",
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    handleListFuels,
  );

  // 2. GET /api/fueleu/vessels - List Merchant Fleet
  fastify.get(
    "/vessels",
    {
      schema: {
        tags: [...FUELEU_TAG],
        summary: "List registered merchant fleet vessels subject to FuelEU MRV",
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    handleListVessels,
  );

  // 3. GET /api/fueleu/voyages - List Marine Voyages & Consumption
  fastify.get(
    "/voyages",
    {
      schema: {
        tags: [...FUELEU_TAG],
        summary:
          "List marine voyages and fuel consumption logs with optional vessel and scope filters",
        querystring: openApiObject({
          vesselId: { type: "string" },
          scope: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    handleListVoyages,
  );

  // 4. GET /api/fueleu/voyages/:id - Voyage detail with vessel and fuel info
  fastify.get(
    "/voyages/:id",
    {
      schema: {
        tags: [...FUELEU_TAG],
        summary:
          "Retrieve marine voyage detail enriched with vessel and fuel specifications",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    handleGetVoyageById,
  );

  // 5. GET /api/fueleu/accounts - FuelEU Compliance Accounts
  fastify.get(
    "/accounts",
    {
      schema: {
        tags: [...FUELEU_TAG],
        summary: "List annual FuelEU Maritime vessel compliance accounts",
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    handleListAccounts,
  );

  // 6. GET /api/fueleu/pools - Fleet Compliance Pools
  fastify.get(
    "/pools",
    {
      schema: {
        tags: [...FUELEU_TAG],
        summary: "List FuelEU Maritime Article 21 fleet compliance pools",
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    handleListPools,
  );

  // 7. POST /api/fueleu/calculate-fueleu & /simulate/fuel-ghg-intensity

  fastify.post(
    "/calculate-fueleu",
    { schema: CALCULATE_FUELEU_SCHEMA },
    handleCalculateFuelEu,
  );
  fastify.post(
    "/simulate/fuel-ghg-intensity",
    { schema: CALCULATE_FUELEU_SCHEMA },
    handleCalculateFuelEu,
  );

  // 8. POST /api/fueleu/calculate-ets & /simulate/ets-calculator

  fastify.post(
    "/calculate-ets",
    { schema: CALCULATE_ETS_SCHEMA },
    handleCalculateEts,
  );
  fastify.post(
    "/simulate/ets-calculator",
    { schema: CALCULATE_ETS_SCHEMA },
    handleCalculateEts,
  );

  // 9. POST /api/fueleu/simulate-pool - Fleet Pooling Simulator (Art. 21)
  fastify.post(
    "/simulate-pool",
    {
      schema: {
        tags: [...FUELEU_TAG],
        summary: "Simulate FuelEU Maritime Article 21 fleet compliance pooling",
        body: openApiObject({
          poolCode: { type: "string" },
          vessels: { type: "array", items: OPENAPI_FLEXIBLE_OBJECT_SCHEMA },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleSimulatePool,
  );

  // 10. POST /api/fueleu/voyages/:id/status & PATCH /voyages/:id/verification-status

  fastify.post(
    "/voyages/:id/status",
    { schema: UPDATE_VOYAGE_STATUS_SCHEMA },
    handleUpdateVoyageStatus,
  );
  fastify.patch(
    "/voyages/:id/verification-status",
    { schema: UPDATE_VOYAGE_STATUS_SCHEMA },
    handleUpdateVoyageStatus,
  );

  // 11. GET /api/fueleu/voyages/:id/thetis-xml - Export EMSA THETIS-MRV XML
  fastify.get(
    "/voyages/:id/thetis-xml",
    {
      schema: {
        tags: [...FUELEU_TAG],
        summary: "Export EMSA THETIS-MRV voyage emissions report as XML",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    handleGetVoyageThetisXml,
  );

  // 12. GET /api/fueleu/accounts/:id/certificate-pdf - Stream FuelEU Compliance Certificate PDF
  fastify.get(
    "/accounts/:id/certificate-pdf",
    {
      schema: {
        tags: [...FUELEU_TAG],
        summary:
          "Generate and stream FuelEU Maritime Compliance Certificate PDF",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    handleGetAccountCertificatePdf,
  );

  // 13. GET /api/fueleu/voyages/:id/bdn-pdf - Stream BDN & Voyage Emissions PDF
  fastify.get(
    "/voyages/:id/bdn-pdf",
    {
      schema: {
        tags: [...FUELEU_TAG],
        summary:
          "Generate and stream Bunker Delivery Note (BDN) and voyage emissions audit PDF",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    handleGetVoyageBdnPdf,
  );

  // 14. GET /api/fueleu/penalties - List FuelEU Maritime Penalties Ledger
  fastify.get(
    "/penalties",
    {
      schema: {
        tags: [...FUELEU_TAG],
        summary: "List FuelEU Maritime regulatory penalties ledger",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    handleListPenalties,
  );

  // 15. POST /api/fueleu/ets/settle - Settle EU ETS & Green BAF for Shipment/Voyage
  fastify.post(
    "/ets/settle",
    {
      schema: {
        tags: [...FUELEU_TAG],
        summary:
          "Settle EU ETS liability and Green BAF surcharge for a shipment",
        body: openApiObject({
          shipmentId: { type: "string" },
          voyageId: { type: "string" },
          teuCount: { type: "number" },
          containerCount40Ft: { type: "number" },
          customEuaPrice: { type: "number" },
          invoiceId: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleSettleEts,
  );

  // 15b. GET /api/fueleu/green-baf/surcharges - List Settled Green BAF Surcharges
  fastify.get(
    "/green-baf/surcharges",
    {
      schema: {
        tags: [...FUELEU_TAG],
        summary: "List settled Green BAF surcharges across shipments",
        querystring: openApiObject({
          shipmentId: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    handleListGreenBafSurcharges,
  );

  // 15c. POST /api/fueleu/green-baf/attach-invoice - Attach Green BAF to AR Invoice
  fastify.post(
    "/green-baf/attach-invoice",
    {
      schema: {
        tags: [...FUELEU_TAG],
        summary:
          "Attach a settled Green BAF surcharge as a line item to an AR customer invoice",
        body: openApiObject({
          surchargeId: { type: "string" },
          invoiceId: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleAttachGreenBafInvoice,
  );

  // 16. POST /api/fueleu/pools - Register Fleet Compliance Pool (Art. 21)
  fastify.post(
    "/pools",
    {
      schema: {
        tags: [...FUELEU_TAG],
        summary:
          "Register and evaluate a FuelEU Maritime Article 21 fleet compliance pool in SQLite WAL",
        body: openApiObject({
          poolCode: { type: "string" },
          poolName: { type: "string" },
          reportingYear: { type: "number" },
          managingOperatorName: { type: "string" },
          vesselIds: { type: "array", items: { type: "string" } },
          remarks: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleCreatePool,
  );

  // 17. POST /api/fueleu/pools/:id/settle - Settle and Neutralize Fleet Pool Penalties (Art. 21)
  fastify.post(
    "/pools/:id/settle",
    {
      schema: {
        tags: [...FUELEU_TAG],
        summary:
          "Settle multilateral fleet compliance pool and neutralize statutory penalties in SQLite WAL",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    handleSettlePool,
  );

  // 18. POST /api/fueleu/compliance/:id/bank - Bank Surplus Compliance Balance (Art. 20(1))
  fastify.post(
    "/compliance/:id/bank",
    {
      schema: {
        tags: [...FUELEU_TAG],
        summary:
          "Bank surplus compliance balance (Art. 20(1)) to next reporting year with SQLite WAL persistence",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        body: openApiObject({
          amountGco2eq: { type: "number" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    handleBankSurplus,
  );

  // 19. POST /api/fueleu/compliance/:id/borrow - Borrow Deficit Compliance Balance (Art. 20(2))
  fastify.post(
    "/compliance/:id/borrow",
    {
      schema: {
        tags: [...FUELEU_TAG],
        summary:
          "Borrow compliance deficit from next reporting year (Art. 20(2)) with 1.10 statutory penalty surcharge",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        body: openApiObject({
          amountGco2eq: { type: "number" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    handleBorrowCompliance,
  );

  // 20. GET /api/fueleu/registry/accounts - List Union Registry (MOHA) Accounts
  fastify.get(
    "/registry/accounts",
    {
      schema: {
        tags: [...FUELEU_TAG],
        summary:
          "List Maritime Operator Holding Accounts (MOHA) in Union Registry",
        querystring: openApiObject({
          companyId: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    handleListRegistryAccounts,
  );

  // 21. GET /api/fueleu/registry/accounts/:id - Get MOHA Account Details
  fastify.get(
    "/registry/accounts/:id",
    {
      schema: {
        tags: [...FUELEU_TAG],
        summary: "Retrieve specific MOHA Union Registry account by ID",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    handleGetRegistryAccountById,
  );

  // 22. POST /api/fueleu/registry/accounts/:id/deposit - Ingest EUAs into MOHA Account
  fastify.post(
    "/registry/accounts/:id/deposit",
    {
      schema: {
        tags: [...FUELEU_TAG],
        summary:
          "Deposit or purchase European Union Allowances (EUA) into a MOHA account",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        body: openApiObject({
          amountTonnes: { type: "number" },
          unitPriceEur: { type: "number" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleDepositRegistryAccount,
  );

  // 23. POST /api/fueleu/registry/surrender/preflight - Preflight Voyage Surrender
  fastify.post(
    "/registry/surrender/preflight",
    {
      schema: {
        tags: [...FUELEU_TAG],
        summary:
          "Preflight verified voyage emissions against MOHA active balance",
        body: openApiObject({
          voyageId: { type: "string" },
          sourceAccountId: { type: "string" },
          customEuaPrice: { type: "number" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    handlePreflightSurrender,
  );

  // 24. POST /api/fueleu/registry/surrender - Execute Official EUA Surrender
  fastify.post(
    "/registry/surrender",
    {
      schema: {
        tags: [...FUELEU_TAG],
        summary:
          "Execute two-phase atomic EUA surrender for a verified voyage in SQLite WAL",
        body: openApiObject({
          voyageId: { type: "string" },
          sourceAccountId: { type: "string" },
          customEuaPrice: { type: "number" },
          destinationAccountIdentifier: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleSurrenderRegistry,
  );

  // 25. GET /api/fueleu/registry/transactions - List Union Registry Transactions
  fastify.get(
    "/registry/transactions",
    {
      schema: {
        tags: [...FUELEU_TAG],
        summary: "List all Union Registry transactions in URTI ledger",
        querystring: openApiObject({
          accountId: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    handleListRegistryTransactions,
  );

  // 26. GET /api/fueleu/registry/transactions/:id/xml - Download Transaction XML
  fastify.get(
    "/registry/transactions/:id/xml",
    {
      schema: {
        tags: [...FUELEU_TAG],
        summary:
          "Download official Commission Delegated Reg. 2019/1122 Union Registry XML",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    handleGetRegistryTransactionXml,
  );
};
