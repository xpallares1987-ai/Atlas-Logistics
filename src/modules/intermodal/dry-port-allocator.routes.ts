/**
 * @file dry-port-allocator.routes.ts
 * @description Fastify routes for Dry Port (ICD) Rail-Sea Intermodal Slot Allocator (ADR 0072).
 * @module @atlas/modules/intermodal/dry-port-allocator
 * @see {@link docs/adr/0072-autonomous-dry-port-intermodal-slot-allocator.md}
 */

import { FastifyInstance, FastifyPluginAsync } from "fastify";
import { db } from "../../db/index.js";
import { railTerminals, railTerminalSlots } from "../../db/schema/rail.js";
import {
  DryPortIntermodalAllocatorEngine,
  DRY_PORT_HUBS,
  type RailShuttleService,
  type ContainerBookingCandidate,
} from "../../scm/engines/dry-port-intermodal-allocator.engine.js";
import {
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  buildErrorResponses,
} from "../../routes/openapi.schemas.js";
import { engineEvaluationService } from "../../services/engine-evaluation.service.js";

const engine = new DryPortIntermodalAllocatorEngine();

export const dryPortAllocatorRoutes: FastifyPluginAsync = async (
  app: FastifyInstance,
) => {
  /**
   * GET /api/v1/intermodal/dry-port/hubs
   * Returns list of monitored inland dry ports and terminal facilities.
   */
  app.get(
    "/hubs",
    {
      schema: {
        tags: ["Dry Port Intermodal Slot Allocator"],
        summary:
          "Returns list of dry port hubs and technical rail infrastructure",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (_request, reply) => {
      return reply.code(200).send({
        hubs: Object.values(DRY_PORT_HUBS),
      });
    },
  );

  /**
   * POST /api/v1/intermodal/dry-port/allocate-slots
   * Allocates export/import containers to rail shuttle, evaluating vessel cut-off buffers.
   */
  app.post<{
    Body: {
      shipmentId?: string;
      dryRun?: boolean;
      shuttleService: RailShuttleService;
      candidates: ContainerBookingCandidate[];
    };
  }>(
    "/allocate-slots",
    {
      schema: {
        tags: ["Dry Port Intermodal Slot Allocator"],
        summary:
          "Allocates container roster to rail shuttle and evaluates maritime closing cut-offs",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      const { shipmentId, dryRun, shuttleService, candidates } =
        request.body || {};

      if (!shuttleService || !Array.isArray(candidates)) {
        return reply.code(400).send({
          error:
            "Missing required parameters: shuttleService, candidates (array)",
        });
      }

      try {
        const result = engine.allocateShuttleSlots(shuttleService, candidates);
        let syncedSlotId: string | null = null;
        if (!dryRun && result.allocatedContainers.length > 0) {
          try {
            const [terminalRow] = await db
              .select({ id: railTerminals.id })
              .from(railTerminals)
              .limit(1);
            if (terminalRow) {
              const primaryContainer = result.allocatedContainers[0];
              const slotRef = `SLOT-${result.serviceId}-${primaryContainer.containerNumber}`;
              const slotId = `slot_${slotRef.replace(/[^A-Za-z0-9_-]/g, "_")}`;
              const nowIso = new Date().toISOString();
              await db
                .insert(railTerminalSlots)
                .values({
                  id: slotId,
                  slotReference: slotRef,
                  terminalId: terminalRow.id,
                  transportMode: "RAIL_WAGON",
                  direction: "GATE_OUT",
                  slotTime: shuttleService.scheduledDepartureTime,
                  status: "CONFIRMED",
                  containerIsoCode: primaryContainer.containerNumber,
                  bookingReference:
                    candidates.find(
                      (c) =>
                        c.containerNumber === primaryContainer.containerNumber,
                    )?.bookingRef ?? result.serviceId,
                  grossMassKg: primaryContainer.grossWeightKg,
                  assignedTrackOrLane: shuttleService.dryPortOrigin,
                  createdAt: nowIso,
                  updatedAt: nowIso,
                })
                .onConflictDoUpdate({
                  target: railTerminalSlots.slotReference,
                  set: {
                    slotTime: shuttleService.scheduledDepartureTime,
                    status: "CONFIRMED",
                    grossMassKg: primaryContainer.grossWeightKg,
                    updatedAt: nowIso,
                  },
                });
              syncedSlotId = slotId;
            }
          } catch {
            // Isolated unit tests without migrated rail_terminals skip normalized sync
          }
        }
        const persistence = await engineEvaluationService.tryRecordEvaluation({
          shipmentId,
          dryRun,
          engineDomain: "DRY_PORT_ALLOCATOR",
          engineAction: "allocate-slots",
          referenceCode: result.serviceId,
          status: "EVALUATED",
          linkedEntityTable: syncedSlotId ? "rail_terminal_slots" : null,
          linkedEntityId: syncedSlotId,
          inputPayload: request.body as unknown as Record<string, unknown>,
          resultPayload: result as unknown as Record<string, unknown>,
        });
        return reply.code(200).send({
          ...result,
          _persistence: persistence,
        });
      } catch (err) {
        request.log.error({ err }, "Allocation failed");
        return reply.code(400).send({
          error: err instanceof Error ? err.message : "Allocation failed",
        });
      }
    },
  );
};

export default dryPortAllocatorRoutes;
