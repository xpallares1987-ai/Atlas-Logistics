/**
 * @file mletr-handlers.ts
 * @description Handlers for UNCITRAL MLETR electronic transferable records (list, issue, endorse, surrender, verify).
 * @module @atlas/api/modules/smart-contracts/mletr-handlers
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

import { FastifyReply, FastifyRequest } from "fastify";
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
import {
  MletrIssueSchema,
  MletrEndorseSchema,
  MletrSurrenderSchema,
  type AuthenticatedUser,
  type MletrEndorseInput,
} from "./state.js";

export async function handleListMletr(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const { shipmentId, recordId } = request.query as {
      shipmentId?: string;
      recordId?: string;
    };

    if (recordId) {
      const data = await MletrLedgerService.getRecordWithLedger(recordId);
      if (!data)
        return reply
          .code(404)
          .send({ success: false, error: "Record not found" });
      return reply.send({ success: true, data });
    }

    const targetShipmentId = shipmentId || "sh_demo_01";
    let data =
      await MletrLedgerService.findRecordByShipmentId(targetShipmentId);

    if (!data && targetShipmentId === "sh_demo_01") {
      const created = await MletrLedgerService.createTransferableRecord({
        shipmentId: "sh_demo_01",
        documentReference: "HBL-BK-2026-67116",
        registryType: "ELECTRONIC_BILL_OF_LADING",
        issuerName: "Global Industrial Exporter S.L.",
        consigneeName: "Atlas International Consignee Corp",
        signerName: "Carlos Delgado (Export Compliance Officer)",
        signerTitle: "LEGAL_REPRESENTATIVE_EXPORTER",
        details:
          "Genesis e-BL issued under UNCITRAL MLETR Model Law. Initial holder: Global Industrial Exporter S.L.",
      });

      await MletrLedgerService.endorseRecord({
        recordId: created.recordId,
        toParty: "Banco Santander S.A. - Trade Finance Operations",
        toRole: "BANK",
        transferType: "PLEDGE_TO_BANK",
        signerName: "Carlos Delgado",
        signerTitle: "EXPORTER_TRADE_DIRECTOR",
        details:
          "Title pledged in escrow under UCP 600 Letter of Credit LC-2026-BCN9921.",
      });

      data = await MletrLedgerService.findRecordByShipmentId("sh_demo_01");
    }

    return reply.send({ success: true, data });
  } catch (err: unknown) {
    return reply
      .code(500)
      .send({ success: false, error: getErrorMessage(err) });
  }
}

export async function handleIssueMletr(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const parsed = MletrIssueSchema.parse(request.body);
    const user = (request as FastifyRequest & { user?: AuthenticatedUser })
      .user;
    const signer =
      parsed.signerName || user?.username || user?.id || parsed.issuerName;
    const result = await MletrLedgerService.createTransferableRecord({
      ...parsed,
      signerName: signer,
    });
    return reply.code(201).send({ success: true, data: result });
  } catch (err: unknown) {
    return reply
      .code(400)
      .send({ success: false, error: getErrorMessage(err) });
  }
}

export async function handleEndorseMletr(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const parsed = MletrEndorseSchema.parse(request.body);
    const user = (request as FastifyRequest & { user?: AuthenticatedUser })
      .user;
    const signer =
      parsed.signerName ||
      user?.username ||
      user?.id ||
      "Trade Finance Specialist";
    const result = await MletrLedgerService.endorseRecord({
      recordId: parsed.recordId,
      toParty: parsed.toParty,
      toRole: parsed.toRole,
      transferType: parsed.transferType,
      signerName: signer,
      signerTitle: parsed.signerTitle,
      details: parsed.details,
      metadata: parsed.metadata,
    });
    return reply.send({ success: true, data: result });
  } catch (err: unknown) {
    return reply
      .code(400)
      .send({ success: false, error: getErrorMessage(err) });
  }
}

export async function handleSurrenderMletr(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const parsed = MletrSurrenderSchema.parse(request.body);
    const user = (request as FastifyRequest & { user?: AuthenticatedUser })
      .user;
    const signer =
      parsed.signerName ||
      user?.username ||
      user?.id ||
      "Consignee Clearing Agent";
    const result = await MletrLedgerService.surrenderRecord(
      parsed.recordId,
      parsed.carrierName || "MSC Mediterranean Shipping Co.",
      signer,
      parsed.notes,
    );
    return reply.send({ success: true, data: result });
  } catch (err: unknown) {
    return reply
      .code(400)
      .send({ success: false, error: getErrorMessage(err) });
  }
}

export async function handleVerifyMletr(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const { recordId } = request.params as { recordId: string };
    const verification =
      await MletrLedgerService.verifyChainIntegrity(recordId);
    return reply.send({ success: true, data: verification });
  } catch (err: unknown) {
    return reply
      .code(400)
      .send({ success: false, error: getErrorMessage(err) });
  }
}
