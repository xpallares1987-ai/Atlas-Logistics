/**
 * @file in-bond.routes.ts
 * @description Fastify REST API routes for Autonomous Bonded CFS In-Bond Transit & Electronic CBP Form 7512 Engine.
 * Conforms to US CBP 19 CFR Part 18 and 19 CFR § 113.63 custodial bond obligations.
 * @module @atlas/api/modules/customs/in-bond-routes
 * @see {@link docs/adr/0060-autonomous-bonded-cfs-in-bond-transit-and-form-7512-engine.md}
 */

import { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { refuseTenantBoundCaller } from "../../lib/tenancy/operator-only.js";
import {
  createInBondMovement,
  recordInBondArrival,
  completeInBondMovement,
  evaluateCustodialBondLedger,
  generateElectronicForm7512,
  type InBondCargoItem,
  type InBondMovement,
  type InBondEntryType,
  DEFAULT_CUSTODIAL_BOND_LIMIT,
} from "../../scm/engines/in-bond-cfs-transit.engine.js";
import {
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  buildErrorResponses,
  getErrorMessage,
} from "../../routes/openapi.schemas.js";
import { engineEvaluationService } from "../../services/engine-evaluation.service.js";

const IN_BOND_TAG = [
  "Customs In-Bond Transit (19 CFR Part 18) & CBP Form 7512",
];

// Ephemeral fallback store used strictly when SQLite WAL migrations are absent (isolated unit tests)
const memoryFallbackStore: Map<string, InBondMovement> = new Map();

function extractMovementFromPayload(payload: unknown): InBondMovement | null {
  if (!payload || typeof payload !== "object") return null;
  const candidate = (payload as Record<string, unknown>).movement ?? payload;
  if (
    candidate &&
    typeof candidate === "object" &&
    typeof (candidate as InBondMovement).inBondNumber === "string"
  ) {
    return candidate as InBondMovement;
  }
  return null;
}

/**
 * Reconstructs the latest state of all tracked In-Bond movements from SQLite
 * (`engine_evaluations` ledger), falling back to memory when unmigrated.
 */
async function listPersistedInBondMovements(): Promise<InBondMovement[]> {
  const byNumber = new Map<string, InBondMovement>();
  try {
    const rows = await engineEvaluationService.listEvaluations({
      engineDomain: "IN_BOND_TRANSIT",
      limit: 250,
    });
    for (const row of rows) {
      const movement = extractMovementFromPayload(row.resultPayload);
      if (movement && !byNumber.has(movement.inBondNumber)) {
        byNumber.set(movement.inBondNumber, movement);
      }
    }
  } catch {
    // Fallback below handles isolated Fastify-only unit tests
  }
  for (const [key, movement] of memoryFallbackStore.entries()) {
    if (!byNumber.has(key)) {
      byNumber.set(key, movement);
    }
  }
  return Array.from(byNumber.values());
}

/**
 * Looks up the latest snapshot for a single In-Bond movement number from SQLite or fallback store.
 */
async function findPersistedInBondMovement(
  inBondNumber: string,
): Promise<InBondMovement | null> {
  const cached = memoryFallbackStore.get(inBondNumber);
  try {
    const rows = await engineEvaluationService.listEvaluations({
      engineDomain: "IN_BOND_TRANSIT",
      limit: 250,
    });
    for (const row of rows) {
      if (row.referenceCode === inBondNumber) {
        const movement = extractMovementFromPayload(row.resultPayload);
        if (movement) return movement;
      }
    }
  } catch {
    // Ignore when DB schema is not mounted in unit test
  }
  return cached ?? null;
}

// ============================================================================
// 1. ZOD SCHEMAS FOR ROUTE VALIDATION
// ============================================================================

const CargoItemSchema = z.object({
  commodityDescription: z.string().min(1),
  pieces: z.number().positive(),
  packageType: z.string().min(1),
  grossWeightKg: z.number().positive(),
  customsValueUsd: z.number().nonnegative(),
  htsSubheading: z.string().optional(),
  estimatedDutyUsd: z.number().nonnegative(),
});

const CreateInBondRequestSchema = z.object({
  shipmentId: z.string().optional(),
  dryRun: z.boolean().optional(),
  inBondNumber: z.string().optional(),
  entryType: z.enum(["61", "62", "63"]),
  masterBillOfLading: z.string().min(1),
  houseBillOfLading: z.string().optional(),
  containerNumber: z.string().optional(),
  portOfOrigin: z.string().min(4),
  portOfOriginName: z.string().min(1),
  portOfDestination: z.string().min(4),
  portOfDestinationName: z.string().min(1),
  finalExportPort: z.string().optional(),
  bondedCarrierIrs: z.string().min(1),
  bondedCarrierName: z.string().min(1),
  bondedWarehouseFirms: z.string().min(1),
  departureAuthorizationDate: z.string().min(8),
  cargo: z.array(CargoItemSchema).min(1),
  referenceDate: z.string().optional(),
});

const ArriveInBondRequestSchema = z.object({
  shipmentId: z.string().optional(),
  dryRun: z.boolean().optional(),
  inBondNumber: z.string().min(1),
  arrivalDate: z.string().min(8),
  referenceDate: z.string().optional(),
});

const ExportInBondRequestSchema = z.object({
  shipmentId: z.string().optional(),
  dryRun: z.boolean().optional(),
  inBondNumber: z.string().min(1),
  completionDate: z.string().min(8),
  isExport: z.boolean().default(true),
});

// ============================================================================
// 2. FASTIFY PLUGIN & ROUTE HANDLERS
// ============================================================================

export const inBondRoutes: FastifyPluginAsync = async (fastify) => {
  // The in-bond ledger runs on the operator's own CBP custodial bond and holds
  // every company's movements, so only operator staff may use it.
  fastify.addHook("preHandler", async (_request, reply) => {
    if (refuseTenantBoundCaller(reply, "In-bond custodial movements")) {
      return reply;
    }
  });

  // 1. Create In-Bond Movement & Synthesize Form 7512
  fastify.post(
    "/create",
    {
      schema: {
        summary: "Create US CBP In-Bond movement and electronic Form 7512",
        description:
          "Registers a new US CBP In-Bond movement (IT 61, T&E 62, IE 63), initiates the 30-day transit clock, and generates the electronic Form 7512 / CAMIR manifest envelope.",
        tags: IN_BOND_TAG,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const parsed = CreateInBondRequestSchema.safeParse(request.body);
        if (!parsed.success) {
          return reply.code(400).send({
            error: "Invalid in-bond creation payload",
            details: parsed.error.issues,
          });
        }

        const data = parsed.data;
        const movement = createInBondMovement({
          inBondNumber: data.inBondNumber,
          entryType: data.entryType as InBondEntryType,
          masterBillOfLading: data.masterBillOfLading,
          houseBillOfLading: data.houseBillOfLading,
          containerNumber: data.containerNumber,
          portOfOrigin: data.portOfOrigin,
          portOfOriginName: data.portOfOriginName,
          portOfDestination: data.portOfDestination,
          portOfDestinationName: data.portOfDestinationName,
          finalExportPort: data.finalExportPort,
          bondedCarrierIrs: data.bondedCarrierIrs,
          bondedCarrierName: data.bondedCarrierName,
          bondedWarehouseFirms: data.bondedWarehouseFirms,
          departureAuthorizationDate: data.departureAuthorizationDate,
          cargo: data.cargo as InBondCargoItem[],
          referenceDate: data.referenceDate,
        });

        const form7512 = generateElectronicForm7512(movement);
        if (!data.dryRun) {
          memoryFallbackStore.set(movement.inBondNumber, movement);
        }
        const persistence = await engineEvaluationService.tryRecordEvaluation({
          shipmentId: data.shipmentId,
          dryRun: data.dryRun,
          engineDomain: "IN_BOND_TRANSIT",
          engineAction: "create",
          referenceCode: movement.inBondNumber,
          status: "FILED",
          publishOutboxEvent: true,
          inputPayload: data as unknown as Record<string, unknown>,
          resultPayload: { movement, form7512 } as Record<string, unknown>,
        });

        return reply.code(200).send({
          success: true,
          movement,
          form7512,
          _persistence: persistence,
        });
      } catch (err) {
        fastify.log.error(err, "Failed to create in-bond movement");
        return reply.code(500).send({
          error: "Internal server error creating in-bond movement",
          details: getErrorMessage(err),
        });
      }
    },
  );

  // 2. Record In-Bond Arrival at Destination
  fastify.post(
    "/arrive",
    {
      schema: {
        summary: "Record In-Bond arrival at destination port or CFS",
        description:
          "Records arrival of an In-Bond shipment at the destination port or CFS warehouse, stopping the 30-day transit clock and activating the 15-day export/entry clock.",
        tags: IN_BOND_TAG,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const parsed = ArriveInBondRequestSchema.safeParse(request.body);
        if (!parsed.success) {
          return reply.code(400).send({
            error: "Invalid arrival request payload",
            details: parsed.error.issues,
          });
        }

        const { shipmentId, dryRun, inBondNumber, arrivalDate, referenceDate } =
          parsed.data;
        const movement = await findPersistedInBondMovement(inBondNumber);
        if (!movement) {
          return reply.code(404).send({
            error: `In-Bond number ${inBondNumber} not found`,
          });
        }

        const arrived = recordInBondArrival(
          movement,
          arrivalDate,
          referenceDate,
        );
        if (!dryRun) {
          memoryFallbackStore.set(arrived.inBondNumber, arrived);
        }
        const persistence = await engineEvaluationService.tryRecordEvaluation({
          shipmentId,
          dryRun,
          engineDomain: "IN_BOND_TRANSIT",
          engineAction: "arrive",
          referenceCode: arrived.inBondNumber,
          status: "EVALUATED",
          publishOutboxEvent: true,
          inputPayload: parsed.data as unknown as Record<string, unknown>,
          resultPayload: { movement: arrived } as Record<string, unknown>,
        });

        return reply.code(200).send({
          success: true,
          movement: arrived,
          _persistence: persistence,
        });
      } catch (err) {
        fastify.log.error(err, "Failed to record in-bond arrival");
        return reply.code(500).send({
          error: "Internal server error recording in-bond arrival",
          details: getErrorMessage(err),
        });
      }
    },
  );

  // 3. Complete In-Bond Movement (Export / Entry Liquidation)
  fastify.post(
    "/export",
    {
      schema: {
        summary: "Complete In-Bond movement and release custodial bond",
        description:
          "Records export confirmation (T&E/IE) or entry conversion (IT), releasing the custodial bond reservation.",
        tags: IN_BOND_TAG,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const parsed = ExportInBondRequestSchema.safeParse(request.body);
        if (!parsed.success) {
          return reply.code(400).send({
            error: "Invalid completion request payload",
            details: parsed.error.issues,
          });
        }

        const { shipmentId, dryRun, inBondNumber, completionDate, isExport } =
          parsed.data;
        const movement = await findPersistedInBondMovement(inBondNumber);
        if (!movement) {
          return reply.code(404).send({
            error: `In-Bond number ${inBondNumber} not found`,
          });
        }

        const completed = completeInBondMovement(
          movement,
          completionDate,
          isExport,
        );
        if (!dryRun) {
          memoryFallbackStore.set(completed.inBondNumber, completed);
        }
        const persistence = await engineEvaluationService.tryRecordEvaluation({
          shipmentId,
          dryRun,
          engineDomain: "IN_BOND_TRANSIT",
          engineAction: "export",
          referenceCode: completed.inBondNumber,
          status: "APPROVED",
          publishOutboxEvent: true,
          inputPayload: parsed.data as unknown as Record<string, unknown>,
          resultPayload: { movement: completed } as Record<string, unknown>,
        });

        return reply.code(200).send({
          success: true,
          movement: completed,
          _persistence: persistence,
        });
      } catch (err) {
        fastify.log.error(err, "Failed to complete in-bond movement");
        return reply.code(500).send({
          error: "Internal server error completing in-bond movement",
          details: getErrorMessage(err),
        });
      }
    },
  );

  // 4. Retrieve Active Custodial Bond Ledger & In-Bond List
  fastify.get(
    "/ledger",
    {
      schema: {
        summary:
          "Retrieve active custodial bond ledger and tracked In-Bond movements",
        description:
          "Retrieves the active custodial bond ledger, bond capacity utilization percentage, and all tracked in-bond movements from SQLite.",
        tags: IN_BOND_TAG,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (_request, reply) => {
      try {
        const movements = await listPersistedInBondMovements();
        const ledger = evaluateCustodialBondLedger(
          movements,
          "BOND-CBP-2026-991",
          DEFAULT_CUSTODIAL_BOND_LIMIT,
        );

        return reply.code(200).send({
          success: true,
          ledger,
          movements,
        });
      } catch (err) {
        fastify.log.error(err, "Failed to retrieve in-bond ledger");
        return reply.code(500).send({
          error: "Internal server error retrieving in-bond ledger",
          details: getErrorMessage(err),
        });
      }
    },
  );
};
