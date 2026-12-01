/**
 * @file liquid-ullage.routes.ts
 * @description Fastify routes for Pipeline & Liquid Bulk Ullage Telemetry Engine (ADR 0069).
 * @module @atlas/modules/bulk-operations/liquid-ullage
 * @see {@link docs/adr/0069-autonomous-pipeline-liquid-bulk-ullage-engine.md}
 */

import { FastifyInstance, FastifyPluginAsync } from "fastify";
import {
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  buildErrorResponses,
} from "../../routes/openapi.schemas.js";
import {
  PipelineLiquidBulkUllageEngine,
  COMMODITY_COEFFICIENTS,
  type BondedShoreTank,
  type TankDipReading,
  type LiquidCommodityGroup,
} from "../../scm/engines/pipeline-liquid-bulk-ullage.engine.js";

// Canonical seed tanks
const DEFAULT_TANKS: BondedShoreTank[] = [
  {
    tankId: "TK-101",
    terminalCode: "ESBCN",
    customsBondedWarehouseCode: "ESA080001BOND",
    commodityGroup: "DIESEL_GASOIL",
    tankHeightMm: 15000,
    maxCapacityM3: 5000,
    strappingLitersPerMm: 333.333,
    currentObservedDepthMm: 10450,
    currentObservedTempC: 22.5,
    currentFreeWaterDepthMm: 45,
  },
  {
    tankId: "TK-102",
    terminalCode: "ESBCN",
    customsBondedWarehouseCode: "ESA080001BOND",
    commodityGroup: "GASOLINE",
    tankHeightMm: 15000,
    maxCapacityM3: 5000,
    strappingLitersPerMm: 333.333,
    currentObservedDepthMm: 8200,
    currentObservedTempC: 26.0,
    currentFreeWaterDepthMm: 30,
  },
  {
    tankId: "TK-201",
    terminalCode: "NLRTM",
    customsBondedWarehouseCode: "NLVOPAK004BOND",
    commodityGroup: "CRUDE_OIL",
    tankHeightMm: 22000,
    maxCapacityM3: 20000,
    strappingLitersPerMm: 909.09,
    currentObservedDepthMm: 16800,
    currentObservedTempC: 32.0,
    currentFreeWaterDepthMm: 120,
  },
];

const engine = new PipelineLiquidBulkUllageEngine(DEFAULT_TANKS);

export const liquidUllageRoutes: FastifyPluginAsync = async (
  app: FastifyInstance,
) => {
  /**
   * GET /api/v1/bulk-operations/liquid-ullage/tanks
   * Lists all monitored bonded shore tanks.
   */
  app.get(
    "/tanks",
    {
      schema: {
        description: "Lists all monitored bonded shore tanks.",
        tags: ["Bulk Operations", "Liquid Bulk", "Ullage"],
        summary: "Lists all monitored bonded shore tanks",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (_request, reply) => {
      const tanks = engine.listTanks();
      return reply.code(200).send({
        tanks,
        commodities: COMMODITY_COEFFICIENTS,
      });
    },
  );

  /**
   * POST /api/v1/bulk-operations/liquid-ullage/calculate-gsv
   * Evaluates tank dip reading and returns ASTM D1250 GSV and mass figures.
   */
  app.post<{
    Body: {
      reading: TankDipReading;
      commodityGroup: LiquidCommodityGroup;
    };
  }>(
    "/calculate-gsv",
    {
      schema: {
        description:
          "Evaluates a tank dip reading and returns ASTM D1250 GSV and mass figures.",
        tags: ["Bulk Operations", "Liquid Bulk", "Ullage"],
        summary: "Calculates ASTM D1250 GSV and mass from a tank dip reading",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      const { reading, commodityGroup } = request.body || {};

      if (!reading || !commodityGroup) {
        return reply.code(400).send({
          error: "Missing required parameters: reading, commodityGroup",
        });
      }

      try {
        const gsvResult = engine.calculateTankGsv(reading, commodityGroup);
        return reply.code(200).send(gsvResult);
      } catch (err) {
        return reply.code(400).send({
          error: err instanceof Error ? err.message : "Calculation failed",
        });
      }
    },
  );

  /**
   * POST /api/v1/bulk-operations/liquid-ullage/reconcile-batch
   * Reconciles pipeline batch dispatch vs receipt under statutory ±0.5% tolerance.
   */
  app.post<{
    Body: {
      batchId: string;
      pipelineSegment: string;
      commodityGroup: LiquidCommodityGroup;
      manifestedGsvM3: number;
      manifestedMetricTons: number;
      receivedGsvM3: number;
      receivedMetricTons: number;
      statutoryTolerancePercent?: number;
    };
  }>(
    "/reconcile-batch",
    {
      schema: {
        description:
          "Reconciles pipeline batch dispatch vs receipt under the statutory ±0.5% tolerance.",
        tags: ["Bulk Operations", "Liquid Bulk", "Pipeline"],
        summary: "Reconciles a pipeline batch dispatch against its receipt",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      const {
        batchId,
        pipelineSegment,
        commodityGroup,
        manifestedGsvM3,
        manifestedMetricTons,
        receivedGsvM3,
        receivedMetricTons,
        statutoryTolerancePercent,
      } = request.body || {};

      if (
        !batchId ||
        !pipelineSegment ||
        !commodityGroup ||
        typeof manifestedGsvM3 !== "number" ||
        typeof receivedGsvM3 !== "number"
      ) {
        return reply.code(400).send({
          error: "Missing required numeric or batch parameters",
        });
      }

      try {
        const result = engine.reconcileBatch(
          batchId,
          pipelineSegment,
          commodityGroup,
          manifestedGsvM3,
          manifestedMetricTons,
          receivedGsvM3,
          receivedMetricTons,
          statutoryTolerancePercent ?? 0.5,
        );
        return reply.code(200).send(result);
      } catch (err) {
        return reply.code(400).send({
          error: err instanceof Error ? err.message : "Reconciliation failed",
        });
      }
    },
  );
};

export default liquidUllageRoutes;
