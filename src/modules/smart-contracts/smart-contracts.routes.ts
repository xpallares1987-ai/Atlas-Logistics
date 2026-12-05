/**
 * @file smart-contracts.routes.ts
 * @description Fastify routes for UNCITRAL MLETR Electronic Bills of Lading (e-BL), DLT Smart Escrow contracts, DCSA/IoT oracle milestone ingestion, cryptographic chain verification, and dispute triggers.
 * @module @atlas/api/modules/smart-contracts/routes
 */

import { FastifyPluginAsync } from "fastify";
import { recordEscrowDeposit, getSmartContractsActiveState } from "./state.js";
import {
  handleListMletr,
  handleIssueMletr,
  handleEndorseMletr,
  handleSurrenderMletr,
  handleVerifyMletr,
} from "./mletr-handlers.js";
import {
  handleGetSmartContractsLedger,
  handleDeployForShipment,
  handleGetSmartContractPresets,
  handleSelectSmartContractPreset,
  handleIngestOracleEvent,
  handleEndorseSmartTitle,
  handleVerifySmartChain,
  handleTriggerSmartDispute,
  handleDepositEscrow,
} from "./escrow-handlers.js";

export { recordEscrowDeposit, getSmartContractsActiveState };
import { z } from "zod";
import { db } from "../../db/index.js";
import * as schema from "../../db/schema/index.js";
import { and, eq, asc } from "drizzle-orm";
import { refuseTenantBoundCaller } from "../../lib/tenancy/operator-only.js";
import { scopeToTenantShipments } from "../../lib/tenancy/tenant-guard.js";
import { MletrLedgerService } from "../../services/mletr/mletr-ledger.service.js";
import {
  BlockchainBlock,
  DigitalBillOfLadingMLETR,
  SmartEscrowContract,
  SMART_CONTRACTS_PRESETS,
  createBlock,
  verifyChainIntegrity,
  endorseEblTitle,
  evaluateSmartEscrowMilestone,
  triggerEscrowDispute,
  EscrowMilestoneKey,
  BlockchainEventType,
} from "@atlas/shared";
import {
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  buildErrorResponses,
  buildParamSchema,
  getErrorMessage,
  openApiObject,
} from "../../routes/openapi.schemas.js";

// ============================================================================
// 1. DOMAIN INTERFACES & VALIDATION SCHEMAS
// ============================================================================

// ============================================================================
// 2. FASTIFY ROUTE PLUGIN REGISTRATION
// ============================================================================

/**
 * True when the MLETR record belongs to one of the caller's shipments.
 * Operators see every record.
 */
async function mletrRecordVisible(recordId: string): Promise<boolean> {
  const scope = scopeToTenantShipments(
    schema.mletrTransferableRecords.shipmentId,
  );
  if (!scope) return true;
  const [row] = await db
    .select({ id: schema.mletrTransferableRecords.id })
    .from(schema.mletrTransferableRecords)
    .where(and(eq(schema.mletrTransferableRecords.id, recordId), scope))
    .limit(1);
  return Boolean(row);
}

/** True when the shipment is one of the caller's. Operators see all. */
async function shipmentVisible(shipmentId: string): Promise<boolean> {
  const scope = scopeToTenantShipments(schema.shipments.id);
  if (!scope) return true;
  const [row] = await db
    .select({ id: schema.shipments.id })
    .from(schema.shipments)
    .where(and(eq(schema.shipments.id, shipmentId), scope))
    .limit(1);
  return Boolean(row);
}

