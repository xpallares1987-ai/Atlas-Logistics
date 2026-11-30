/**
 * @file inland-barge.routes.ts
 * @description Fastify REST API routes for Autonomous Inland Waterway Barge Draught & River Gauge Congestion Dispatcher.
 * Calculates dynamic fairway depth, under-keel clearance (UKC), low-water surcharge (KWZ/Kleinwasserzuschlag) tiers,
 * and automated intermodal rail diversion recommendations along the Rhine and Danube corridors.
 * @module @atlas/api/modules/intermodal/inland-barge-routes
 * @see {@link docs/adr/0061-autonomous-inland-waterway-barge-draught-and-gauge-dispatcher.md}
 */

import { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import {
  evaluateBargeVoyage,
  resolveKwzSurcharge,
  DEFAULT_RIVER_GAUGES,
  type GaugeStationCode,
  type BargeVesselSpecification,
  type ContainerCargoManifestItem,
} from "../../scm/engines/inland-barge-waterway-dispatch.engine.js";
import {
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  buildErrorResponses,
  getErrorMessage,
} from "../../routes/openapi.schemas.js";

const BARGE_TAG = [
  "Inland Waterway Barge Draught & River Gauge Dispatcher (Rhine/Danube)",
];

// ============================================================================
// 1. ZOD SCHEMAS FOR ROUTE VALIDATION
// ============================================================================

const GaugeStationEnum = z.enum([
  "KAUB",
  "DUISBURG_RUHRORT",
  "COLOGNE",
  "MANNHEIM",
  "MAXAU",
  "PFELLING",
]);

const ContainerManifestItemSchema = z.object({
  bookingId: z.string().min(1),
  containerNumber: z.string().min(1),
  sizeType: z.enum(["20GP", "40GP", "40HC", "REEFER"]),
  grossWeightTons: z.number().positive(),
  originTerminal: z.string().min(1),
  destinationTerminal: z.string().min(1),
  isPriority: z.boolean().default(false),
});

const BargeVesselSchema = z.object({
  vesselId: z.string().min(1),
  vesselName: z.string().min(1),
  vesselType: z.enum([
    "JOWI_CLASS",
    "STANDARD_EUROPE_II",
    "MOTOR_VESSEL_110M",
    "PUSH_CONVOY_4_BARGES",
  ]),
  lengthMeters: z.number().positive(),
  beamMeters: z.number().positive(),
  emptyDraughtMeters: z.number().positive(),
  maxDesignDraughtMeters: z.number().positive(),
  maxCapacityTeu: z.number().positive(),
  deadweightTonsAtMaxDraught: z.number().positive(),
  tonsPerCentimeterImmersion: z.number().positive(),
});

const EvaluateVoyageRequestSchema = z.object({
  vessel: BargeVesselSchema,
  controllingGaugeCode: GaugeStationEnum,
  manifest: z.array(ContainerManifestItemSchema).min(1),
  customGaugeReadingCm: z.number().positive().optional(),
  safetyUkcMeters: z.number().positive().default(0.35),
});

const KwzTariffRequestSchema = z.object({
  gaugeCode: GaugeStationEnum,
  waterLevelCm: z.number().positive(),
  sizeType: z.enum(["20GP", "40GP", "40HC", "REEFER"]),
});

// ============================================================================
// 2. FASTIFY PLUGIN & ROUTE HANDLERS
// ============================================================================

export const inlandBargeRoutes: FastifyPluginAsync = async (fastify) => {
  // 1. Evaluate Inland Barge Voyage against Gauge & KWZ
  fastify.post(
    "/evaluate-voyage",
    {
      schema: {
        description:
          "Evaluates an inland container barge voyage against real-time river gauge levels, calculating permissible draught, allowable TEU payload, low-water surcharges (KWZ), and modal diversion advice.",
        tags: BARGE_TAG,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const parsed = EvaluateVoyageRequestSchema.safeParse(request.body);
        if (!parsed.success) {
          return reply.code(400).send({
            error: "Invalid barge voyage evaluation payload",
            details: parsed.error.issues,
          });
        }

        const {
          vessel,
          controllingGaugeCode,
          manifest,
          customGaugeReadingCm,
          safetyUkcMeters,
        } = parsed.data;

        const evaluation = evaluateBargeVoyage({
          vessel: vessel as BargeVesselSpecification,
          controllingGaugeCode: controllingGaugeCode as GaugeStationCode,
          manifest: manifest as ContainerCargoManifestItem[],
          customGaugeReadingCm,
          safetyUkcMeters,
        });

        return reply.code(200).send({
          success: true,
          evaluation,
        });
      } catch (err) {
        fastify.log.error(err, "Failed to evaluate inland barge voyage");
        return reply.code(500).send({
          error: "Internal server error during inland barge voyage evaluation",
          details: getErrorMessage(err),
        });
      }
    },
  );

  // 2. Resolve Kleinwasserzuschlag (KWZ) Surcharge by Container
  fastify.post(
    "/kwz-tariff",
    {
      schema: {
        description:
          "Resolves the official statutory low-water surcharge (KWZ) based on Pegel water level and equipment type.",
        tags: BARGE_TAG,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const parsed = KwzTariffRequestSchema.safeParse(request.body);
        if (!parsed.success) {
          return reply.code(400).send({
            error: "Invalid KWZ tariff request payload",
            details: parsed.error.issues,
          });
        }

        const { gaugeCode, waterLevelCm, sizeType } = parsed.data;
        const surchargeEur = resolveKwzSurcharge(
          gaugeCode as GaugeStationCode,
          waterLevelCm,
          sizeType,
        );

        return reply.code(200).send({
          success: true,
          gaugeCode,
          waterLevelCm,
          sizeType,
          surchargeEur,
        });
      } catch (err) {
        fastify.log.error(err, "Failed to resolve KWZ tariff");
        return reply.code(500).send({
          error: "Internal server error resolving KWZ tariff",
          details: getErrorMessage(err),
        });
      }
    },
  );

  // 3. Get Monitored River Gauge Stations
  fastify.get(
    "/gauges",
    {
      schema: {
        description:
          "Returns active monitored river gauge telemetry stations along the Rhine and Danube corridors.",
        tags: BARGE_TAG,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([500]),
        },
      },
    },
    async (_request, reply) => {
      try {
        const gauges = Object.values(DEFAULT_RIVER_GAUGES);
        return reply.code(200).send({
          success: true,
          stationsCount: gauges.length,
          stations: gauges,
        });
      } catch (err) {
        fastify.log.error(err, "Failed to retrieve river gauge stations");
        return reply.code(500).send({
          error: "Internal server error retrieving river gauge stations",
          details: getErrorMessage(err),
        });
      }
    },
  );
};
