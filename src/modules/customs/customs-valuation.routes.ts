/**
 * @file customs-valuation.routes.ts
 * @description Fastify REST API routes for WTO Customs Valuation Agreement (Articles 1–7),
 * Article 8 statutory additions/deductions (assists, royalties, commissions, freight/insurance),
 * and OECD Transfer Pricing year-end true-up reconciliation across historical customs entry declarations.
 * @module @atlas/api/modules/customs/valuation-routes
 * @see {@link docs/adr/0052-autonomous-customs-valuation-and-transfer-pricing-reconciler.md}
 */

import { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import {
  evaluateCustomsValuation,
  reconcileTransferPricingTrueUp,
  generateValuationDossier,
  type CustomsValuationInput,
  type TransferPricingTrueUpInput,
  type ValuationDossierParams,
} from "../../scm/engines/customs-valuation-transfer-pricing.engine.js";
import {
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  buildErrorResponses,
  getErrorMessage,
} from "../../routes/openapi.schemas.js";
import { engineEvaluationService } from "../../services/engine-evaluation.service.js";

const CUSTOMS_VALUATION_TAG = [
  "WTO Customs Valuation & Transfer Pricing Reconciler",
];

// ============================================================================
// 1. ZOD VALIDATION SCHEMAS
// ============================================================================

const RelationshipTestSchema = z.object({
  arePartiesRelated: z.boolean(),
  relationshipType: z
    .enum([
      "AFFILIATED_CORPORATION",
      "COMMON_PARENT",
      "OFFICER_DIRECTOR",
      "LEGALLY_RECOGNIZED_PARTNERSHIP",
      "DIRECT_OR_INDIRECT_CONTROL",
      "NONE",
    ])
    .optional(),
  priceInfluencedByRelationship: z.boolean(),
  circumstancesOfSaleExamined: z.boolean().optional(),
  testValueComparison: z
    .object({
      passesTestValue: z.boolean(),
      testValueReference: z.string().optional(),
      benchmarkCustomsValue: z.number().optional(),
      variancePercentage: z.number().optional(),
    })
    .optional(),
});

const AssistItemSchema = z.object({
  assistType: z.enum([
    "TOOLS_DIES_MOLDS",
    "MATERIALS_COMPONENTS",
    "ENGINEERING_RND_OUTSIDE_IMPORT_COUNTRY",
    "PRODUCTION_CONSUMABLES",
  ]),
  description: z.string().min(1),
  totalCostOrValue: z.number().nonnegative(),
  allocationMethod: z.enum([
    "DIRECT_SHIPMENT",
    "TOTAL_UNITS_PRODUCED",
    "VALUE_PRORATION",
  ]),
  totalProducedUnits: z.number().positive().optional(),
  shipmentUnits: z.number().positive().optional(),
  allocatedAmount: z.number().nonnegative().optional(),
});

const Article8AdditionsSchema = z.object({
  sellingCommissionsAndBrokerage: z.number().nonnegative().optional(),
  containersAndPackingCosts: z.number().nonnegative().optional(),
  assists: z.array(AssistItemSchema).optional(),
  royaltiesAndLicenseFees: z.number().nonnegative().optional(),
  subsequentResaleProceeds: z.number().nonnegative().optional(),
  internationalFreightToPortOfImport: z.number().nonnegative().optional(),
  internationalInsurance: z.number().nonnegative().optional(),
  portLoadingHandlingCharges: z.number().nonnegative().optional(),
});

const Article8DeductionsSchema = z.object({
  domesticTransportAfterImportation: z.number().nonnegative().optional(),
  constructionAssemblyErectionAfterImport: z.number().nonnegative().optional(),
  dutiesAndTaxesPaidInImportCountry: z.number().nonnegative().optional(),
  buyingCommissions: z.number().nonnegative().optional(),
});

const SecondaryValuationInputSchema = z.object({
  identicalGoodsUnitValue: z.number().nonnegative().optional(),
  identicalGoodsUnits: z.number().positive().optional(),
  similarGoodsUnitValue: z.number().nonnegative().optional(),
  similarGoodsUnits: z.number().positive().optional(),
  deductiveUnitResalePrice: z.number().nonnegative().optional(),
  deductiveQuantitySold: z.number().positive().optional(),
  deductiveCommissionsOrProfitGeneralExpenses: z
    .number()
    .nonnegative()
    .optional(),
  deductiveDomesticFreightAndInsurance: z.number().nonnegative().optional(),
  deductiveCustomsDutiesAndTaxes: z.number().nonnegative().optional(),
  computedMaterialsAndFabricationCosts: z.number().nonnegative().optional(),
  computedProfitAndGeneralExpenses: z.number().nonnegative().optional(),
  computedFreightInsuranceAssists: z.number().nonnegative().optional(),
  fallbackReasonableDescription: z.string().optional(),
  fallbackEstimatedCustomsValue: z.number().nonnegative().optional(),
  reverseArticles5And6Requested: z.boolean().optional(),
});

const EvaluateValuationRequestSchema = z.object({
  shipmentId: z.string().optional(),
  dryRun: z.boolean().optional(),
  declarationReference: z.string().min(1),
  importingCountry: z.string().min(2),
  valuationBasis: z.enum(["CIF", "FOB"]).default("CIF"),
  invoicePrice: z.number().nonnegative(),
  currency: z.string().default("EUR"),
  exchangeRateToLocal: z.number().positive().default(1.0),
  goodsDescription: z.string().min(1),
  hsCode: z.string().min(4),
  statutoryDutyRatePercentage: z.number().min(0).max(100),
  relationshipTest: RelationshipTestSchema,
  article8Additions: Article8AdditionsSchema.optional(),
  article8Deductions: Article8DeductionsSchema.optional(),
  secondaryValuationData: SecondaryValuationInputSchema.optional(),
});

const HistoricalDeclarationSchema = z.object({
  entryNumber: z.string().min(1),
  entryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  originalDeclaredCustomsValue: z.number().positive(),
  originalDutyPaid: z.number().nonnegative(),
  effectiveDutyRatePercentage: z.number().min(0).max(100),
  hsCode: z.string().min(4),
  currency: z.string().default("EUR"),
  quantityUnits: z.number().positive().optional(),
});

const ReconcileTpTrueUpRequestSchema = z.object({
  shipmentId: z.string().optional(),
  dryRun: z.boolean().optional(),
  fiscalYear: z.number().int().min(2000).max(2100),
  entityTaxId: z.string().min(1),
  entityName: z.string().min(1),
  counterpartyName: z.string().min(1),
  transferPricingMethod: z.enum([
    "TNMM",
    "COST_PLUS",
    "RESALE_PRICE",
    "CUP",
    "PROFIT_SPLIT",
  ]),
  targetOperatingMarginPercentage: z.number(),
  actualOperatingMarginPercentage: z.number(),
  intercompanyAdjustmentAmount: z.number(),
  adjustmentType: z.enum([
    "DOWNWARD_COMPENSATING_CREDIT",
    "UPWARD_COMPENSATING_DEBIT",
  ]),
  allocationStrategy: z
    .enum(["PRO_RATA_VALUE", "PRO_RATA_VOLUME", "EQUAL_WEIGHT"])
    .default("PRO_RATA_VALUE"),
  historicalDeclarations: z.array(HistoricalDeclarationSchema).min(1),
});

const GenerateDossierRequestSchema = z.object({
  shipmentId: z.string().optional(),
  dryRun: z.boolean().optional(),
  applicantCompany: z.string().min(1),
  authorizedOfficer: z.string().min(1),
  dossierReference: z.string().min(1),
  customsAuthorityCode: z.string().min(2),
  valuationInput: EvaluateValuationRequestSchema.optional(),
  tpTrueUpInput: ReconcileTpTrueUpRequestSchema.optional(),
});

// ============================================================================
// 2. ROUTE HANDLERS
// ============================================================================

export const customsValuationRoutes: FastifyPluginAsync = async (fastify) => {
  /**
   * GET /api/customs/valuation/status
   * Telemetry and regulatory framework support status
   */
  fastify.get(
    "/status",
    {
      schema: {
        tags: CUSTOMS_VALUATION_TAG,
        summary:
          "Customs Valuation & Transfer Pricing Reconciler Engine status",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([500]),
        },
      },
    },
    async (_request, reply) => {
      return reply.status(200).send({
        status: "OPERATIONAL",
        frameworks: [
          "WTO Customs Valuation Agreement (GATT 1994 Article VII)",
          "WCO Technical Committee on Customs Valuation (TCCV) Commentary 23.1",
          "OECD Transfer Pricing Guidelines for Multinational Enterprises",
          "Union Customs Code (UCC Regulation EU 952/2013 Arts 69-76)",
          "US 19 U.S.C. § 1401a / 19 CFR Part 152",
        ],
        supportedValuationMethods: [
          "ARTICLE_1_TRANSACTION_VALUE",
          "ARTICLE_2_IDENTICAL_GOODS",
          "ARTICLE_3_SIMILAR_GOODS",
          "ARTICLE_5_DEDUCTIVE_VALUE",
          "ARTICLE_6_COMPUTED_VALUE",
          "ARTICLE_7_FALLBACK_RESIDUAL",
        ],
        transferPricingStrategies: [
          "PRO_RATA_VALUE",
          "PRO_RATA_VOLUME",
          "EQUAL_WEIGHT",
        ],
      });
    },
  );

  /**
   * POST /api/customs/valuation/evaluate
   * Evaluates WTO Valuation method (Articles 1-7) & applies Article 8 additions/deductions
   */
  fastify.post(
    "/evaluate",
    {
      schema: {
        tags: CUSTOMS_VALUATION_TAG,
        summary:
          "Evaluate WTO Valuation hierarchy, assist allocation, and customs duty calculation",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 500]),
        },
      },
    },
    async (request, reply) => {
      const parse = EvaluateValuationRequestSchema.safeParse(request.body);
      if (!parse.success) {
        return reply.status(400).send({
          error: "INVALID_VALUATION_PAYLOAD",
          details: parse.error.issues,
        });
      }

      try {
        const { shipmentId, dryRun, ...valPayload } = parse.data;
        const result = evaluateCustomsValuation(
          valPayload as CustomsValuationInput,
        );
        const persistence = await engineEvaluationService.tryRecordEvaluation({
          shipmentId,
          dryRun,
          engineDomain: "CUSTOMS_VALUATION",
          engineAction: "evaluate",
          referenceCode: result.declarationReference,
          status: "EVALUATED",
          inputPayload: parse.data as unknown as Record<string, unknown>,
          resultPayload: result as unknown as Record<string, unknown>,
        });
        return reply.status(200).send({
          ...result,
          _persistence: persistence,
        });
      } catch (err: unknown) {
        request.log.error(err, "Failed to evaluate customs valuation");
        return reply.status(500).send({
          error: "CUSTOMS_VALUATION_EVALUATION_FAILED",
          message: getErrorMessage(err),
        });
      }
    },
  );

  /**
   * POST /api/customs/valuation/transfer-pricing-reconcile
   * Reconciles OECD year-end compensating adjustments across historical declarations
   */
  fastify.post(
    "/transfer-pricing-reconcile",
    {
      schema: {
        tags: CUSTOMS_VALUATION_TAG,
        summary:
          "Reconcile OECD transfer pricing true-ups across historical customs declarations",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 500]),
        },
      },
    },
    async (request, reply) => {
      const parse = ReconcileTpTrueUpRequestSchema.safeParse(request.body);
      if (!parse.success) {
        return reply.status(400).send({
          error: "INVALID_TP_RECONCILE_PAYLOAD",
          details: parse.error.issues,
        });
      }

      try {
        const { shipmentId, dryRun, ...tpPayload } = parse.data;
        const result = reconcileTransferPricingTrueUp(
          tpPayload as TransferPricingTrueUpInput,
        );
        const persistence = await engineEvaluationService.tryRecordEvaluation({
          shipmentId,
          dryRun,
          engineDomain: "CUSTOMS_VALUATION",
          engineAction: "transfer-pricing-reconcile",
          referenceCode: `TP-${result.fiscalYear}-${result.entityTaxId}`,
          status: "EVALUATED",
          inputPayload: parse.data as unknown as Record<string, unknown>,
          resultPayload: result as unknown as Record<string, unknown>,
        });
        return reply.status(200).send({
          ...result,
          _persistence: persistence,
        });
      } catch (err: unknown) {
        request.log.error(err, "Failed to reconcile transfer pricing true-up");
        return reply.status(500).send({
          error: "TRANSFER_PRICING_RECONCILIATION_FAILED",
          message: getErrorMessage(err),
        });
      }
    },
  );

  /**
   * POST /api/customs/valuation/generate-dossier
   * Synthesizes formal audit dossier and XML declaration envelope
   */
  fastify.post(
    "/generate-dossier",
    {
      schema: {
        tags: CUSTOMS_VALUATION_TAG,
        summary:
          "Synthesize formal regulatory audit dossier & XML envelope for customs submission",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 500]),
        },
      },
    },
    async (request, reply) => {
      const parse = GenerateDossierRequestSchema.safeParse(request.body);
      if (!parse.success) {
        return reply.status(400).send({
          error: "INVALID_GENERATE_DOSSIER_PAYLOAD",
          details: parse.error.issues,
        });
      }

      try {
        let valResult = undefined;
        let tpResult = undefined;

        if (parse.data.valuationInput) {
          valResult = evaluateCustomsValuation(
            parse.data.valuationInput as CustomsValuationInput,
          );
        }

        if (parse.data.tpTrueUpInput) {
          tpResult = reconcileTransferPricingTrueUp(
            parse.data.tpTrueUpInput as TransferPricingTrueUpInput,
          );
        }

        const dossierParams: ValuationDossierParams = {
          applicantCompany: parse.data.applicantCompany,
          authorizedOfficer: parse.data.authorizedOfficer,
          dossierReference: parse.data.dossierReference,
          customsAuthorityCode: parse.data.customsAuthorityCode,
          valuationResult: valResult,
          tpReconciliation: tpResult,
        };

        const dossier = generateValuationDossier(dossierParams);
        const persistence = await engineEvaluationService.tryRecordEvaluation({
          shipmentId: parse.data.shipmentId,
          dryRun: parse.data.dryRun,
          engineDomain: "CUSTOMS_VALUATION",
          engineAction: "generate-dossier",
          referenceCode: dossier.dossierReference,
          status: "DRAFT_DOSSIER",
          inputPayload: parse.data as unknown as Record<string, unknown>,
          resultPayload: dossier as unknown as Record<string, unknown>,
          xmlEnvelope: dossier.xmlDeclarationEnvelope,
          auditSealSha256: dossier.auditTrailHash,
          publishOutboxEvent: true,
        });
        return reply.status(200).send({
          ...dossier,
          _persistence: persistence,
        });
      } catch (err: unknown) {
        request.log.error(err, "Failed to generate valuation dossier");
        return reply.status(500).send({
          error: "VALUATION_DOSSIER_GENERATION_FAILED",
          message: getErrorMessage(err),
        });
      }
    },
  );
};

export default customsValuationRoutes;