export const smartContractsRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.addHook("preHandler", async (request, reply) => {
    const route = request.routeOptions.url ?? "";
    // The escrow sandbox is one process-wide state every company reads, so
    // only operator staff may drive it.
    if (
      /\/(select-preset|oracle-event|endorse-title|trigger-dispute|deposit-escrow)$/.test(
        route,
      )
    ) {
      if (refuseTenantBoundCaller(reply, "Smart escrow sandbox controls")) {
        return reply;
      }
      return;
    }
    if (!/\/mletr(\/|$)/.test(route)) return;
    // An MLETR record named by id must belong to one of the caller's
    // shipments, whether it comes in the path, the query or the body.
    const recordId =
      (request.params as { recordId?: string } | undefined)?.recordId ??
      (request.query as { recordId?: string } | undefined)?.recordId ??
      (request.body as { recordId?: unknown } | undefined)?.recordId;
    if (typeof recordId === "string" && recordId) {
      if (!(await mletrRecordVisible(recordId))) {
        return reply
          .code(404)
          .send({ success: false, error: "Record not found" });
      }
      return;
    }
    // GET /mletr falls back to the demo shipment when none is named.
    if (request.method === "GET" && /\/mletr$/.test(route)) {
      const shipmentId =
        (request.query as { shipmentId?: string } | undefined)?.shipmentId ||
        "sh_demo_01";
      if (!(await shipmentVisible(shipmentId))) {
        return reply
          .code(404)
          .send({ success: false, error: "Record not found" });
      }
    }
  });
  // 1. GET /api/smart-contracts/mletr
  fastify.get(
    "/mletr",
    {
      schema: {
        tags: ["Smart Contracts", "MLETR"],
        summary:
          "Retrieve UNCITRAL MLETR transferable e-BL record and chain of title",
        querystring: openApiObject({
          shipmentId: { type: "string" },
          recordId: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    handleListMletr,
  );

  // 2. POST /api/smart-contracts/mletr/issue
  fastify.post(
    "/mletr/issue",
    {
      schema: {
        tags: ["Smart Contracts", "MLETR"],
        summary:
          "Issue a new UNCITRAL MLETR transferable electronic transport record",
        body: openApiObject({
          documentId: { type: "string" },
          shipmentId: { type: "string" },
          registryType: { type: "string" },
          documentReference: { type: "string" },
          issuerName: { type: "string" },
          consigneeName: { type: "string" },
          signerName: { type: "string" },
          signerTitle: { type: "string" },
          details: { type: "string" },
        }),
        response: {
          201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleIssueMletr,
  );

  // 3. POST /api/smart-contracts/mletr/endorse
  fastify.post(
    "/mletr/endorse",
    {
      schema: {
        tags: ["Smart Contracts", "MLETR"],
        summary: "Endorse title or pledge an MLETR electronic record",
        body: openApiObject({
          recordId: { type: "string" },
          toParty: { type: "string" },
          toRole: { type: "string" },
          transferType: { type: "string" },
          signerName: { type: "string" },
          signerTitle: { type: "string" },
          details: { type: "string" },
          metadata: { type: "object", additionalProperties: true },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleEndorseMletr,
  );

  // 4. POST /api/smart-contracts/mletr/surrender
  fastify.post(
    "/mletr/surrender",
    {
      schema: {
        tags: ["Smart Contracts", "MLETR"],
        summary:
          "Surrender MLETR electronic record to carrier for cargo release",
        body: openApiObject({
          recordId: { type: "string" },
          carrierName: { type: "string" },
          signerName: { type: "string" },
          notes: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleSurrenderMletr,
  );

  // 5. GET /api/smart-contracts/mletr/verify/:recordId
  fastify.get(
    "/mletr/verify/:recordId",
    {
      schema: {
        tags: ["Smart Contracts", "MLETR"],
        summary: "Verify cryptographic hash-chain integrity of an MLETR record",
        params: buildParamSchema("recordId", "MLETR transferable record ID"),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleVerifyMletr,
  );

  // 6. GET /api/smart-contracts/ledger (supports ?shipmentId=...)
  fastify.get(
    "/ledger",
    {
      schema: {
        tags: ["Smart Contracts"],
        summary:
          "Retrieve Smart Escrow contract state, e-BL status, and DLT block ledger",
        querystring: openApiObject({
          shipmentId: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    handleGetSmartContractsLedger,
  );

  // 7. POST /api/smart-contracts/deploy-for-shipment
  fastify.post(
    "/deploy-for-shipment",
    {
      schema: {
        tags: ["Smart Contracts"],
        summary:
          "Deploy a Smart Escrow contract and genesis block for a shipment",
        body: openApiObject({
          shipmentId: { type: "string" },
          escrowAmountEur: { type: "number" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    handleDeployForShipment,
  );

  // 8. GET /api/smart-contracts/presets
  fastify.get(
    "/presets",
    {
      schema: {
        tags: ["Smart Contracts"],
        summary: "List Smart Contract and MLETR simulation scenario presets",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    handleGetSmartContractPresets,
  );

  // 9. POST /api/smart-contracts/select-preset
  fastify.post(
    "/select-preset",
    {
      schema: {
        tags: ["Smart Contracts"],
        summary: "Switch active Smart Escrow simulation scenario preset",
        body: openApiObject({
          scenarioId: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    handleSelectSmartContractPreset,
  );

  // 10. POST /api/smart-contracts/oracle-event
  fastify.post(
    "/oracle-event",
    {
      schema: {
        tags: ["Smart Contracts"],
        summary:
          "Ingest DCSA or IoT oracle milestone event into Smart Escrow ledger",
        body: openApiObject({
          milestoneKey: { type: "string" },
          sender: { type: "string" },
          details: { type: "string" },
          iotTelemetry: { type: "object", additionalProperties: true },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleIngestOracleEvent,
  );

  // 11. POST /api/smart-contracts/endorse-title
  fastify.post(
    "/endorse-title",
    {
      schema: {
        tags: ["Smart Contracts"],
        summary:
          "Endorse e-BL title in active Smart Escrow contract and SQLite MLETR ledger",
        body: openApiObject({
          toParty: { type: "string" },
          transferType: { type: "string" },
          signerName: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleEndorseSmartTitle,
  );

  // 12. POST /api/smart-contracts/verify-chain
  fastify.post(
    "/verify-chain",
    {
      schema: {
        tags: ["Smart Contracts"],
        summary:
          "Verify cryptographic block-chain integrity of active Smart Escrow ledger",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    handleVerifySmartChain,
  );

  // 13. POST /api/smart-contracts/trigger-dispute
  fastify.post(
    "/trigger-dispute",
    {
      schema: {
        tags: ["Smart Contracts"],
        summary:
          "Trigger Smart Escrow contract dispute and freeze settlement funds",
        body: openApiObject({
          reason: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleTriggerSmartDispute,
  );

  // 14. POST /api/smart-contracts/deposit-escrow
  fastify.post(
    "/deposit-escrow",
    {
      schema: {
        tags: ["Smart Contracts"],
        summary:
          "Record escrow fund deposit block in active Smart Escrow ledger",
        body: openApiObject({
          contractId: { type: "string" },
          eblNumber: { type: "string" },
          sender: { type: "string" },
          amountUsd: { type: "number" },
          details: { type: "string" },
          metadata: { type: "object", additionalProperties: true },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleDepositEscrow,
  );
};

// ============================================================================
// 3. EXPORTED ESCROW LEDGER HELPERS
// ============================================================================

export default smartContractsRoutes;
