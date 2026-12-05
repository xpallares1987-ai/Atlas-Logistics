/**
 * @file carbon-insetting-glec.routes.ts
 * @description Fastify REST API routes for GLEC Framework v3.0 / ISO 14083 Multimodal Scope 3 Carbon Emissions,
 * Low-Carbon Alternative Fuel Insetting (HVO100, SAF, Bio-LNG), and Smart Freight Centre Book-and-Claim Certificate Issuance.
 * @module @atlas/api/modules/carbon/carbon-insetting-glec-routes
 * @see {@link docs/adr/0055-autonomous-multimodal-carbon-insetting-glec-engine.md}
 */

import { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { db } from "../../db/index.js";
import { carbonCalculations } from "../../db/schema/carbon_emissions.js";
import {
  calculateMultimodalJourneyEmissions,
  evaluateCarbonInsetting,
  issueInsettingRetirementCertificate,
  type TransportJourneyLeg,
  type InsettingAlternativeFuel,
  type InsettingEvaluationResult,
  type MultimodalJourneyEvaluation,
} from "../../scm/engines/carbon-insetting-glec.engine.js";
import {
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  buildErrorResponses,
  getErrorMessage,
} from "../../routes/openapi.schemas.js";
import { engineEvaluationService } from "../../services/engine-evaluation.service.js";

/**
 * Best-effort normalized sync into `carbon_calculations` for GLEC v3 journey/certificate runs.
 * Silently skips if SQLite table is absent in isolated DB-less route tests.
 */
async function syncCarbonCalculation(params: {
  evaluation: MultimodalJourneyEvaluation;
  shipmentId?: string | null;
  certificateNumber?: string | null;
}): Promise<string | null> {
  try {
    const { evaluation, shipmentId, certificateNumber } = params;
    const calcId = `cc_${evaluation.journeyReference.replace(/[^A-Za-z0-9_-]/g, "_")}`;
    const firstLeg = evaluation.legs[0];
    const lastLeg = evaluation.legs[evaluation.legs.length - 1];
    const totalWeightKg = evaluation.totalCargoWeightTonnes * 1000;
    const totalWtwT = Number(
      (evaluation.aggregateBaselineEmissionsKgCo2e.wtwKgCo2e / 1000).toFixed(4),
    );
    const totalTtwT = Number(
      (evaluation.aggregateBaselineEmissionsKgCo2e.ttwKgCo2e / 1000).toFixed(4),
    );
    const totalWttT = Number(
      (evaluation.aggregateBaselineEmissionsKgCo2e.wttKgCo2e / 1000).toFixed(4),
    );
    const intensity =
      evaluation.totalTonneKilometers > 0
        ? Number(
            (
              (evaluation.aggregateBaselineEmissionsKgCo2e.wtwKgCo2e * 1000) /
              evaluation.totalTonneKilometers
            ).toFixed(2),
          )
        : 0;
    const nowIso = new Date().toISOString();

    await db
      .insert(carbonCalculations)
      .values({
        id: calcId,
        entityType: shipmentId ? "SHIPMENT" : "SIMULATION",
        entityId: shipmentId ?? null,
        referenceCode: evaluation.journeyReference,
        originCity: firstLeg?.originName ?? "ORIGIN",
        destinationCity: lastLeg?.destinationName ?? "DESTINATION",
        totalWeightKg,
        totalDistanceKm: evaluation.totalDistanceKm,
        totalTco2eWtw: totalWtwT,
        totalTco2eTtw: totalTtwT,
        totalTco2eWtt: totalWttT,
        carbonIntensityGco2ePerTkm: intensity,
        status: certificateNumber ? "OFFSET_COMPLETED" : "CALCULATED",
        certificateNumber: certificateNumber ?? null,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .onConflictDoUpdate({
        target: carbonCalculations.id,
        set: {
          totalWeightKg,
          totalDistanceKm: evaluation.totalDistanceKm,
          totalTco2eWtw: totalWtwT,
          totalTco2eTtw: totalTtwT,
          totalTco2eWtt: totalWttT,
          carbonIntensityGco2ePerTkm: intensity,
          status: certificateNumber ? "OFFSET_COMPLETED" : "CALCULATED",
          certificateNumber: certificateNumber ?? null,
          updatedAt: nowIso,
        },
      });
    return calcId;
  } catch {
    return null;
  }
}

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
  shipmentId: z.string().optional(),
  dryRun: z.boolean().optional(),
  journeyReference: z.string().min(1),
  legs: z.array(TransportJourneyLegSchema).min(1),
});

const EvaluateInsettingRequestSchema = z.object({
  shipmentId: z.string().optional(),
  dryRun: z.boolean().optional(),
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
  shipmentId: z.string().optional(),
  dryRun: z.boolean().optional(),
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
        summary: "Verify GLEC v3 / ISO 14083 Carbon Insetting Engine readiness",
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
        summary: "Calculate multimodal Scope 3 emissions under GLEC v3",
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
        const { shipmentId, dryRun } = parsed.data;
        const evaluation = calculateMultimodalJourneyEmissions(
          parsed.data.journeyReference,
          parsed.data.legs as TransportJourneyLeg[],
        );
        const syncedCalcId = dryRun
          ? null
          : await syncCarbonCalculation({ evaluation, shipmentId });
        const persistence = await engineEvaluationService.tryRecordEvaluation({
          shipmentId,
          dryRun,
          engineDomain: "CARBON_INSETTING_GLEC",
          engineAction: "calculate-journey",
          referenceCode: evaluation.journeyReference,
          status: "EVALUATED",
          linkedEntityTable: syncedCalcId ? "carbon_calculations" : null,
          linkedEntityId: syncedCalcId,
          inputPayload: parsed.data as unknown as Record<string, unknown>,
          resultPayload: evaluation as unknown as Record<string, unknown>,
        });
        return reply.code(200).send({
          ...evaluation,
          _persistence: persistence,
        });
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
        summary:
          "Evaluate biofuel insetting volume and avoided Scope 3 emissions",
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
        const { shipmentId, dryRun } = parsed.data;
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

        const syncedCalcId = dryRun
          ? null
          : await syncCarbonCalculation({
              evaluation: journeyEvaluation,
              shipmentId,
            });
        const persistence = await engineEvaluationService.tryRecordEvaluation({
          shipmentId,
          dryRun,
          engineDomain: "CARBON_INSETTING_GLEC",
          engineAction: "evaluate-insetting",
          referenceCode: parsed.data.journeyReference,
          status: "EVALUATED",
          linkedEntityTable: syncedCalcId ? "carbon_calculations" : null,
          linkedEntityId: syncedCalcId,
          inputPayload: parsed.data as unknown as Record<string, unknown>,
          resultPayload: insettingResult as unknown as Record<string, unknown>,
        });

        return reply.code(200).send({
          ...insettingResult,
          _persistence: persistence,
        });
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
        summary:
          "Retire carbon insetting credits and issue SFC Book-and-Claim certificate",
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
        const { shipmentId, dryRun } = parsed.data;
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

        const syncedCalcId = dryRun
          ? null
          : await syncCarbonCalculation({
              evaluation: journeyEvaluation,
              shipmentId,
              certificateNumber: certificate.certificateId,
            });
        const persistence = await engineEvaluationService.tryRecordEvaluation({
          shipmentId,
          dryRun,
          engineDomain: "CARBON_INSETTING_GLEC",
          engineAction: "retire-certificate",
          referenceCode: certificate.certificateId,
          status: "APPROVED",
          xmlEnvelope: certificate.xmlAttestationEnvelope,
          auditSealSha256: certificate.sha256AuditSeal,
          linkedEntityTable: syncedCalcId ? "carbon_calculations" : null,
          linkedEntityId: syncedCalcId,
          publishOutboxEvent: true,
          inputPayload: parsed.data as unknown as Record<string, unknown>,
          resultPayload: certificate as unknown as Record<string, unknown>,
        });

        return reply.code(200).send({
          ...certificate,
          _persistence: persistence,
        });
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
