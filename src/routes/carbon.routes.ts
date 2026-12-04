/**
 * @file carbon.routes.ts
 * @description Fastify routes for GLEC v3 Scope 3 freight emissions calculation, green corridor comparison, carbon offset purchasing, and PDF certificate issuance.
 * @module @atlas/api/routes/carbon
 */

import { FastifyPluginAsync } from "fastify";
import { db } from "../db/index.js";
import {
  carbonCalculations,
  carbonCalculationLegs,
  carbonOffsetProjects,
  carbonCertificates,
  shipments,
} from "../db/schema/index.js";
import { and, desc, eq, inArray, type SQL } from "drizzle-orm";
import { scopeToTenantShipments } from "../lib/tenancy/tenant-guard.js";
import { v4 as uuidv4 } from "uuid";
import {
  GlecCalculatorService,
  LegCalculationInput,
} from "../services/carbon/glec-calculator.service.js";
import { CarbonOffsetService } from "../services/carbon/carbon-offset.service.js";
import { CarbonPdfService } from "../services/carbon/carbon-pdf.service.js";
import {
  OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  OPENAPI_ID_PARAMS_SCHEMA,
  buildErrorResponses,
  openApiObject,
} from "./openapi.schemas.js";

const CARBON_TAG = ["Carbon & GLEC v3 ESG"] as const;

/**
 * Calculations a tenant-bound caller may see: those on its company's
 * shipments. Quotes and simulations carry no owning company. Undefined for
 * operator staff, who see every calculation.
 */
function calculationScope(): SQL | undefined {
  const shipments = scopeToTenantShipments(carbonCalculations.entityId);
  return shipments
    ? and(eq(carbonCalculations.entityType, "SHIPMENT"), shipments)
    : undefined;
}

async function calculationVisible(id: string): Promise<boolean> {
  const [row] = await db
    .select({ id: carbonCalculations.id })
    .from(carbonCalculations)
    .where(and(eq(carbonCalculations.id, id), calculationScope()))
    .limit(1);
  return Boolean(row);
}

/** Certificates issued on calculations the caller may see. */
function certificateScope(): SQL | undefined {
  const scope = calculationScope();
  return scope
    ? inArray(
        carbonCertificates.calculationId,
        db
          .select({ id: carbonCalculations.id })
          .from(carbonCalculations)
          .where(scope),
      )
    : undefined;
}

