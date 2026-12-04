/**
 * @file fueleu.routes.ts
 * @description Fastify routes for FuelEU Maritime GHG intensity compliance, EU ETS maritime liability, fleet pooling (Article 21), EMSA THETIS-MRV XML export, BDN audit PDFs, and Green BAF settlement.
 * @module @atlas/api/modules/fueleu/routes
 */

import { FastifyPluginAsync, FastifyRequest, FastifyReply } from "fastify";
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

const FUELEU_TAG = ["FuelEU Maritime & EU ETS"] as const;

const CALCULATE_FUELEU_SCHEMA = {
  tags: [...FUELEU_TAG],
  summary:
    "Simulate FuelEU Maritime Well-to-Wake GHG intensity, compliance balance, and penalty exposure",
  body: openApiObject({
    reportingYear: { type: "number" },
    fuelConsumptions: { type: "array", items: OPENAPI_FLEXIBLE_OBJECT_SCHEMA },
    fuelCode: { type: "string" },
    consumedTonnes: { type: "number" },
    opsElectricityKwh: { type: "number" },
  }),
  response: {
    200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
    ...buildErrorResponses([400, 401, 403, 500]),
  },
};

const CALCULATE_ETS_SCHEMA = {
  tags: [...FUELEU_TAG],
  summary:
    "Simulate EU ETS Maritime carbon allowance liability and Green BAF surcharge per TEU",
  body: openApiObject({
    co2EmissionsTonnes: { type: "number" },
    co2Tonnes: { type: "number" },
    ch4EmissionsTonnes: { type: "number" },
    ch4Tonnes: { type: "number" },
    n2oEmissionsTonnes: { type: "number" },
    n2oTonnes: { type: "number" },
    scope: { type: "string" },
    geographicScope: { type: "string" },
    euaPriceEurPerTonne: { type: "number" },
    euaPriceEur: { type: "number" },
    carriedTeus: { type: "number" },
    fueleuPenaltyEur: { type: "number" },
  }),
  response: {
    200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
    ...buildErrorResponses([400, 401, 403, 500]),
  },
};

