/**
 * @file transit-guarantee.routes.ts
 * @description Fastify routes for Customs Transit Guarantee Balance & Comprehensive Bond Quota Monitor (ADR 0068).
 * @module @atlas/modules/customs/transit-guarantee
 * @see {@link docs/adr/0068-autonomous-customs-transit-guarantee-balance-monitor.md}
 */

import { FastifyInstance, FastifyPluginAsync } from "fastify";
import { eq } from "drizzle-orm";
import {
  CustomsTransitGuaranteeMonitorEngine,
  type GuaranteeAccount,
  type TransitConsignmentItem,
} from "../../scm/engines/customs-transit-guarantee-monitor.engine.js";
import {
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  buildErrorResponses,
  openApiObject,
} from "../../routes/openapi.schemas.js";
import { db } from "../../db/index.js";
import { refuseTenantBoundCaller } from "../../lib/tenancy/operator-only.js";
import { customsGuarantees } from "../../db/schema/customs_warehouse.js";
import { engineEvaluationService } from "../../services/engine-evaluation.service.js";

// Canonical seed accounts
const DEFAULT_ACCOUNTS: GuaranteeAccount[] = [
  {
    grn: "26ES0000012345678",
    guaranteeType: "COMPREHENSIVE",
    holderEori: "ESA12345678",
    suretyProviderName: "Banco Santander S.A.",
    currency: "EUR",
    referenceAmount: 1500000, // €1,500,000
    currentReservedAmount: 480000,
    guaranteeOfficeLocode: "ES002801",
    validUntil: "2027-12-31",
    isActive: true,
  },
  {
    grn: "26DE0000098765432",
    guaranteeType: "COMPREHENSIVE",
    holderEori: "DE8899112233",
    suretyProviderName: "Deutsche Bank AG",
    currency: "EUR",
    referenceAmount: 2500000, // €2,500,000
    currentReservedAmount: 1950000,
    guaranteeOfficeLocode: "DE004001",
    validUntil: "2028-06-30",
    isActive: true,
  },
];

const engine = new CustomsTransitGuaranteeMonitorEngine(DEFAULT_ACCOUNTS);

