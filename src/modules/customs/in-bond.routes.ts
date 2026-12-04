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

const IN_BOND_TAG = [
  "Customs In-Bond Transit (19 CFR Part 18) & CBP Form 7512",
];

// In-memory persistent active store for session demonstrations
const activeInBondStore: Map<string, InBondMovement> = new Map();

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
  inBondNumber: z.string().min(1),
  arrivalDate: z.string().min(8),
  referenceDate: z.string().optional(),
});

const ExportInBondRequestSchema = z.object({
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
        description:
          "Registers a new US CBP In-Bond movement (IT 61, T&E 62, IE 63), initiates the 30-day transit clock, and generates the electronic Form 7512 / CAMIR manifest envelope.",
        tags: IN_BOND_TAG,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 500]),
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

        activeInBondStore.set(movement.inBondNumber, movement);
        const form7512 = generateElectronicForm7512(movement);

        return reply.code(200).send({
          success: true,
          movement,
          form7512,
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
        description:
          "Records arrival of an In-Bond shipment at the destination port or CFS warehouse, stopping the 30-day transit clock and activating the 15-day export/entry clock.",
        tags: IN_BOND_TAG,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 404, 500]),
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

        const { inBondNumber, arrivalDate, referenceDate } = parsed.data;
        const movement = activeInBondStore.get(inBondNumber);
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
        activeInBondStore.set(arrived.inBondNumber, arrived);

        return reply.code(200).send({
          success: true,
          movement: arrived,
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
        description:
          "Records export confirmation (T&E/IE) or entry conversion (IT), releasing the custodial bond reservation.",
        tags: IN_BOND_TAG,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 404, 500]),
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

        const { inBondNumber, completionDate, isExport } = parsed.data;
        const movement = activeInBondStore.get(inBondNumber);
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
        activeInBondStore.set(completed.inBondNumber, completed);

        return reply.code(200).send({
          success: true,
          movement: completed,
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
        description:
          "Retrieves the active custodial bond ledger, bond capacity utilization percentage, and all tracked in-bond movements.",
        tags: IN_BOND_TAG,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([500]),
        },
      },
    },
    async (_request, reply) => {
      try {
        const movements = Array.from(activeInBondStore.values());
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
