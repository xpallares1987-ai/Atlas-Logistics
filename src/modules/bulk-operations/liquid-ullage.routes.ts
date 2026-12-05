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
import { engineEvaluationService } from "../../services/engine-evaluation.service.js";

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
        tags: ["Pipeline Liquid Bulk Ullage"],
        summary: "Lists all monitored bonded shore tanks and ASTM coefficients",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (_request, reply) => {
      const baseTanks = engine.listTanks();
      const latestByTank = new Map<string, Partial<TankDipReading>>();
      try {
        const rows = await engineEvaluationService.listEvaluations({
          engineDomain: "LIQUID_BULK_ULLAGE",
          limit: 50,
        });
        for (const row of rows) {
          if (row.engineAction !== "calculate-gsv") continue;
          const inp = row.inputPayload as Record<string, unknown>;
          const reading = inp.reading as Partial<TankDipReading> | undefined;
          if (reading?.tankId && !latestByTank.has(reading.tankId)) {
            latestByTank.set(reading.tankId, reading);
          }
        }
      } catch {
        // Fallback safely when DB table is absent in isolated unit tests
      }
      const tanks = baseTanks.map((tank) => {
        const overlay = latestByTank.get(tank.tankId);
        if (!overlay) return tank;
        return {
          ...tank,
          currentObservedDepthMm:
            typeof overlay.soundingDepthMm === "number"
              ? overlay.soundingDepthMm
              : tank.currentObservedDepthMm,
          currentObservedTempC:
            typeof overlay.observedTempC === "number"
              ? overlay.observedTempC
              : tank.currentObservedTempC,
          currentFreeWaterDepthMm:
            typeof overlay.freeWaterMm === "number"
              ? overlay.freeWaterMm
              : tank.currentFreeWaterDepthMm,
        };
      });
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
      shipmentId?: string;
      dryRun?: boolean;
      reading: TankDipReading;
      commodityGroup: LiquidCommodityGroup;
    };
  }>(
    "/calculate-gsv",
    {
      schema: {
        tags: ["Pipeline Liquid Bulk Ullage"],
        summary: "Evaluates tank dip reading and calculates ASTM D1250 GSV",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      const { shipmentId, dryRun, reading, commodityGroup } =
        request.body || {};

      if (!reading || !commodityGroup) {
        return reply.code(400).send({
          error: "Missing required parameters: reading, commodityGroup",
        });
      }

      try {
        const gsvResult = engine.calculateTankGsv(reading, commodityGroup);
        const persistence = await engineEvaluationService.tryRecordEvaluation({
          shipmentId,
          dryRun,
          engineDomain: "LIQUID_BULK_ULLAGE",
          engineAction: "calculate-gsv",
          referenceCode: reading.tankId,
          status: "EVALUATED",
          inputPayload: request.body as unknown as Record<string, unknown>,
          resultPayload: gsvResult as unknown as Record<string, unknown>,
        });
        return reply.code(200).send({
          ...gsvResult,
          _persistence: persistence,
        });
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
      shipmentId?: string;
      dryRun?: boolean;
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
        tags: ["Pipeline Liquid Bulk Ullage"],
        summary:
          "Reconciles pipeline batch dispatch vs receipt under statutory ±0.5% tolerance",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      const {
        shipmentId,
        dryRun,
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
        const persistence = await engineEvaluationService.tryRecordEvaluation({
          shipmentId,
          dryRun,
          engineDomain: "LIQUID_BULK_ULLAGE",
          engineAction: "reconcile-batch",
          referenceCode: batchId,
          status: "EVALUATED",
          publishOutboxEvent: true,
          inputPayload: request.body as unknown as Record<string, unknown>,
          resultPayload: result as unknown as Record<string, unknown>,
        });
        return reply.code(200).send({
          ...result,
          _persistence: persistence,
        });
      } catch (err) {
        return reply.code(400).send({
          error: err instanceof Error ? err.message : "Reconciliation failed",
        });
      }
    },
  );
};

export default liquidUllageRoutes;