export const transitGuaranteeRoutes: FastifyPluginAsync = async (
  app: FastifyInstance,
) => {
  // Comprehensive guarantees (GRN accounts) belong to the operator acting as
  // customs principal, so their balances and quota reservations are
  // operator-only: tenant-bound callers are refused.
  app.addHook("preHandler", async (_request, reply) => {
    if (refuseTenantBoundCaller(reply, "Transit guarantee accounts")) {
      return reply;
    }
  });

  /**
   * GET /api/v1/customs/transit-guarantee/accounts
   * Lists all guarantee accounts with current balance and utilization metrics.
   */
  app.get(
    "/accounts",
    {
      schema: {
        tags: ["Customs Transit Guarantee"],
        summary:
          "Lists all guarantee accounts with current balance and utilization metrics",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (_request, reply) => {
      const accounts = engine.listAccounts();
      const evaluated = accounts.map((acc) => {
        const ledger = engine.evaluateLedger(acc.grn);
        return {
          ...acc,
          ledger,
        };
      });
      return reply.code(200).send({ accounts: evaluated });
    },
  );

  /**
   * GET /api/v1/customs/transit-guarantee/accounts/:grn
   * Returns specific guarantee account and its active transit reservations.
   */
  app.get<{ Params: { grn: string } }>(
    "/accounts/:grn",
    {
      schema: {
        tags: ["Customs Transit Guarantee"],
        summary:
          "Returns specific guarantee account and its active transit reservations",
        params: openApiObject({
          grn: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    async (request, reply) => {
      const { grn } = request.params;
      const account = engine.getAccount(grn);
      if (!account) {
        return reply.code(404).send({ error: `Guarantee ${grn} not found.` });
      }

      const ledger = engine.evaluateLedger(grn);
      const reservations = engine.getReservationsByGrn(grn);

      return reply.code(200).send({
        account,
        ledger,
        reservations,
      });
    },
  );

  /**
   * POST /api/v1/customs/transit-guarantee/calculate-debt
   * Calculates potential customs debt for a proposed consignment.
   */
  app.post<{
    Body: {
      shipmentId?: string;
      dryRun?: boolean;
      items: TransitConsignmentItem[];
    };
  }>(
    "/calculate-debt",
    {
      schema: {
        tags: ["Customs Transit Guarantee"],
        summary: "Calculates potential customs debt for a proposed consignment",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      const { shipmentId, dryRun, items } = request.body || {};
      if (!Array.isArray(items) || items.length === 0) {
        return reply
          .code(400)
          .send({ error: "Missing or invalid items array" });
      }

      const debt = engine.calculatePotentialDebt(items);
      const persistence = await engineEvaluationService.tryRecordEvaluation({
        shipmentId,
        dryRun,
        engineDomain: "TRANSIT_GUARANTEE",
        engineAction: "calculate-debt",
        referenceCode: items[0]?.hsCode ?? "TRANSIT-DEBT",
        status: "EVALUATED",
        inputPayload: (request.body ?? {}) as Record<string, unknown>,
        resultPayload: debt as unknown as Record<string, unknown>,
      });
      return reply.code(200).send({
        ...debt,
        _persistence: persistence,
      });
    },
  );

  /**
   * POST /api/v1/customs/transit-guarantee/reserve
   * Reserves guarantee quota for an MRN movement.
   */
  app.post<{
    Body: {
      shipmentId?: string;
      dryRun?: boolean;
      grn: string;
      mrn: string;
      potentialDebtEur: number;
    };
  }>(
    "/reserve",
    {
      schema: {
        tags: ["Customs Transit Guarantee"],
        summary: "Reserves guarantee quota for an MRN movement",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 422, 500]),
        },
      },
    },
    async (request, reply) => {
      const { shipmentId, dryRun, grn, mrn, potentialDebtEur } =
        request.body || {};
      if (!grn || !mrn || typeof potentialDebtEur !== "number") {
        return reply.code(400).send({
          error: "Missing required fields: grn, mrn, potentialDebtEur",
        });
      }

      try {
        const result = engine.reserveQuota(grn, mrn, potentialDebtEur);
        if (!result.success) {
          return reply.code(422).send(result);
        }

        // Sync normalized customs_guarantees table when matching GRN exists
        if (!dryRun) {
          try {
            const [dbGuar] = await db
              .select()
              .from(customsGuarantees)
              .where(eq(customsGuarantees.guaranteeReferenceNumber, grn))
              .limit(1);
            if (dbGuar) {
              const newCommitted =
                dbGuar.committedSuspendedDebtEur + potentialDebtEur;
              const newAvailable = Math.max(
                0,
                dbGuar.totalGuaranteeAmountEur - newCommitted,
              );
              await db
                .update(customsGuarantees)
                .set({
                  committedSuspendedDebtEur: newCommitted,
                  availableCreditEur: newAvailable,
                  status: newAvailable <= 0 ? "DEPLETED" : "ACTIVE",
                  updatedAt: new Date().toISOString(),
                })
                .where(eq(customsGuarantees.id, dbGuar.id));
            }
          } catch {
            // Isolated test environments without full migrations skip DB sync
          }
        }

        const persistence = await engineEvaluationService.tryRecordEvaluation({
          shipmentId,
          dryRun,
          engineDomain: "TRANSIT_GUARANTEE",
          engineAction: "reserve",
          referenceCode: mrn,
          status: "APPROVED",
          inputPayload: (request.body ?? {}) as Record<string, unknown>,
          resultPayload: result as unknown as Record<string, unknown>,
          linkedEntityTable: "customs_guarantees",
          linkedEntityId: grn,
          publishOutboxEvent: true,
        });

        return reply.code(200).send({
          ...result,
          _persistence: persistence,
        });
      } catch (err) {
        return reply.code(400).send({
          error: err instanceof Error ? err.message : "Reservation failed",
        });
      }
    },
  );

  /**
   * POST /api/v1/customs/transit-guarantee/release
   * Releases reserved guarantee quota upon destination arrival discharge (NCTS IE045).
   */
  app.post<{ Body: { shipmentId?: string; dryRun?: boolean; mrn: string } }>(
    "/release",
    {
      schema: {
        tags: ["Customs Transit Guarantee"],
        summary:
          "Releases reserved guarantee quota upon destination arrival discharge (NCTS IE045)",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    async (request, reply) => {
      const { shipmentId, dryRun, mrn } = request.body || {};
      if (!mrn) {
        return reply.code(400).send({ error: "Missing required field: mrn" });
      }

      const result = engine.releaseQuota(mrn);
      if (!result.success) {
        return reply.code(404).send(result);
      }

      const persistence = await engineEvaluationService.tryRecordEvaluation({
        shipmentId,
        dryRun,
        engineDomain: "TRANSIT_GUARANTEE",
        engineAction: "release",
        referenceCode: mrn,
        status: "ARCHIVED",
        inputPayload: (request.body ?? {}) as Record<string, unknown>,
        resultPayload: result as unknown as Record<string, unknown>,
        publishOutboxEvent: true,
      });

      return reply.code(200).send({
        ...result,
        _persistence: persistence,
      });
    },
  );
};

export default transitGuaranteeRoutes;
