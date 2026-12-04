/**
 * @file mobility-package.routes.ts
 * @description Fastify OpenAPI routes for EU Mobility Package I Tachograph Driving/Rest Hours (EC 561/2006),
 * Cabotage 3-in-7 & 4-Day Cooling-Off Lockout (Reg 1072/2009), 8-Week Vehicle Return, IMI Posting & ERRU Audit (ADR 0078),
 * wired to hybrid SQLite WAL `engine_evaluations` persistence (ADR 0077) and Zod zero-any validation.
 * @module @atlas/modules/road-freight/mobility-package
 * @see {@link docs/adr/0078-autonomous-road-mobility-package-tachograph-cabotage-engine.md}
 */

import { FastifyInstance, FastifyPluginAsync } from "fastify";
import { z } from "zod";
import {
  MobilityPackageComplianceEngine,
  MOBILITY_PACKAGE_LIMITS,
  ERRU_SEVERITY_POINTS,
  MOBILITY_PRESET_SCENARIOS,
  type MobilityAuditInput,
  type CabotageCheckInput,
} from "../../scm/engines/mobility-package-compliance.engine.js";
import {
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  buildErrorResponses,
  getErrorMessage,
} from "../../routes/openapi.schemas.js";
import { engineEvaluationService } from "../../services/engine-evaluation.service.js";

const engine = new MobilityPackageComplianceEngine();
const MOBILITY_TAG = ["Road Freight EU Mobility Package I"];

// ============================================================================
// 1. ZOD VALIDATION SCHEMAS (ZERO-ANY)
// ============================================================================

const TachographEventBlockSchema = z.object({
  blockId: z.string().min(1),
  activity: z.enum(["DRIVING", "BREAK", "REST", "AVAILABILITY", "OTHER_WORK"]),
  startTimeIso: z.string().min(1),
  endTimeIso: z.string().min(1),
  countryCode: z.string().min(2),
  inVehicleCabRest: z.boolean().optional(),
  multiManning: z.boolean().optional(),
  borderCrossingRecordedG2V2: z.boolean().optional(),
});

const InternationalCarriageEntrySchema = z.object({
  incomingCmrRef: z.string().min(1),
  originMemberState: z.string().min(2),
  hostMemberState: z.string().min(2),
  unloadedAtIso: z.string().min(1),
  hasEcmrProof: z.boolean(),
});

const CabotageOperationInputSchema = z.object({
  operationId: z.string().min(1),
  hostMemberState: z.string().min(2),
  loadingTimeIso: z.string().min(1),
  unloadingTimeIso: z.string().min(1),
  consignmentRef: z.string().min(1),
});

const PriorCabotageHistorySchema = z.object({
  lastCabotageUnloadingIso: z.string().optional(),
  lastHostMemberState: z.string().optional(),
});

const VehicleEstablishmentStatusSchema = z.object({
  vehiclePlate: z.string().min(1),
  establishmentMemberState: z.string().min(2),
  lastReturnToHomeBaseIso: z.string().min(1),
  evaluationTimestampIso: z.string().min(1),
  tachographGeneration: z.enum(["G1", "G2V1", "G2V2"]),
  imiPostingDeclarationId: z.string().optional(),
});

const WeeklyContextSchema = z.object({
  priorWeekDrivingHours: z.number().nonnegative(),
  previousWeekReducedWeeklyRestTaken: z.boolean().optional(),
  uncompensatedReductionHours: z.number().nonnegative().optional(),
});

const MobilityAuditRequestSchema = z.object({
  shipmentId: z.string().optional(),
  dryRun: z.boolean().optional(),
  driverId: z.string().min(1),
  driverName: z.string().min(1),
  vehicle: VehicleEstablishmentStatusSchema,
  weeklyContext: WeeklyContextSchema,
  tachographBlocks: z.array(TachographEventBlockSchema),
  incomingInternational: InternationalCarriageEntrySchema.optional(),
  plannedCabotageOperations: z.array(CabotageOperationInputSchema),
  priorCabotage: PriorCabotageHistorySchema.optional(),
});

const CabotageCheckRequestSchema = z.object({
  shipmentId: z.string().optional(),
  dryRun: z.boolean().optional(),
  vehiclePlate: z.string().min(1),
  hostMemberState: z.string().min(2),
  incomingInternational: InternationalCarriageEntrySchema.optional(),
  plannedCabotageOperations: z.array(CabotageOperationInputSchema),
  priorCabotage: PriorCabotageHistorySchema.optional(),
  imiPostingDeclarationId: z.string().optional(),
});

