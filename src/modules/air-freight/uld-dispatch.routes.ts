/**
 * @file uld-dispatch.routes.ts
 * @description Fastify routes for Air Freight ULD Contour Fit & Deck Position Dispatcher (ADR 0067).
 * @module @atlas/modules/air-freight/uld-dispatch
 * @see {@link docs/adr/0067-autonomous-air-freight-uld-contour-fit-deck-dispatcher.md}
 */

import { FastifyInstance, FastifyPluginAsync } from "fastify";
import {
  UldContourDeckDispatcherEngine,
  AIRCRAFT_CONFIGS,
  ULD_SPECS,
  type AircraftModel,
  type UldCargoItem,
} from "../../scm/engines/uld-contour-deck-dispatcher.engine.js";
import {
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  buildErrorResponses,
} from "../../routes/openapi.schemas.js";

const engine = new UldContourDeckDispatcherEngine();

export const uldDispatchRoutes: FastifyPluginAsync = async (
  app: FastifyInstance,
) => {
  /**
   * GET /api/v1/air-freight/uld/catalogs
   * Returns supported aircraft models, deck positions, and ULD specifications.
   */
  app.get(
    "/catalogs",
    {
      schema: {
        tags: ["Air Freight ULD Dispatch"],
        summary:
          "Returns supported aircraft models, deck positions, and ULD specifications",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (_request, reply) => {
      return reply.code(200).send({
        aircraft: AIRCRAFT_CONFIGS,
        uldSpecs: ULD_SPECS,
      });
    },
  );

  /**
   * POST /api/v1/air-freight/uld/validate-fit
   * Evaluates fit, contour compatibility, and floor area loading for a single ULD.
   */
  app.post<{
    Body: {
      uld: UldCargoItem;
      aircraftModel: AircraftModel;
      positionCode: string;
    };
  }>(
    "/validate-fit",
    {
      schema: {
        tags: ["Air Freight ULD Dispatch"],
        summary:
          "Evaluates fit, contour compatibility, and floor area loading for a single ULD",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      const { uld, aircraftModel, positionCode } = request.body || {};

      if (!uld || !aircraftModel || !positionCode) {
        return reply.code(400).send({
          error:
            "Missing required parameters: uld, aircraftModel, positionCode",
        });
      }

      try {
        const evaluation = engine.evaluateUldFit(
          uld,
          aircraftModel,
          positionCode,
        );
        return reply.code(200).send(evaluation);
      } catch (err) {
        return reply.code(400).send({
          error: err instanceof Error ? err.message : "Validation failed",
        });
      }
    },
  );

  /**
   * POST /api/v1/air-freight/uld/generate-lir
   * Generates a complete IATA Loading Instruction Report (LIR) for a flight manifest.
   */
  app.post<{
    Body: {
      flightNumber: string;
      aircraftModel: AircraftModel;
      flightDate: string;
      manifest: UldCargoItem[];
    };
  }>(
    "/generate-lir",
    {
      schema: {
        tags: ["Air Freight ULD Dispatch"],
        summary:
          "Generates a complete IATA Loading Instruction Report (LIR) for a flight manifest",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      const { flightNumber, aircraftModel, flightDate, manifest } =
        request.body || {};

      if (
        !flightNumber ||
        !aircraftModel ||
        !flightDate ||
        !Array.isArray(manifest)
      ) {
        return reply.code(400).send({
          error:
            "Missing required fields: flightNumber, aircraftModel, flightDate, manifest (array)",
        });
      }

      try {
        const lir = engine.generateFlightLir(
          flightNumber,
          aircraftModel,
          flightDate,
          manifest,
        );
        return reply.code(200).send(lir);
      } catch (err) {
        return reply.code(400).send({
          error: err instanceof Error ? err.message : "LIR generation failed",
        });
      }
    },
  );
};