export const carbonRoutes: FastifyPluginAsync = async (fastify) => {
  // Optional auth verification hook (allows unauthenticated in test if needed or verifies JWT)
  fastify.addHook("onRequest", async (req, _reply) => {
    try {
      if (req.headers.authorization) {
        await req.jwtVerify();
      }
    } catch {
      // Allow gracefully for dev/test endpoints
    }
  });

  // GET /api/carbon/summary - KPI Dashboard Aggregates
  fastify.get(
    "/summary",
    {
      schema: {
        tags: [...CARBON_TAG],
        summary:
          "Retrieve aggregated GLEC v3 WTW/TTW/WTT carbon footprint KPIs",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (req, reply) => {
      try {
        const calculations = await db
          .select()
          .from(carbonCalculations)
          .where(calculationScope());
        const projects = await db.select().from(carbonOffsetProjects);
        const certificates = await db
          .select()
          .from(carbonCertificates)
          .where(certificateScope());

        const totalCalculations = calculations.length;
        const totalTco2eWtw = calculations.reduce(
          (sum, c) => sum + (c.totalTco2eWtw || 0),
          0,
        );
        const totalTco2eTtw = calculations.reduce(
          (sum, c) => sum + (c.totalTco2eTtw || 0),
          0,
        );
        const totalTco2eWtt = calculations.reduce(
          (sum, c) => sum + (c.totalTco2eWtt || 0),
          0,
        );
        const totalDistanceKm = calculations.reduce(
          (sum, c) => sum + (c.totalDistanceKm || 0),
          0,
        );

        const offsetCalculations = calculations.filter(
          (c) => c.status === "OFFSET_COMPLETED",
        );
        const totalTco2eOffset = offsetCalculations.reduce(
          (sum, c) => sum + (c.totalTco2eWtw || 0),
          0,
        );
        const totalOffsetInvestmentEur = offsetCalculations.reduce(
          (sum, c) => sum + (c.offsetCostEur || 0),
          0,
        );

        const offsetPercentage =
          totalTco2eWtw > 0
            ? Number(((totalTco2eOffset / totalTco2eWtw) * 100).toFixed(1))
            : 0;

        const avgCarbonIntensity =
          totalCalculations > 0
            ? Number(
                (
                  calculations.reduce(
                    (sum, c) => sum + (c.carbonIntensityGco2ePerTkm || 0),
                    0,
                  ) / totalCalculations
                ).toFixed(2),
              )
            : 0;

        return reply.send({
          totalCalculations,
          totalTco2eWtw: Number(totalTco2eWtw.toFixed(4)),
          totalTco2eTtw: Number(totalTco2eTtw.toFixed(4)),
          totalTco2eWtt: Number(totalTco2eWtt.toFixed(4)),
          totalDistanceKm: Number(totalDistanceKm.toFixed(2)),
          totalTco2eOffset: Number(totalTco2eOffset.toFixed(4)),
          totalOffsetInvestmentEur: Number(totalOffsetInvestmentEur.toFixed(2)),
          offsetPercentage,
          avgCarbonIntensity,
          activeProjectsCount: projects.filter((p) => p.active).length,
          issuedCertificatesCount: certificates.length,
        });
      } catch (err: unknown) {
        req.log.error(err);
        return reply.status(500).send({
          error: "Database error",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    },
  );

  // GET /api/carbon/calculations - List calculations with optional filters
  fastify.get(
    "/calculations",
    {
      schema: {
        tags: [...CARBON_TAG],
        summary: "List persisted GLEC v3 carbon footprint calculations",
        querystring: openApiObject({
          entityType: { type: "string" },
          status: { type: "string" },
          q: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (req, reply) => {
      const { entityType, status, q } = req.query as {
        entityType?: string;
        status?: string;
        q?: string;
      };

      try {
        const list = await db
          .select()
          .from(carbonCalculations)
          .where(calculationScope())
          .orderBy(desc(carbonCalculations.createdAt));

        let filtered = list;
        if (entityType && entityType !== "ALL") {
          filtered = filtered.filter((c) => c.entityType === entityType);
        }
        if (status && status !== "ALL") {
          filtered = filtered.filter((c) => c.status === status);
        }
        if (q) {
          const query = q.toLowerCase();
          filtered = filtered.filter(
            (c) =>
              c.referenceCode.toLowerCase().includes(query) ||
              c.originCity.toLowerCase().includes(query) ||
              c.destinationCity.toLowerCase().includes(query),
          );
        }

        return reply.send(filtered);
      } catch (err: unknown) {
        req.log.error(err);
        return reply.status(500).send({
          error: "Database error",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    },
  );

  // GET /api/carbon/calculations/:id - Details with itemized legs
  fastify.get(
    "/calculations/:id",
    {
      schema: {
        tags: [...CARBON_TAG],
        summary:
          "Retrieve a GLEC v3 carbon calculation with itemized multimodal legs",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    async (req, reply) => {
      const { id } = req.params as { id: string };

      try {
        const calculation = await db
          .select()
          .from(carbonCalculations)
          .where(and(eq(carbonCalculations.id, id), calculationScope()))
          .get();

        if (!calculation) {
          return reply
            .status(404)
            .send({ error: "Carbon calculation not found" });
        }

        const legs = await db
          .select()
          .from(carbonCalculationLegs)
          .where(eq(carbonCalculationLegs.calculationId, id))
          .orderBy(carbonCalculationLegs.legOrder);

        return reply.send({
          ...calculation,
          legs,
        });
      } catch (err: unknown) {
        req.log.error(err);
        return reply.status(500).send({
          error: "Database error",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    },
  );

  // POST /api/carbon/calculate - Execute GLEC v3 calculation and save
  fastify.post(
    "/calculate",
    {
      schema: {
        tags: [...CARBON_TAG],
        summary:
          "Execute and persist a multi-leg GLEC v3 Scope 3 emissions calculation",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    async (req, reply) => {
      const body = req.body as {
        entityType?: "SHIPMENT" | "QUOTE" | "SIMULATION";
        entityId?: string;
        referenceCode?: string;
        originCity: string;
        destinationCity: string;
        legs: LegCalculationInput[];
      };

      if (!body || !body.legs || body.legs.length === 0) {
        return reply.status(400).send({
          error: "At least one journey leg is required for calculation",
        });
      }

      // A calculation filed against a shipment must name one of the caller's
      // company's shipments.
      if (body.entityType === "SHIPMENT" && body.entityId) {
        const shipmentScope = scopeToTenantShipments(shipments.id);
        if (shipmentScope) {
          const [owned] = await db
            .select({ id: shipments.id })
            .from(shipments)
            .where(and(eq(shipments.id, body.entityId), shipmentScope))
            .limit(1);
          if (!owned) {
            return reply.status(404).send({ error: "Shipment not found" });
          }
        }
      }

      try {
        const journey = GlecCalculatorService.calculateJourney(body.legs);
        const calculationId = uuidv4();
        const referenceCode =
          body.referenceCode || `CALC-${Date.now().toString().slice(-6)}`;
        const entityType = body.entityType || "SIMULATION";

        await db.insert(carbonCalculations).values({
          id: calculationId,
          entityType,
          entityId: body.entityId || null,
          referenceCode,
          originCity: body.originCity || body.legs[0].originName,
          destinationCity:
            body.destinationCity ||
            body.legs[body.legs.length - 1].destinationName,
          totalWeightKg: body.legs[0].weightKg,
          totalDistanceKm: journey.totalDistanceKm,
          totalTco2eWtw: journey.totalTco2eWtw,
          totalTco2eTtw: journey.totalTco2eTtw,
          totalTco2eWtt: journey.totalTco2eWtt,
          carbonIntensityGco2ePerTkm: journey.carbonIntensityGco2ePerTkm,
          status: "CALCULATED",
        });

        for (const leg of journey.legs) {
          await db.insert(carbonCalculationLegs).values({
            id: uuidv4(),
            calculationId,
            legOrder: leg.legOrder,
            originName: leg.originName,
            destinationName: leg.destinationName,
            mode: leg.mode,
            distanceKm: leg.distanceKm,
            weightTonnes: leg.weightTonnes,
            emissionFactorWtw: leg.factors.wtw,
            emissionFactorTtw: leg.factors.ttw,
            emissionFactorWtt: leg.factors.wtt,
            legTco2eWtw: leg.legTco2eWtw,
            legTco2eTtw: leg.legTco2eTtw,
            legTco2eWtt: leg.legTco2eWtt,
          });
        }

        return reply.send({
          success: true,
          calculationId,
          referenceCode,
          journey,
        });
      } catch (err: unknown) {
        req.log.error(err);
        return reply.status(500).send({
          error: "Calculation Error",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    },
  );

  // POST /api/carbon/compare-green-route - Simulate sustainable alternative corridors
  fastify.post(
    "/compare-green-route",
    {
      schema: {
        tags: [...CARBON_TAG],
        summary:
          "Simulate lower-emission alternative multimodal transport corridors",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (req, reply) => {
      const body = req.body as { legs: LegCalculationInput[] };

      if (!body || !body.legs || body.legs.length === 0) {
        return reply
          .status(400)
          .send({ error: "Legs are required to compare green alternatives" });
      }

      try {
        const alternatives = GlecCalculatorService.generateGreenAlternatives(
          body.legs,
        );
        const base = GlecCalculatorService.calculateJourney(body.legs);

        return reply.send({
          success: true,
          baseJourney: base,
          alternatives,
        });
      } catch (err: unknown) {
        req.log.error(err);
        return reply.status(500).send({
          error: "Comparison Error",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    },
  );

  // GET /api/carbon/projects - List verified offset projects
  fastify.get(
    "/projects",
    {
      schema: {
        tags: [...CARBON_TAG],
        summary: "List active verified carbon offset projects",
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (req, reply) => {
      try {
        const projects = await db
          .select()
          .from(carbonOffsetProjects)
          .where(eq(carbonOffsetProjects.active, true));
        return reply.send(projects);
      } catch (err: unknown) {
        req.log.error(err);
        return reply.status(500).send({
          error: "Database error",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    },
  );

  // POST /api/carbon/offset - Purchase carbon credits and issue certificate
  fastify.post(
    "/offset",
    {
      schema: {
        tags: [...CARBON_TAG],
        summary:
          "Purchase verified carbon offset credits and issue a retirement certificate",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    async (req, reply) => {
      const body = req.body as {
        calculationId: string;
        projectId: string;
        beneficiaryName: string;
      };

      if (!body || !body.calculationId || !body.projectId) {
        return reply.status(400).send({
          error: "calculationId and projectId are required",
        });
      }

      if (!(await calculationVisible(body.calculationId))) {
        return reply
          .status(404)
          .send({ error: "Carbon calculation not found" });
      }

      try {
        const result = await CarbonOffsetService.processOffset({
          calculationId: body.calculationId,
          projectId: body.projectId,
          beneficiaryName: body.beneficiaryName || "Atlas Logistics Customer",
        });

        return reply.send({
          success: true,
          certificate: result,
        });
      } catch (err: unknown) {
        req.log.error(err);
        return reply.status(500).send({
          error: "Offset Processing Error",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    },
  );

  // GET /api/carbon/certificates - List all issued certificates
  fastify.get(
    "/certificates",
    {
      schema: {
        tags: [...CARBON_TAG],
        summary:
          "List all issued Scope 3 carbon offset retirement certificates",
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (req, reply) => {
      try {
        const certificates = await db
          .select()
          .from(carbonCertificates)
          .where(certificateScope())
          .orderBy(desc(carbonCertificates.issuedAt));
        return reply.send(certificates);
      } catch (err: unknown) {
        req.log.error(err);
        return reply.status(500).send({
          error: "Database error",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    },
  );

  // GET /api/carbon/certificates/:id/pdf - Stream PDF certificate
  fastify.get(
    "/certificates/:id/pdf",
    {
      schema: {
        tags: [...CARBON_TAG],
        summary:
          "Stream official PDF Scope 3 carbon offset retirement certificate",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    async (req, reply) => {
      const { id } = req.params as { id: string };

      try {
        const cert = await db
          .select()
          .from(carbonCertificates)
          .where(eq(carbonCertificates.id, id))
          .get();

        if (!cert || !(await calculationVisible(cert.calculationId))) {
          return reply.status(404).send({ error: "Certificate not found" });
        }

        const calculation = await db
          .select()
          .from(carbonCalculations)
          .where(eq(carbonCalculations.id, cert.calculationId))
          .get();

        const legs = calculation
          ? await db
              .select()
              .from(carbonCalculationLegs)
              .where(eq(carbonCalculationLegs.calculationId, calculation.id))
          : [];

        const pdfBuffer = await CarbonPdfService.generateCertificate({
          certificateNumber: cert.certificateNumber,
          beneficiaryName: cert.beneficiaryName,
          issuedAt: cert.issuedAt,
          referenceCode: calculation?.referenceCode || "N/A",
          originCity: calculation?.originCity || "Origin Port",
          destinationCity: calculation?.destinationCity || "Destination Port",
          totalWeightKg: calculation?.totalWeightKg || 0,
          totalDistanceKm: calculation?.totalDistanceKm || 0,
          totalTco2eWtw: calculation?.totalTco2eWtw || cert.offsetTco2e,
          totalTco2eTtw: calculation?.totalTco2eTtw || 0,
          totalTco2eWtt: calculation?.totalTco2eWtt || 0,
          carbonIntensityGco2ePerTkm:
            calculation?.carbonIntensityGco2ePerTkm || 0,
          projectName: cert.projectName,
          projectStandard: cert.projectStandard,
          amountPaidEur: cert.amountPaidEur,
          qrValidationUrl: cert.qrValidationUrl,
          legs: legs.map((l) => ({
            legOrder: l.legOrder,
            originName: l.originName,
            destinationName: l.destinationName,
            mode: l.mode,
            distanceKm: l.distanceKm,
            legTco2eWtw: l.legTco2eWtw,
          })),
        });

        return reply
          .header("Content-Type", "application/pdf")
          .header(
            "Content-Disposition",
            `inline; filename="Scope3_Carbon_Certificate_${cert.certificateNumber}.pdf"`,
          )
          .send(pdfBuffer);
      } catch (err: unknown) {
        req.log.error(err);
        return reply.status(500).send({
          error: "PDF Generation Error",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    },
  );
};
