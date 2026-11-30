/**
 * @file carbon-insetting-glec.routes.ts
 * @description Fastify REST API routes for GLEC Framework v3.0 / ISO 14083 Multimodal Scope 3 Carbon Emissions,
 * Low-Carbon Alternative Fuel Insetting (HVO100, SAF, Bio-LNG), and Smart Freight Centre Book-and-Claim Certificate Issuance.
 * @module @atlas/api/modules/carbon/carbon-insetting-glec-routes
 * @see {@link docs/adr/0055-autonomous-multimodal-carbon-insetting-glec-engine.md}
 */

import { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import {
  calculateMultimodalJourneyEmissions,
  evaluateCarbonInsetting,
  issueInsettingRetirementCertificate,
  type TransportJourneyLeg,
  type InsettingAlternativeFuel,
  type InsettingEvaluationResult,
} from "../../scm/engines/carbon-insetting-glec.engine.js";
import {
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  buildErrorResponses,
  getErrorMessage,
} from "../../routes/openapi.schemas.js";

const GLEC_CARBON_INSETTING_TAG = [
  "Scope 3 Carbon Insetting & GLEC Framework Engine",
];

// ============================================================================
// 1. ZOD VALIDATION SCHEMAS
// ============================================================================

const TransportJourneyLegSchema = z.object({
  legId: z.string().min(1),
  originName: z.string().min(1),
  destinationName: z.string().min(1),
  mode: z.enum([
    "ROAD_HEAVY_DUTY",
    "RAIL_FREIGHT",
    "OCEAN_CONTAINER",
    "AIR_CARGO",
    "INLAND_WATERWAY",
  ]),
  distanceKm: z.number().positive(),
  cargoWeightTonnes: z.number().positive(),
  emptyRunningFactor: z.number().min(1.0).max(2.0).optional().default(1.0),
  capacityUtilizationFactor: z
    .number()
    .min(0.2)
    .max(1.0)
    .optional()
    .default(0.8),
});

const CalculateJourneyRequestSchema = z.object({
  journeyReference: z.string().min(1),
  legs: z.array(TransportJourneyLegSchema).min(1),
});

const EvaluateInsettingRequestSchema = z.object({
  journeyReference: z.string().min(1),
  legs: z.array(TransportJourneyLegSchema).min(1),
  alternativeFuel: z.enum([
    "HVO100_BIODIESEL",
    "SUSTAINABLE_AVIATION_FUEL_HEFA",
    "BIO_LNG_LIQUEFIED_BIOMETHANE",
    "E_METHANOL_GREEN",
    "ZERO_CARBON_PPA_ELECTRICITY",
  ]),
  insettingBlendPercentage: z.number().min(0).max(100),
  certifiedBiofuelGhgIntensityGco2ePerMj: z.number().nonnegative().optional(),
  biofuelUnitPricePerLiterOrKg: z.number().nonnegative().optional(),
});

const IssueCertificateRequestSchema = z.object({
  beneficiaryCompany: z.string().min(1),
  shipmentOrHblReference: z.string().min(1),
  journeyReference: z.string().min(1),
  legs: z.array(TransportJourneyLegSchema).min(1),
  alternativeFuel: z.enum([
    "HVO100_BIODIESEL",
    "SUSTAINABLE_AVIATION_FUEL_HEFA",
    "BIO_LNG_LIQUEFIED_BIOMETHANE",
    "E_METHANOL_GREEN",
    "ZERO_CARBON_PPA_ELECTRICITY",
  ]),
  insettingBlendPercentage: z.number().min(1).max(100),
  proofOfSustainabilityNumber: z.string().optional(),
  feedstockType: z.string().optional(),
  originCountry: z.string().optional(),
});

// ============================================================================
// 2. FASTIFY PLUGIN IMPLEMENTATION
// ============================================================================

export const carbonInsettingGlecRoutes: FastifyPluginAsync = async (
  fastify,
) => {
  /**
   * GET /api/carbon/insetting/health
   * Verifies health and operational status of the GLEC Carbon Insetting Engine.
   */
  fastify.get(
    "/health",
    {
      schema: {
        description:
          "Verify readiness of the sovereign GLEC v3 / ISO 14083 Insetting Engine.",
        tags: GLEC_CARBON_INSETTING_TAG,
        response: {
          200: {
            type: "object",
            properties: {
              status: { type: "string" },
              engine: { type: "string" },
              standards: {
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
        engine: "Atlas Multimodal Carbon Insetting & Scope 3 GLEC v3.0 Engine",
        standards: [
          "ISO 14083:2023 (GHG quantification and reporting of transport chains)",
          "GLEC Framework v3.0 (Smart Freight Centre)",
          "SFC Book-and-Claim Accounting Framework",
          "EU RED II / ISCC EU Sustainability Criteria",
        ],
      });
    },
  );

  /**
   * POST /api/carbon/insetting/calculate-journey
   * Computes baseline WTW/WTT/TTW Scope 3 emissions across multimodal journey legs.
   */
  fastify.post(
    "/calculate-journey",
    {
      schema: {
        description:
          "Computes WTW, WTT, and TTW emissions for multimodal transport legs under GLEC v3.",
        tags: GLEC_CARBON_INSETTING_TAG,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 500]),
        },
      },
    },
    async (request, reply) => {
      const parsed = CalculateJourneyRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: "INVALID_JOURNEY_PAYLOAD",
          details: parsed.error.issues,
        });
      }

      try {
        const evaluation = calculateMultimodalJourneyEmissions(
          parsed.data.journeyReference,
          parsed.data.legs as TransportJourneyLeg[],
        );
        return reply.code(200).send(evaluation);
      } catch (err) {
        return reply.code(500).send({
          error: "JOURNEY_EMISSIONS_CALCULATION_FAILED",
          message: getErrorMessage(err),
        });
      }
    },
  );

  /**
   * POST /api/carbon/insetting/evaluate-insetting
   * Evaluates low-carbon fuel insetting (HVO100, SAF, Bio-LNG) volume requirements and net avoided GHG.
   */
  fastify.post(
    "/evaluate-insetting",
    {
      schema: {
        description:
          "Evaluates biofuel insetting substitution, volumetric requirement, and avoided Scope 3 emissions.",
        tags: GLEC_CARBON_INSETTING_TAG,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 500]),
        },
      },
    },
    async (request, reply) => {
      const parsed = EvaluateInsettingRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: "INVALID_INSETTING_REQUEST",
          details: parsed.error.issues,
        });
      }

      try {
        const journeyEvaluation = calculateMultimodalJourneyEmissions(
          parsed.data.journeyReference,
          parsed.data.legs as TransportJourneyLeg[],
        );

        const insettingResult = evaluateCarbonInsetting({
          journeyEvaluation,
          alternativeFuel: parsed.data
            .alternativeFuel as InsettingAlternativeFuel,
          insettingBlendPercentage: parsed.data.insettingBlendPercentage,
          certifiedBiofuelGhgIntensityGco2ePerMj:
            parsed.data.certifiedBiofuelGhgIntensityGco2ePerMj,
          biofuelUnitPricePerLiterOrKg:
            parsed.data.biofuelUnitPricePerLiterOrKg,
        });

        return reply.code(200).send(insettingResult);
      } catch (err) {
        return reply.code(500).send({
          error: "INSETTING_EVALUATION_FAILED",
          message: getErrorMessage(err),
        });
      }
    },
  );

  /**
   * POST /api/carbon/insetting/retire-certificate
   * Issues and cryptographically seals an SFC Book-and-Claim Scope 3 Retirement Certificate.
   */
  fastify.post(
    "/retire-certificate",
    {
      schema: {
        description:
          "Retires insetting credits and issues cryptographically sealed Scope 3 certificate with XML envelope.",
        tags: GLEC_CARBON_INSETTING_TAG,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 500]),
        },
      },
    },
    async (request, reply) => {
      const parsed = IssueCertificateRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: "INVALID_CERTIFICATE_REQUEST",
          details: parsed.error.issues,
        });
      }

      try {
        const journeyEvaluation = calculateMultimodalJourneyEmissions(
          parsed.data.journeyReference,
          parsed.data.legs as TransportJourneyLeg[],
        );

        const insettingResult: InsettingEvaluationResult =
          evaluateCarbonInsetting({
            journeyEvaluation,
            alternativeFuel: parsed.data
              .alternativeFuel as InsettingAlternativeFuel,
            insettingBlendPercentage: parsed.data.insettingBlendPercentage,
          });

        const certificate = issueInsettingRetirementCertificate({
          beneficiaryCompany: parsed.data.beneficiaryCompany,
          shipmentOrHblReference: parsed.data.shipmentOrHblReference,
          insettingResult,
          proofOfSustainabilityNumber: parsed.data.proofOfSustainabilityNumber,
          feedstockType: parsed.data.feedstockType,
          originCountry: parsed.data.originCountry,
        });

        return reply.code(200).send(certificate);
      } catch (err) {
        return reply.code(500).send({
          error: "CERTIFICATE_ISSUANCE_FAILED",
          message: getErrorMessage(err),
        });
      }
    },
  );
};

export default carbonInsettingGlecRoutes;
