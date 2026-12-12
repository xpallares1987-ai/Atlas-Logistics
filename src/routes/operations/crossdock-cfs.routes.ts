/**
 * @file crossdock-cfs.routes.ts
 * @description Fastify REST API routes for Multimodal Cross-Docking, Container Freight Station (CFS) Deconsolidation,
 * Over, Short & Damaged (OS&D) Tallying, Customs Hold Quarantine, and Terminal Drayage Dual-Mission Scheduling.
 * @module @atlas/api/routes/operations/crossdock-cfs-routes
 * @see {@link docs/adr/0056-multimodal-crossdock-cfs-deconsolidation-and-drayage-orchestrator.md}
 */

import { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import {
  planContainerDeconsolidation,
  optimizeDrayageMission,
  generateStrippingTallyXml,
  type ManifestHouseBillItem,
  type StrippingActuals,
  type DrayageMissionParameters,
  type InboundContainerDeconsolidationPlan,
} from "../../scm/engines/crossdock-cfs-deconsolidation.engine.js";
import {
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  buildErrorResponses,
  getErrorMessage,
} from "../openapi.schemas.js";
import { engineEvaluationService } from "../../services/engine-evaluation.service.js";
import { recordWarehouseCargoReceived } from "../../services/lifecycle/warehouse-cfs-accrual.service.js";

const CROSSDOCK_CFS_TAG = [
  "Cross-Dock CFS Deconsolidation & Drayage Orchestrator",
];

// ============================================================================
// 1. ZOD VALIDATION SCHEMAS
// ============================================================================

const ManifestHouseBillItemSchema = z.object({
  hblNumber: z.string().min(1),
  shipperName: z.string().min(1),
  consigneeName: z.string().min(1),
  destinationPostalCode: z.string().min(1),
  destinationCity: z.string().min(1),
  destinationCountry: z.string().min(2),
  manifestedPieceCount: z.number().positive(),
  manifestedGrossWeightKg: z.number().positive(),
  manifestedVolumeCbm: z.number().positive(),
  commodityDescription: z.string().min(1),
  customsEntryNumber: z.string().optional(),
  customsHold: z.enum([
    "NONE",
    "CBP_1H_MANIFEST_HOLD",
    "CBP_2H_COMMERCIAL_HOLD",
    "USDA_PHYTOSANITARY_HOLD",
    "FDA_INTENSIVE_EXAM",
    "BONDED_IN_TRANSIT_IT61",
    "BONDED_EXPORT_TE62",
  ]),
  requiresTemperatureControl: z.boolean().optional(),
});

const StrippingActualsSchema = z.object({
  hblNumber: z.string().min(1),
  actualPieceCount: z.number().nonnegative(),
  actualGrossWeightKg: z.number().nonnegative(),
  actualVolumeCbm: z.number().nonnegative(),
  damagedPieceCount: z.number().nonnegative().default(0),
  damageRemarks: z.string().optional(),
  sealNumberVerified: z.boolean().default(true),
});

const DeconsolidationPlanRequestSchema = z.object({
  shipmentId: z.string().optional(),
  dryRun: z.boolean().optional(),
  containerNumber: z.string().min(1),
  mblNumber: z.string().min(1),
  vesselName: z.string().min(1),
  inboundDockDoor: z.string().min(1),
  manifestItems: z.array(ManifestHouseBillItemSchema).min(1),
  actualsList: z.array(StrippingActualsSchema).default([]),
});

const DrayageMissionRequestSchema = z.object({
  shipmentId: z.string().optional(),
  dryRun: z.boolean().optional(),
  containerNumber: z.string().min(1),
  terminalPortLocode: z.string().min(3),
  terminalName: z.string().min(1),
  cfsHubName: z.string().min(1),
  appointmentWindowStart: z.string().min(1),
  appointmentWindowEnd: z.string().min(1),
  containerType: z.enum(["20GP", "40HC", "45HC", "REEFER"]).default("40HC"),
  chassisType: z
    .enum(["OWNED_TRI_AXLE", "CHASSIS_POOL_NEP", "CARRIER_PROVIDED"])
    .default("OWNED_TRI_AXLE"),
  hasEmptyContainerReturn: z.boolean().default(false),
  emptyContainerNumber: z.string().optional(),
  emptyReturnDepotLocode: z.string().optional(),
  driverAvailableHours: z.number().positive().default(8.0),
});

// ============================================================================
// 2. FASTIFY PLUGIN IMPLEMENTATION
// ============================================================================

export const crossDockCfsRoutes: FastifyPluginAsync = async (fastify) => {
  /**
   * GET /api/operations/crossdock-cfs/health
   * Verifies health and operational status of the Cross-Dock & CFS Deconsolidation Engine.
   */
  fastify.get(
    "/health",
    {
      schema: {
        summary: "Verify Cross-Dock & CFS Deconsolidation Engine readiness",
        description:
          "Verify readiness of the sovereign CFS Deconsolidation and Cross-Dock Engine.",
        tags: CROSSDOCK_CFS_TAG,
        response: {
          200: {
            type: "object",
            properties: {
              status: { type: "string" },
              engine: { type: "string" },
              capabilities: {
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
          "Atlas Multimodal Cross-Dock CFS Deconsolidation & Drayage Orchestrator v1.0.0",
        capabilities: [
          "FCL/LCL Container Stripping & House Bill Manifest Splitting",
          "Automated Over, Short & Damaged (OS&D) Reconciler",
          "Customs Hold Propagation & Bonded In-Transit (IT/T&E) Isolation",
          "Port Terminal Drayage Dual-Mission Appointment Optimization",
          "Standardized CFS Stripping Tally Sheet XML Attestation",
        ],
      });
    },
  );

  /**
   * POST /api/operations/crossdock-cfs/plan-deconsolidation
   * Orchestrates container stripping, HBL sorting, and cross-dock door allocation.
   */
  fastify.post(
    "/plan-deconsolidation",
    {
      schema: {
        summary:
          "Plan CFS container stripping, HBL sorting, and OS&D reconciliation",
        description:
          "Deconsolidates inbound container into outbound dock doors, reconciling OS&D and propagating customs holds.",
        tags: CROSSDOCK_CFS_TAG,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 500]),
        },
      },
    },
    async (request, reply) => {
      const parsed = DeconsolidationPlanRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: "INVALID_DECONSOLIDATION_REQUEST",
          details: parsed.error.issues,
        });
      }

      try {
        const plan = planContainerDeconsolidation({
          containerNumber: parsed.data.containerNumber,
          mblNumber: parsed.data.mblNumber,
          vesselName: parsed.data.vesselName,
          inboundDockDoor: parsed.data.inboundDockDoor,
          manifestItems: parsed.data.manifestItems as ManifestHouseBillItem[],
          actualsList: parsed.data.actualsList as StrippingActuals[],
        });
        const persistence = await engineEvaluationService.tryRecordEvaluation({
          shipmentId: parsed.data.shipmentId,
          dryRun: parsed.data.dryRun,
          engineDomain: "CROSSDOCK_CFS",
          engineAction: "plan-deconsolidation",
          referenceCode: plan.containerNumber,
          status: "EVALUATED",
          inputPayload: parsed.data as unknown as Record<string, unknown>,
          resultPayload: plan as unknown as Record<string, unknown>,
        });

        let wmsAccrual = null;
        if (parsed.data.shipmentId && !parsed.data.dryRun) {
          const totalPieces = parsed.data.manifestItems.reduce(
            (sum, item) => sum + item.manifestedPieceCount,
            0,
          );
          wmsAccrual = await recordWarehouseCargoReceived({
            shipmentId: parsed.data.shipmentId,
            sourceEntityId: `cfs-decon:${parsed.data.containerNumber}:${parsed.data.mblNumber}`,
            containerNumber: parsed.data.containerNumber,
            warehouseRef: parsed.data.inboundDockDoor,
            unitsCount: Math.max(1, Math.round(totalPieces)),
            description: `[CFS Deconsolidation Receipt] Container ${parsed.data.containerNumber} / MBL ${parsed.data.mblNumber} (${parsed.data.manifestItems.length} HBLs)`,
            actor: {
              userId: request.user?.id || "operations_user",
              roles: [request.user?.role || "OPERATIONS"],
            },
          });
        }

        return reply.code(200).send({
          ...plan,
          _persistence: persistence,
          ...(wmsAccrual ? { _wmsAccrual: wmsAccrual } : {}),
        });
      } catch (err) {
        return reply.code(500).send({
          error: "DECONSOLIDATION_PLANNING_FAILED",
          message: getErrorMessage(err),
        });
      }
    },
  );

  /**
   * POST /api/operations/crossdock-cfs/optimize-drayage-mission
   * Optimizes port drayage round-trip dispatch, linking loaded container imports with empty returns.
   */
  fastify.post(
    "/optimize-drayage-mission",
    {
      schema: {
        summary: "Optimize dual-mission port drayage dispatch appointments",
        description:
          "Optimizes dual-mission drayage dispatch appointments between port terminals and CFS hubs.",
        tags: CROSSDOCK_CFS_TAG,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 500]),
        },
      },
    },
    async (request, reply) => {
      const parsed = DrayageMissionRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: "INVALID_DRAYAGE_REQUEST",
          details: parsed.error.issues,
        });
      }

      try {
        const { shipmentId, dryRun, ...missionParams } = parsed.data;
        const result = optimizeDrayageMission(
          missionParams as DrayageMissionParameters,
        );
        const persistence = await engineEvaluationService.tryRecordEvaluation({
          shipmentId,
          dryRun,
          engineDomain: "CROSSDOCK_CFS",
          engineAction: "optimize-drayage-mission",
          referenceCode: parsed.data.containerNumber,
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
          error: "DRAYAGE_OPTIMIZATION_FAILED",
          message: getErrorMessage(err),
        });
      }
    },
  );

  /**
   * POST /api/operations/crossdock-cfs/generate-stripping-tally
   * Generates a formal XML Stripping Tally Sheet with cryptographic verification seal.
   */
  fastify.post(
    "/generate-stripping-tally",
    {
      schema: {
        summary: "Generate XML CFS Stripping Tally Sheet with SHA-256 seal",
        description:
          "Synthesizes XML CFS Stripping Tally Sheet with SHA-256 seal and OS&D exception list.",
        tags: CROSSDOCK_CFS_TAG,
        response: {
          200: {
            type: "object",
            properties: {
              containerNumber: { type: "string" },
              strippingTallyHash: { type: "string" },
              xmlPayload: { type: "string" },
            },
            additionalProperties: true,
          },
          ...buildErrorResponses([400, 500]),
        },
      },
    },
    async (request, reply) => {
      const parsed = DeconsolidationPlanRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: "INVALID_TALLY_REQUEST",
          details: parsed.error.issues,
        });
      }

      try {
        const plan: InboundContainerDeconsolidationPlan =
          planContainerDeconsolidation({
            containerNumber: parsed.data.containerNumber,
            mblNumber: parsed.data.mblNumber,
            vesselName: parsed.data.vesselName,
            inboundDockDoor: parsed.data.inboundDockDoor,
            manifestItems: parsed.data.manifestItems as ManifestHouseBillItem[],
            actualsList: parsed.data.actualsList as StrippingActuals[],
          });

        const xmlPayload = generateStrippingTallyXml(plan);
        const persistence = await engineEvaluationService.tryRecordEvaluation({
          shipmentId: parsed.data.shipmentId,
          dryRun: parsed.data.dryRun,
          engineDomain: "CROSSDOCK_CFS",
          engineAction: "generate-stripping-tally",
          referenceCode: plan.containerNumber,
          status: "DRAFT_DOSSIER",
          xmlEnvelope: xmlPayload,
          auditSealSha256: plan.strippingTallyHash,
          publishOutboxEvent: true,
          inputPayload: parsed.data as unknown as Record<string, unknown>,
          resultPayload: {
            containerNumber: plan.containerNumber,
            strippingTallyHash: plan.strippingTallyHash,
          },
        });

        return reply.code(200).send({
          containerNumber: plan.containerNumber,
          strippingTallyHash: plan.strippingTallyHash,
          xmlPayload,
          _persistence: persistence,
        });
      } catch (err) {
        return reply.code(500).send({
          error: "TALLY_GENERATION_FAILED",
          message: getErrorMessage(err),
        });
      }
    },
  );
};

export default crossDockCfsRoutes;
