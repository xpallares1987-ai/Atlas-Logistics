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
        description:
          "Returns supported aircraft models, main/lower deck positions and IATA ULD specifications.",
        tags: ["Air Freight", "ULD"],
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
        description:
          "Evaluates contour fit, dimensional clearance and floor-area loading for a single ULD at a deck position.",
        tags: ["Air Freight", "ULD", "Load Planning"],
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
        description:
          "Generates an IATA Loading Instruction Report (LIR) for a flight manifest.",
        tags: ["Air Freight", "ULD", "Load Planning"],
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
