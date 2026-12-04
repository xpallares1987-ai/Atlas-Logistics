/**
 * @file ftz-optimizer.routes.ts
 * @description Fastify REST API routes for Autonomous Multimodal Free-Trade-Zone (FTZ) Inventory & Inverted Tariff Optimizer,
 * statutory status tracking (PF, NPF, D, ZR under 19 CFR Part 146 / UCC Arts 240-249),
 * BOM inverted tariff arbitrage, scrap yield exemption, and weekly entry MPF savings (19 U.S.C. § 1484).
 * @module @atlas/api/modules/customs/ftz-optimizer-routes
 * @see {@link docs/adr/0054-autonomous-multimodal-ftz-inventory-and-inverted-tariff-optimizer.md}
 */

import { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import {
  evaluateInvertedTariffArbitrage,
  calculateWeeklyEntryMpfSavings,
  synthesizeFtzOptimizationDossier,
  type FinishedGoodBom,
  type WeeklyEntryMpfInput,
  type FtzDossierParams,
} from "../../scm/engines/ftz-inventory-tariff-optimizer.engine.js";
import {
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  buildErrorResponses,
  getErrorMessage,
} from "../../routes/openapi.schemas.js";
import { engineEvaluationService } from "../../services/engine-evaluation.service.js";

const FTZ_OPTIMIZER_TAG = [
  "Free-Trade Zone (FTZ) Inventory & Inverted Tariff Optimizer",
];

// ============================================================================
// 1. ZOD SCHEMAS FOR ROUTE VALIDATION
// ============================================================================

const BomComponentItemSchema = z.object({
  componentId: z.string().min(1),
  description: z.string().min(1),
  hsCode: z.string().min(4),
  quantityRequired: z.number().positive(),
  unitCost: z.number().nonnegative(),
  currency: z.string().default("USD"),
  componentDutyRatePercentage: z.number().nonnegative(),
  customsStatus: z.enum([
    "PRIVILEGED_FOREIGN",
    "NON_PRIVILEGED_FOREIGN",
    "DOMESTIC",
    "ZONE_RESTRICTED",
  ]),
  privilegedLockedDutyRatePercentage: z.number().nonnegative().optional(),
  scrapRatePercentage: z.number().nonnegative().default(0),
  originCountry: z.string().min(2),
});

const FinishedGoodBomSchema = z.object({
  shipmentId: z.string().optional(),
  dryRun: z.boolean().optional(),
  productId: z.string().min(1),
  productName: z.string().min(1),
  hsCode: z.string().min(4),
  finishedProductDutyRatePercentage: z.number().nonnegative(),
  productionBatchUnits: z.number().positive(),
  components: z.array(BomComponentItemSchema).min(1),
  directExportPercentage: z.number().min(0).max(100).default(0),
  domesticConsumptionPercentage: z.number().min(0).max(100).default(100),
  averageInventoryDwellDays: z.number().nonnegative().default(30),
  annualWaccPercentage: z.number().nonnegative().default(6.5),
});

const WeeklyEntryMpfSchema = z.object({
  shipmentId: z.string().optional(),
  dryRun: z.boolean().optional(),
  annualShipmentCount: z.number().positive(),
  averageShipmentValue: z.number().nonnegative(),
  mpfAdValoremRatePercentage: z.number().nonnegative().default(0.3464),
  mpfMinPerEntry: z.number().nonnegative().default(31.67),
  mpfMaxPerEntry: z.number().nonnegative().default(614.35),
  customsBrokerFilingFeePerEntry: z.number().nonnegative().default(125.0),
});

const FtzDossierRequestSchema = z.object({
  shipmentId: z.string().optional(),
  dryRun: z.boolean().optional(),
  companyName: z.string().min(1),
  ftzZoneNumber: z.string().min(1),
  customsAuthorityCode: z.enum(["US_CBP", "EU_CUSTOMS"]).default("US_CBP"),
  authorizedOfficer: z.string().min(1),
  dossierReference: z.string().min(1),
  bom: FinishedGoodBomSchema.optional(),
  mpfInput: WeeklyEntryMpfSchema.optional(),
});

// ============================================================================
// 2. FASTIFY PLUGIN IMPLEMENTATION
// ============================================================================

export const ftzOptimizerRoutes: FastifyPluginAsync = async (fastify) => {
  /**
   * GET /api/customs/ftz/health
   * Verifies health and operational status of the FTZ Optimizer Engine.
   */
  fastify.get(
    "/health",
    {
      schema: {
        description:
          "Verify operational readiness of the sovereign FTZ Optimizer Engine.",
        tags: FTZ_OPTIMIZER_TAG,
        response: {
          200: {
            type: "object",
            properties: {
              status: { type: "string" },
              engine: { type: "string" },
              statutoryFrameworks: {
                type: "array",
                items: { type: "string" },
              },
            },
            additionalProperties: true,
          },
          ...buildErrorResponses([500]),
        },
      },
    },
    async (_request, reply) => {
      return reply.code(200).send({
        status: "OPERATIONAL",
        engine:
          "Atlas Sovereign FTZ Inventory & Inverted Tariff Optimizer v1.0.0",
        statutoryFrameworks: [
          "19 CFR Part 146 (US Foreign-Trade Zones)",
          "19 U.S.C. § 1484 (Consolidated Weekly Entries)",
          "Regulation (EU) No 952/2013 (UCC Arts 240-249 Free Zones)",
        ],
      });
    },
  );

  /**
   * POST /api/customs/ftz/evaluate-bom
   * Evaluates Bill-of-Materials inverted tariff arbitrage, scrap yield elimination, and PF/NPF elections.
   */
  fastify.post(
    "/evaluate-bom",
    {
      schema: {
        description:
          "Evaluates BOM components for inverted tariff relief, scrap elimination, and optimal PF/NPF election.",
        tags: FTZ_OPTIMIZER_TAG,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 500]),
        },
      },
    },
    async (request, reply) => {
      const parsed = FinishedGoodBomSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: "INVALID_BOM_PAYLOAD",
          details: parsed.error.issues,
        });
      }

      try {
        const { shipmentId, dryRun, ...bomPayload } = parsed.data;
        const evaluation = evaluateInvertedTariffArbitrage(
          bomPayload as FinishedGoodBom,
        );
        const persistence = await engineEvaluationService.tryRecordEvaluation({
          shipmentId,
          dryRun,
          engineDomain: "FTZ_OPTIMIZER",
          engineAction: "evaluate-bom",
          referenceCode: evaluation.productId,
          status: "EVALUATED",
          inputPayload: parsed.data as unknown as Record<string, unknown>,
          resultPayload: evaluation as unknown as Record<string, unknown>,
        });
        return reply.code(200).send({
          ...evaluation,
          _persistence: persistence,
        });
      } catch (err) {
        return reply.code(500).send({
          error: "FTZ_BOM_EVALUATION_FAILED",
          message: getErrorMessage(err),
        });
      }
    },
  );

  /**
   * POST /api/customs/ftz/weekly-entry-savings
   * Calculates Merchandise Processing Fee (MPF) and customs brokerage savings under weekly entry procedure.
   */
  fastify.post(
    "/weekly-entry-savings",
    {
      schema: {
        description:
          "Calculates statutory MPF and brokerage consolidation savings for weekly entry filings (19 U.S.C. § 1484).",
        tags: FTZ_OPTIMIZER_TAG,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 500]),
        },
      },
    },
    async (request, reply) => {
      const parsed = WeeklyEntryMpfSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: "INVALID_MPF_INPUT",
          details: parsed.error.issues,
        });
      }

      try {
        const { shipmentId, dryRun, ...mpfPayload } = parsed.data;
        const result = calculateWeeklyEntryMpfSavings(
          mpfPayload as WeeklyEntryMpfInput,
        );
        const persistence = await engineEvaluationService.tryRecordEvaluation({
          shipmentId,
          dryRun,
          engineDomain: "FTZ_OPTIMIZER",
          engineAction: "weekly-entry-savings",
          referenceCode: `MPF-${result.annualShipmentCount}`,
          status: "EVALUATED",
          inputPayload: parsed.data as unknown as Record<string, unknown>,
          resultPayload: result as unknown as Record<string, unknown>,
        });
        return reply.code(200).send({
          ...result,
          _persistence: persistence,
        });
      } catch (err) {
        return reply.code(500).send({
          error: "MPF_CALCULATION_FAILED",
          message: getErrorMessage(err),
        });
      }
    },
  );

  /**
   * POST /api/customs/ftz/dossier
   * Synthesizes a formal CBP Form 214 / UCC Free Zone XML compliance dossier.
   */
  fastify.post(
    "/dossier",
    {
      schema: {
        description:
          "Synthesizes formal XML audit envelope and regulatory compliance dossier for FTZ operations.",
        tags: FTZ_OPTIMIZER_TAG,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 500]),
        },
      },
    },
    async (request, reply) => {
      const parsed = FtzDossierRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: "INVALID_DOSSIER_REQUEST",
          details: parsed.error.issues,
        });
      }

      try {
        const { shipmentId, dryRun, bom, mpfInput, ...meta } = parsed.data;
        const bomEvaluation = bom
          ? evaluateInvertedTariffArbitrage(bom as FinishedGoodBom)
          : undefined;
        const mpfResult = mpfInput
          ? calculateWeeklyEntryMpfSavings(mpfInput as WeeklyEntryMpfInput)
          : undefined;

        const dossierParams: FtzDossierParams = {
          ...meta,
          bomEvaluation,
          mpfResult,
        };

        const dossier = synthesizeFtzOptimizationDossier(dossierParams);
        const persistence = await engineEvaluationService.tryRecordEvaluation({
          shipmentId,
          dryRun,
          engineDomain: "FTZ_OPTIMIZER",
          engineAction: "dossier",
          referenceCode: dossier.dossierReference,
          status: "DRAFT_DOSSIER",
          inputPayload: parsed.data as unknown as Record<string, unknown>,
          resultPayload: dossier as unknown as Record<string, unknown>,
          xmlEnvelope: dossier.xmlDeclarationEnvelope,
          auditSealSha256: dossier.auditTrailHash,
          publishOutboxEvent: true,
        });
        return reply.code(200).send({
          ...dossier,
          _persistence: persistence,
        });
      } catch (err) {
        return reply.code(500).send({
          error: "DOSSIER_SYNTHESIS_FAILED",
          message: getErrorMessage(err),
        });
      }
    },
  );
};

export default ftzOptimizerRoutes;