const UPDATE_VOYAGE_STATUS_SCHEMA = {
  tags: [...FUELEU_TAG],
  summary: "Update marine voyage verification status and lead auditor verifier",
  params: OPENAPI_ID_PARAMS_SCHEMA,
  body: openApiObject({
    status: {
      type: "string",
      enum: ["PLANNED", "UNDERWAY", "COMPLETED_VERIFIED", "AUDITED_THETIS"],
    },
    leadAuditorVerifier: { type: "string" },
  }),
  response: {
    200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
    ...buildErrorResponses([400, 401, 403, 404, 500]),
  },
};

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
    async (_request, reply) => {
      const fuels = await db
        .select()
        .from(schema.marineFuels)
        .orderBy(schema.marineFuels.fuelCategory);
      return reply.send(fuels);
    },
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
    async (_request, reply) => {
      const vessels = await db
        .select()
        .from(schema.marineVessels)
        .orderBy(schema.marineVessels.vesselName);
      return reply.send(vessels);
    },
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
    async (request, reply) => {
      const { vesselId, scope } = request.query as {
        vesselId?: string;
        scope?: string;
      };

      const query = db.select().from(schema.marineVoyages);

      const voyages = await query.orderBy(
        desc(schema.marineVoyages.departureDate),
      );

      let filtered = voyages;
      if (vesselId && vesselId !== "ALL") {
        filtered = filtered.filter((v) => v.vesselId === vesselId);
      }
      if (scope && scope !== "ALL") {
        filtered = filtered.filter((v) => v.geographicScope === scope);
      }

      return reply.send(filtered);
    },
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
    async (request, reply) => {
      const { id } = request.params as { id: string };

      const [voyage] = await db
        .select()
        .from(schema.marineVoyages)
        .where(eq(schema.marineVoyages.id, id));

      if (!voyage) {
        return reply.status(404).send({ error: "Voyage not found" });
      }

      const [vessel] = await db
        .select()
        .from(schema.marineVessels)
        .where(eq(schema.marineVessels.id, voyage.vesselId));

      const [fuel] = await db
        .select()
        .from(schema.marineFuels)
        .where(eq(schema.marineFuels.id, voyage.fuelId));

      return reply.send({
        ...voyage,
        vessel,
        fuel,
      });
    },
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
    async (_request, reply) => {
      const accounts = await db
        .select()
        .from(schema.fuelEuComplianceAccounts)
        .orderBy(desc(schema.fuelEuComplianceAccounts.reportingYear));
      return reply.send(accounts);
    },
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
    async (_request, reply) => {
      const pools = await db
        .select()
        .from(schema.fuelEuPools)
        .orderBy(desc(schema.fuelEuPools.reportingYear));
      return reply.send(pools);
    },
  );

  // 7. POST /api/fueleu/calculate-fueleu & /simulate/fuel-ghg-intensity
  const handleCalculateFuelEu = async (
    request: FastifyRequest,
    reply: FastifyReply,
  ) => {
    const body = request.body as {
      reportingYear?: number;
      fuelConsumptions?: FuelConsumptionItem[];
      fuelCode?: string;
      consumedTonnes?: number;
      opsElectricityKwh?: number;
    };

    const reportingYear = body.reportingYear || new Date().getFullYear();
    let consumptions: FuelConsumptionItem[] = body.fuelConsumptions || [];

    if (
      consumptions.length === 0 &&
      body.fuelCode &&
      body.consumedTonnes !== undefined
    ) {
      consumptions = [
        {
          fuelCode: body.fuelCode,
          consumedTonnes: Number(body.consumedTonnes),
          lowerCalorificValueMjPerGram: 0.0199,
          wtwFactorGco2eqPerMj: 15.0,
        },
      ];
    }

    if (consumptions.length === 0) {
      return reply
        .status(400)
        .send({ error: "Invalid calculation parameters" });
    }

    const ghgResult = FuelEuCalculatorService.calculateGhgIntensity(
      consumptions,
      body.opsElectricityKwh || 0,
    );

    const cbResult = FuelEuCalculatorService.calculateComplianceBalance(
      reportingYear,
      ghgResult.calculatedGhgIntensityGco2eqPerMj,
      ghgResult.totalEnergyConsumedMj,
    );

    return reply.send({
      success: true,
      ghgMetrics: ghgResult,
      complianceMetrics: cbResult,
    });
  };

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
  const handleCalculateEts = async (
    request: FastifyRequest,
    reply: FastifyReply,
  ) => {
    const body = request.body as {
      co2EmissionsTonnes?: number;
      co2Tonnes?: number;
      ch4EmissionsTonnes?: number;
      ch4Tonnes?: number;
      n2oEmissionsTonnes?: number;
      n2oTonnes?: number;
      scope?: MaritimeScope;
      geographicScope?: MaritimeScope;
      euaPriceEurPerTonne?: number;
      euaPriceEur?: number;
      carriedTeus?: number;
      fueleuPenaltyEur?: number;
    };

    const co2 = body.co2EmissionsTonnes ?? body.co2Tonnes;
    const scope = body.scope ?? body.geographicScope;

    if (co2 === undefined || !scope) {
      return reply
        .status(400)
        .send({ error: "Invalid ETS calculation parameters" });
    }

    const etsResult = EtsMaritimeService.calculateEtsLiability({
      co2EmissionsTonnes: Number(co2),
      ch4EmissionsTonnes: Number(
        body.ch4EmissionsTonnes ?? body.ch4Tonnes ?? 0,
      ),
      n2oEmissionsTonnes: Number(
        body.n2oEmissionsTonnes ?? body.n2oTonnes ?? 0,
      ),
      scope: scope,
      euaPriceEurPerTonne: body.euaPriceEurPerTonne ?? body.euaPriceEur,
    });

    const greenBafResult = EtsMaritimeService.calculateGreenBaf({
      carriedTeus: Number(body.carriedTeus || 1),
      fueleuPenaltyOrFuelPremiumEur: Number(body.fueleuPenaltyEur || 0),
      etsFinancialLiabilityEur: etsResult.totalEtsFinancialLiabilityEur,
    });

    return reply.send({
      success: true,
      etsLiability: etsResult,
      greenBaf: greenBafResult,
    });
  };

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
    async (request, reply) => {
      const body = request.body as {
        poolCode: string;
        vessels: {
          vesselId: string;
          vesselName: string;
          complianceBalanceGco2eq: number;
        }[];
      };

      if (!body.poolCode || !Array.isArray(body.vessels)) {
        return reply
          .status(400)
          .send({ error: "Invalid pool simulation input" });
      }

      const poolResult = FuelEuCalculatorService.evaluatePoolBalance(
        body.poolCode,
        body.vessels,
      );

      return reply.send({
        success: true,
        poolResult,
      });
    },
  );

  // 10. POST /api/fueleu/voyages/:id/status & PATCH /voyages/:id/verification-status
  const handleUpdateVoyageStatus = async (
    request: FastifyRequest,
    reply: FastifyReply,
  ) => {
    const { id } = request.params as { id: string };
    const body = request.body as {
      status: "PLANNED" | "UNDERWAY" | "COMPLETED_VERIFIED" | "AUDITED_THETIS";
      leadAuditorVerifier?: string;
    };

    await db
      .update(schema.marineVoyages)
      .set({
        status: body.status,
        leadAuditorVerifier:
          body.leadAuditorVerifier || "DNV Marine Lead Auditor",
        updatedAt: new Date().toISOString(),
      })
      .where(eq(schema.marineVoyages.id, id));

    return reply.send({ success: true, status: body.status });
  };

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
    async (request, reply) => {
      const { id } = request.params as { id: string };

      const [voyage] = await db
        .select()
        .from(schema.marineVoyages)
        .where(eq(schema.marineVoyages.id, id));

      if (!voyage) {
        return reply.status(404).send({ error: "Voyage not found" });
      }

      const [vessel] = await db
        .select()
        .from(schema.marineVessels)
        .where(eq(schema.marineVessels.id, voyage.vesselId));

      const [fuel] = await db
        .select()
        .from(schema.marineFuels)
        .where(eq(schema.marineFuels.id, voyage.fuelId));

      const xml = ThetisMrvXmlService.generateThetisVoyageXml({
        voyageReferenceNumber: voyage.voyageReferenceNumber,
        vesselImoNumber: vessel?.imoNumber || "0000000",
        vesselName: vessel?.vesselName || "Unknown Vessel",
        flagState: vessel?.flagState || "ES",
        grossTonnageGt: vessel?.grossTonnageGt || 5000,
        departurePortLocode: voyage.departurePortLocode,
        departurePortName: voyage.departurePortName,
        arrivalPortLocode: voyage.arrivalPortLocode,
        arrivalPortName: voyage.arrivalPortName,
        geographicScope: voyage.geographicScope,
        distanceNauticalMiles: voyage.distanceNauticalMiles,
        departureDate: voyage.departureDate,
        arrivalDate: voyage.arrivalDate,
        navigationHours: voyage.navigationHours,
        berthHours: voyage.berthHours,
        fuelCode: fuel?.fuelCode || "FOSSIL_VLSFO",
        fuelName: fuel?.fuelName || "VLSFO",
        fuelConsumedTonnes: voyage.fuelConsumedTonnes,
        opsElectricityConsumedKwh: voyage.opsElectricityConsumedKwh,
        totalEnergyConsumedMj: voyage.totalEnergyConsumedMj,
        calculatedGhgIntensityGco2eqPerMj:
          voyage.calculatedGhgIntensityGco2eqPerMj,
        co2EmissionsTonnes: voyage.co2EmissionsTonnes,
        ch4EmissionsTonnes: voyage.ch4EmissionsTonnes,
        n2oEmissionsTonnes: voyage.n2oEmissionsTonnes,
        totalGhgEmissionsScopeTco2eq: voyage.totalGhgEmissionsScopeTco2eq,
        etsApplicableScopeEmissionsTco2eq:
          voyage.etsApplicableScopeEmissionsTco2eq,
        carriedTeuCount: voyage.carriedTeuCount,
        leadAuditorVerifier: voyage.leadAuditorVerifier,
      });

      reply.header("Content-Type", "application/xml; charset=utf-8");
      reply.header(
        "Content-Disposition",
        `attachment; filename="THETIS-MRV-${voyage.voyageReferenceNumber}.xml"`,
      );
      return reply.send(xml);
    },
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
    async (request, reply) => {
      const { id } = request.params as { id: string };

      const [account] = await db
        .select()
        .from(schema.fuelEuComplianceAccounts)
        .where(eq(schema.fuelEuComplianceAccounts.id, id));

      if (!account) {
        return reply
          .status(404)
          .send({ error: "Compliance account not found" });
      }

      const [vessel] = await db
        .select()
        .from(schema.marineVessels)
        .where(eq(schema.marineVessels.id, account.vesselId));

      let pool = null;
      if (account.poolId) {
        const [p] = await db
          .select()
          .from(schema.fuelEuPools)
          .where(eq(schema.fuelEuPools.id, account.poolId));
        pool = p;
      }

      const pdfBuffer = await PDFService.generateFuelEuComplianceCertificatePdf(
        account,
        vessel || {
          vesselName: "Unknown Vessel",
          imoNumber: "9811012",
          flagState: "ES",
          grossTonnageGt: 100000,
          mainEngineType: "TWO_STROKE_SLOW_SPEED_DIESEL",
          operatingShippingLine: "Atlas Mediterranean Line",
          docHolderCompany: "Atlas Maritime Shipmanagement",
          classificationSociety: "DNV",
          hasOpsConnectionInstalled: true,
        },
        pool,
      );

      reply.header("Content-Type", "application/pdf");
      reply.header(
        "Content-Disposition",
        `inline; filename="FuelEU-Compliance-Certificate-${account.reportingYear}.pdf"`,
      );
      return reply.send(pdfBuffer);
    },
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
    async (request, reply) => {
      const { id } = request.params as { id: string };

      const [voyage] = await db
        .select()
        .from(schema.marineVoyages)
        .where(eq(schema.marineVoyages.id, id));

      if (!voyage) {
        return reply.status(404).send({ error: "Voyage not found" });
      }

      const [vessel] = await db
        .select()
        .from(schema.marineVessels)
        .where(eq(schema.marineVessels.id, voyage.vesselId));

      const [fuel] = await db
        .select()
        .from(schema.marineFuels)
        .where(eq(schema.marineFuels.id, voyage.fuelId));

      const pdfBuffer = await PDFService.generateBunkerDeliveryNoteAuditPdf(
        voyage,
        vessel || {
          vesselName: "Atlas Mediterranean",
          imoNumber: "9811012",
        },
        fuel || {
          fuelName: "VLSFO",
          fuelCode: "FOSSIL_VLSFO",
          fuelCategory: "FOSSIL_LIQUID",
          lowerCalorificValueMjPerGram: 0.041,
          totalWtwFactorGco2eqPerMj: 91.16,
        },
      );

      reply.header("Content-Type", "application/pdf");
      reply.header(
        "Content-Disposition",
        `inline; filename="BDN-Audit-Report-${voyage.voyageReferenceNumber}.pdf"`,
      );
      return reply.send(pdfBuffer);
    },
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
    async (_request, reply) => {
      const penalties = await CarbonInsettingLedgerService.getFuelEuPenalties();
      return reply.send({ success: true, count: penalties.length, penalties });
    },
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
    async (request, reply) => {
      const body = request.body as {
        shipmentId?: string;
        voyageId: string;
        teuCount?: number;
        containerCount40Ft?: number;
        customEuaPrice?: number;
        invoiceId?: string;
      };

      if (!body?.voyageId) {
        return reply
          .status(400)
          .send({ error: "Missing required parameter 'voyageId'" });
      }

      try {
        const settlement =
          await EtsGreenBafSettlementService.settleGreenBafForShipment({
            shipmentId: body.shipmentId || "sh_demo_01",
            voyageId: body.voyageId,
            teuCount: Number(body.teuCount || 1),
            containerCount40Ft: body.containerCount40Ft,
            customEuaPrice: body.customEuaPrice,
            invoiceId: body.invoiceId,
          });

        return reply.send({ success: true, settlement });
      } catch (err: unknown) {
        return reply
          .status(400)
          .send({ error: getErrorMessage(err, "Failed to settle Green BAF") });
      }
    },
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
    async (request, reply) => {
      try {
        const query = request.query as { shipmentId?: string };
        const surcharges =
          await EtsGreenBafSettlementService.getGreenBafSurcharges(
            query.shipmentId,
          );
        return reply.send({ success: true, surcharges });
      } catch (err: unknown) {
        return reply.status(500).send({
          error: getErrorMessage(
            err,
            "Failed to retrieve Green BAF surcharges",
          ),
        });
      }
    },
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
    async (request, reply) => {
      const body = request.body as {
        surchargeId: string;
        invoiceId: string;
      };

      if (!body?.surchargeId || !body?.invoiceId) {
        return reply.status(400).send({
          error: "Missing required parameters 'surchargeId' and 'invoiceId'",
        });
      }

      try {
        const result =
          await EtsGreenBafSettlementService.attachGreenBafToInvoice({
            surchargeId: body.surchargeId,
            invoiceId: body.invoiceId,
          });

        return reply.send(result);
      } catch (err: unknown) {
        return reply.status(400).send({
          error: getErrorMessage(err, "Failed to attach Green BAF to invoice"),
        });
      }
    },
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
    async (request, reply) => {
      const body = request.body as {
        poolCode: string;
        poolName: string;
        reportingYear: number;
        managingOperatorName: string;
        vesselIds: string[];
        remarks?: string;
      };

      if (
        !body?.poolCode ||
        !body?.poolName ||
        !body?.reportingYear ||
        !Array.isArray(body?.vesselIds) ||
        body.vesselIds.length === 0
      ) {
        return reply.status(400).send({
          error:
            "Missing required fields: poolCode, poolName, reportingYear, and non-empty vesselIds array",
        });
      }

      try {
        const result = await FuelEuPoolService.createPool({
          poolCode: body.poolCode,
          poolName: body.poolName,
          reportingYear: Number(body.reportingYear),
          managingOperatorName:
            body.managingOperatorName || "Atlas Decarbonization Pool Operator",
          vesselIds: body.vesselIds,
          remarks: body.remarks,
        });

        return reply.send({ success: true, ...result });
      } catch (err: unknown) {
        return reply.status(400).send({
          error: getErrorMessage(err, "Failed to register compliance pool"),
        });
      }
    },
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
    async (request, reply) => {
      const { id } = request.params as { id: string };

      try {
        const settlement = await FuelEuPoolService.settlePoolCompensation(id);
        return reply.send({ success: true, settlement });
      } catch (err: unknown) {
        return reply.status(400).send({
          error: getErrorMessage(err, "Failed to settle pool penalties"),
        });
      }
    },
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
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = request.body as { amountGco2eq?: number } | undefined;

      try {
        const result = await FuelEuFlexibilityService.bankSurplus(
          id,
          body?.amountGco2eq,
        );
        return reply.send({ success: true, ...result });
      } catch (err: unknown) {
        return reply.status(400).send({
          error: getErrorMessage(
            err,
            "Failed to bank surplus compliance balance",
          ),
        });
      }
    },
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
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = request.body as { amountGco2eq?: number } | undefined;

      try {
        const result = await FuelEuFlexibilityService.borrowDeficit(
          id,
          body?.amountGco2eq,
        );
        return reply.send({ success: true, ...result });
      } catch (err: unknown) {
        return reply.status(400).send({
          error: getErrorMessage(err, "Failed to borrow compliance deficit"),
        });
      }
    },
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
    async (request, reply) => {
      try {
        const query = request.query as { companyId?: string };
        const accounts = await UnionRegistrySurrenderService.getAccounts(
          query.companyId,
        );
        return reply.send(accounts);
      } catch (err: unknown) {
        return reply.status(500).send({
          error: getErrorMessage(
            err,
            "Failed to retrieve Union Registry accounts",
          ),
        });
      }
    },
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
    async (request, reply) => {
      const { id } = request.params as { id: string };
      try {
        const account = await UnionRegistrySurrenderService.getAccountById(id);
        if (!account) {
          return reply
            .status(404)
            .send({ error: `Registry account '${id}' not found` });
        }
        return reply.send(account);
      } catch (err: unknown) {
        return reply.status(500).send({
          error: getErrorMessage(err, "Failed to fetch registry account"),
        });
      }
    },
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
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = request.body as {
        amountTonnes: number;
        unitPriceEur?: number;
      };

      if (!body?.amountTonnes || body.amountTonnes <= 0) {
        return reply
          .status(400)
          .send({ error: "Invalid deposit amountTonnes" });
      }

      try {
        const result = await UnionRegistrySurrenderService.depositEua({
          accountId: id,
          amountTonnes: body.amountTonnes,
          unitPriceEur: body.unitPriceEur,
        });
        return reply.send(result);
      } catch (err: unknown) {
        return reply.status(400).send({
          error: getErrorMessage(
            err,
            "Failed to deposit EUAs into registry account",
          ),
        });
      }
    },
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
    async (request, reply) => {
      const body = request.body as {
        voyageId: string;
        sourceAccountId?: string;
        customEuaPrice?: number;
      };

      if (!body?.voyageId) {
        return reply
          .status(400)
          .send({ error: "Missing required parameter 'voyageId'" });
      }

      try {
        const preflight =
          await UnionRegistrySurrenderService.preflightVoyageSurrender({
            voyageId: body.voyageId,
            sourceAccountId: body.sourceAccountId,
            customEuaPrice: body.customEuaPrice,
          });
        return reply.send(preflight);
      } catch (err: unknown) {
        return reply.status(400).send({
          error: getErrorMessage(err, "Failed to preflight voyage surrender"),
        });
      }
    },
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
    async (request, reply) => {
      const body = request.body as {
        voyageId: string;
        sourceAccountId?: string;
        customEuaPrice?: number;
        destinationAccountIdentifier?: string;
      };

      if (!body?.voyageId) {
        return reply
          .status(400)
          .send({ error: "Missing required parameter 'voyageId'" });
      }

      try {
        const result = await UnionRegistrySurrenderService.executeSurrender({
          voyageId: body.voyageId,
          sourceAccountId: body.sourceAccountId,
          customEuaPrice: body.customEuaPrice,
          destinationAccountIdentifier: body.destinationAccountIdentifier,
        });
        return reply.send(result);
      } catch (err: unknown) {
        return reply.status(400).send({
          error: getErrorMessage(err, "Failed to execute EUA surrender"),
        });
      }
    },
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
    async (request, reply) => {
      try {
        const query = request.query as { accountId?: string };
        const transactions =
          await UnionRegistrySurrenderService.getTransactions(query.accountId);
        return reply.send(transactions);
      } catch (err: unknown) {
        return reply.status(500).send({
          error: getErrorMessage(
            err,
            "Failed to retrieve registry transactions",
          ),
        });
      }
    },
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
    async (request, reply) => {
      const { id } = request.params as { id: string };
      try {
        const tx = await UnionRegistrySurrenderService.getTransactionById(id);
        if (!tx || !tx.xmlPayloadContent) {
          return reply
            .status(404)
            .send({ error: "Transaction XML document not found" });
        }

        return reply
          .header("Content-Type", "application/xml; charset=utf-8")
          .header(
            "Content-Disposition",
            `attachment; filename="${tx.transactionReference}.xml"`,
          )
          .send(tx.xmlPayloadContent);
      } catch (err: unknown) {
        return reply.status(500).send({
          error: getErrorMessage(err, "Failed to stream transaction XML"),
        });
      }
    },
  );
};