// ============================================================================
// 2. FASTIFY PLUGIN IMPLEMENTATION
// ============================================================================

export const mobilityPackageRoutes: FastifyPluginAsync = async (
  app: FastifyInstance,
) => {
  /**
   * GET /api/road-freight/mobility/presets
   * Returns regulatory limits (EC 561/2006, Reg 1072/2009, ERRU 2016/403) and preset audit scenarios.
   */
  app.get(
    "/presets",
    {
      schema: {
        tags: MOBILITY_TAG,
        summary:
          "Return EU Mobility Package I statutory thresholds, ERRU point weights, and preset scenarios",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (_request, reply) => {
      return reply.code(200).send({
        limits: MOBILITY_PACKAGE_LIMITS,
        erruPoints: ERRU_SEVERITY_POINTS,
        presets: MOBILITY_PRESET_SCENARIOS,
      });
    },
  );

  /**
   * POST /api/road-freight/mobility/audit
   * Runs a full chronological tachograph, cabotage cooling-off, 8-week return, IMI & ERRU compliance audit.
   */
  app.post(
    "/audit",
    {
      schema: {
        tags: MOBILITY_TAG,
        summary:
          "Audit driver tachograph timeline, cabotage 3-in-7 & 4-day cooling-off, 8-week return, and ERRU score",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      const parsed = MobilityAuditRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: "INVALID_MOBILITY_AUDIT_PAYLOAD",
          details: parsed.error.issues,
        });
      }

      try {
        const { shipmentId, dryRun, ...auditInput } = parsed.data;
        const result = engine.evaluateCompliance(
          auditInput as unknown as MobilityAuditInput,
        );

        const isBlockingVerdict =
          result.verdict === "CABOTAGE_PROHIBITED" ||
          result.verdict === "VEHICLE_IMMOBILIZED";
        const persistence = await engineEvaluationService.tryRecordEvaluation({
          shipmentId,
          dryRun,
          engineDomain: "MOBILITY_PACKAGE",
          engineAction: "audit",
          referenceCode: `${result.vehiclePlate}:${result.driverId}`,
          status: isBlockingVerdict ? "DISPUTED" : "EVALUATED",
          inputPayload: parsed.data as unknown as Record<string, unknown>,
          resultPayload: result as unknown as Record<string, unknown>,
          publishOutboxEvent: isBlockingVerdict,
        });

        return reply.code(200).send({
          ...result,
          _persistence: persistence,
        });
      } catch (err: unknown) {
        request.log.error(
          { err },
          "Mobility Package I compliance audit failed",
        );
        return reply.code(400).send({
          error: getErrorMessage(err),
        });
      }
    },
  );

  /**
   * POST /api/road-freight/mobility/cabotage-check
   * Pre-dispatch Regulation (EC) 1072/2009 cabotage eligibility & 96h cooling-off verification.
   */
  app.post(
    "/cabotage-check",
    {
      schema: {
        tags: MOBILITY_TAG,
        summary:
          "Evaluate Reg 1072/2009 cabotage 3-in-7 eligibility and 4-day (96h) cooling-off lockout",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      const parsed = CabotageCheckRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: "INVALID_CABOTAGE_CHECK_PAYLOAD",
          details: parsed.error.issues,
        });
      }

      try {
        const { shipmentId, dryRun, ...cabotageInput } = parsed.data;
        const result = engine.evaluateCabotageEligibility(
          cabotageInput as unknown as CabotageCheckInput,
        );

        const isBlocked = !result.cabotageSummary.cabotageAllowed;
        const persistence = await engineEvaluationService.tryRecordEvaluation({
          shipmentId,
          dryRun,
          engineDomain: "MOBILITY_PACKAGE",
          engineAction: "cabotage-check",
          referenceCode: `${result.vehiclePlate}:${result.hostMemberState}`,
          status: isBlocked ? "DISPUTED" : "EVALUATED",
          inputPayload: parsed.data as unknown as Record<string, unknown>,
          resultPayload: result as unknown as Record<string, unknown>,
          publishOutboxEvent: isBlocked,
        });

        return reply.code(200).send({
          ...result,
          _persistence: persistence,
        });
      } catch (err: unknown) {
        request.log.error({ err }, "Cabotage eligibility check failed");
        return reply.code(400).send({
          error: getErrorMessage(err),
        });
      }
    },
  );
};
