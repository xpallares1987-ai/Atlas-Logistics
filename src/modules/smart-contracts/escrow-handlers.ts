/**
 * @file escrow-handlers.ts
 * @description Handlers for DLT smart escrow deployment, IoT oracle ingestion, chain verification, and disputes.
 * @module @atlas/api/modules/smart-contracts/escrow-handlers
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
  getSmartContractsActiveState,
  setSmartContractsActiveState,
  recordEscrowDeposit,
  SelectPresetSchema,
  IngestOracleEventSchema,
  EndorseTitleSchema,
  TriggerDisputeSchema,
  type EscrowConditionRecord,
  type EscrowDepositBody,
  type EblTransferType,
  type MletrEndorseInput,
} from "./state.js";

export async function handleGetSmartContractsLedger(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const { shipmentId } = request.query as { shipmentId?: string };

  if (shipmentId) {
    const [contract] = await db
      .select()
      .from(schema.smartEscrowContracts)
      .where(eq(schema.smartEscrowContracts.shipmentId, shipmentId))
      .limit(1);

    if (contract) {
      const blocks = await db
        .select()
        .from(schema.blockchainBlocks)
        .where(eq(schema.blockchainBlocks.contractId, contract.id))
        .orderBy(asc(schema.blockchainBlocks.blockNumber));

      const formattedLedger: BlockchainBlock[] = blocks.map((b) => ({
        blockNumber: b.blockNumber,
        timestamp: b.timestamp,
        prevHash: b.previousHash,
        txHash: b.blockHash,
        merkleRoot:
          "0000000000000000000000000000000000000000000000000000000000000000",
        payload: JSON.parse(b.payloadDataJson),
        signature: `ecdsa:${b.signer}`,
        gasUsed: 21000,
        nonce: 1000 + b.blockNumber,
      }));

      const chainVerification = verifyChainIntegrity(formattedLedger);
      const parsedMilestones = JSON.parse(contract.milestonesDataJson);
      const parsedEbl = JSON.parse(contract.eblDataJson);
      const conditions: EscrowConditionRecord[] = Array.isArray(
        parsedMilestones?.conditions,
      )
        ? (parsedMilestones.conditions as EscrowConditionRecord[])
        : [
            {
              milestoneKey: "EBL_ISSUED" as const,
              description:
                parsedMilestones?.EBL_ISSUED?.title ||
                "Emisión y registro del e-BL en el Ledger DLT MLETR",
              isCompleted: !!parsedMilestones?.EBL_ISSUED?.completed,
              completedAt: parsedMilestones?.EBL_ISSUED?.completedAt,
              verificationSource: "Carrier Signing Authority",
            },
            {
              milestoneKey: "VESSEL_DEPARTED" as const,
              description:
                parsedMilestones?.VESSEL_DEPARTED?.title ||
                "Zarpada de buque confirmada por telemetría AIS portuaria",
              isCompleted: !!parsedMilestones?.VESSEL_DEPARTED?.completed,
              completedAt: parsedMilestones?.VESSEL_DEPARTED?.completedAt,
              verificationSource: "DCSA Port Authority Oracle",
            },
            {
              milestoneKey: "SEAL_VERIFIED" as const,
              description:
                parsedMilestones?.SEAL_VERIFIED?.title ||
                "Inspección de precinto ISO 17712 intacto sin alertas de violación",
              isCompleted: !!parsedMilestones?.SEAL_VERIFIED?.completed,
              completedAt: parsedMilestones?.SEAL_VERIFIED?.completedAt,
              verificationSource: "IoT Telemetry Smart Gateway",
            },
            {
              milestoneKey: "CUSTOMS_CLEARED" as const,
              description:
                parsedMilestones?.CUSTOMS_CLEARED?.title ||
                "Despacho Aduanero con Certificado Pre-Despacho",
              isCompleted: !!parsedMilestones?.CUSTOMS_CLEARED?.completed,
              completedAt: parsedMilestones?.CUSTOMS_CLEARED?.completedAt,
              verificationSource: "SAT Customs Node",
            },
            {
              milestoneKey: "DISCHARGED_PORT" as const,
              description:
                parsedMilestones?.DISCHARGED_PORT?.title ||
                "Descarga en terminal portuaria y confirmación de Gate-In / Gate-Out",
              isCompleted: !!parsedMilestones?.DISCHARGED_PORT?.completed,
              completedAt: parsedMilestones?.DISCHARGED_PORT?.completedAt,
              verificationSource: "Terminal Operating System (TOS)",
            },
            {
              milestoneKey: "PROOF_OF_DELIVERY" as const,
              description:
                parsedMilestones?.PROOF_OF_DELIVERY?.title ||
                "Prueba de entrega (POD) firmada criptográficamente por consignatario",
              isCompleted: !!parsedMilestones?.PROOF_OF_DELIVERY?.completed,
              completedAt: parsedMilestones?.PROOF_OF_DELIVERY?.completedAt,
              verificationSource: "Consignee Digital e-CMR",
            },
          ];

      const mletrData =
        await MletrLedgerService.findRecordByShipmentId(shipmentId);
      const eblEndorsements =
        mletrData && mletrData.blocks.length > 0
          ? mletrData.blocks.map((b) => ({
              endorsementId: b.id,
              fromParty: b.fromParty,
              toParty: b.toParty,
              timestamp: b.createdAt
                ? new Date(b.createdAt).toISOString()
                : new Date().toISOString(),
              transferType: b.transferType as EblTransferType,
              digitalSignature: b.signature,
              transactionHash: b.txHash,
            }))
          : parsedEbl?.endorsements || parsedEbl?.endorsementChain || [];

      const enrichedEbl = mletrData
        ? {
            ...parsedEbl,
            eblNumber:
              mletrData.record.documentReference || parsedEbl.eblNumber,
            currentTitleHolder:
              mletrData.record.currentHolder || parsedEbl.currentTitleHolder,
            status:
              mletrData.record.status === "SURRENDERED"
                ? "SURRENDERED"
                : mletrData.record.totalEndorsements > 0
                  ? "ENDORSED"
                  : "ISSUED",
            endorsements: eblEndorsements,
            electronicRecordHash:
              mletrData.record.genesisHash || parsedEbl.electronicRecordHash,
          }
        : {
            ...parsedEbl,
            endorsements: eblEndorsements,
          };

      return {
        success: true,
        scenarioId: contract.id,
        title: contract.title,
        description: contract.description,
        ebl: enrichedEbl,
        escrow: {
          contractId: contract.id,
          eblNumber: parsedEbl.eblNumber || "BL-ATLS-2026-67116",
          totalAmountUsd: contract.escrowAmountEur,
          currency: "EUR",
          payerName: contract.consigneeName,
          beneficiaryName: contract.shipperName,
          escrowBankOrVault: "Atlas Vault Smart Escrow Node (Multi-Sig 2/3)",
          fundedAt: new Date(contract.createdAt).toISOString(),
          status: contract.escrowStatus as SmartEscrowContract["status"],
          conditions,
          releasedAmountUsd:
            (conditions.filter((c) => c.isCompleted).length *
              contract.escrowAmountEur) /
            conditions.length,
          disputeReason: contract.disputeReason,
        },
        ledger: formattedLedger,
        chainVerification,
      };
    }
  }

  const chainVerification = verifyChainIntegrity(
    getSmartContractsActiveState().ledger,
  );
  return {
    success: true,
    scenarioId: getSmartContractsActiveState().scenarioId,
    title: getSmartContractsActiveState().title,
    description: getSmartContractsActiveState().description,
    ebl: getSmartContractsActiveState().ebl,
    escrow: getSmartContractsActiveState().escrow,
    ledger: getSmartContractsActiveState().ledger,
    chainVerification,
  };
}

export async function handleDeployForShipment(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const { shipmentId, escrowAmountEur } = request.body as {
    shipmentId: string;
    escrowAmountEur?: number;
  };
  if (!shipmentId) {
    return reply.status(400).send({ error: "shipmentId is required" });
  }

  const [shipment] = await db
    .select()
    .from(schema.shipments)
    .where(eq(schema.shipments.id, shipmentId))
    .limit(1);

  if (!shipment) {
    return reply
      .status(404)
      .send({ error: `Shipment not found: ${shipmentId}` });
  }

  const contractId = `sc_${shipment.id}`;
  const amount = escrowAmountEur || 145000;

  const eblData = {
    eblNumber: `BL-ATLS-2026-${shipment.id.replace(/\D/g, "") || "67116"}`,
    carrier: "MSC Mediterranean Shipping Company",
    carrierScac: "MSCU",
    shipper: "Iberia Global Exports S.L.",
    consignee: "American Logistic Hub LLC",
    titleHolder: "Iberia Global Exports S.L.",
    vesselName: shipment.vesselName || "MSC OSCAR",
    voyageNumber: shipment.voyageNumber || "VOY-2026-88",
    portOfLoading: shipment.origin || "CNSHA",
    portOfDischarge: shipment.destination || "ESVLC",
    containerNumber: "MSKU9284712",
    issueDate: new Date().toISOString(),
    status: "ISSUED",
    endorsementChain: [
      {
        fromParty: "MSC Mediterranean Shipping Company",
        toParty: "Iberia Global Exports S.L.",
        timestamp: new Date().toISOString(),
        transferType: "SPECIAL_ENDORSEMENT",
      },
    ],
  };

  const milestonesData = {
    EBL_ISSUED: {
      title: "Emisión de Conocimiento Digital (e-BL)",
      percentage: 20,
      amountEur: amount * 0.2,
      completed: true,
      completedAt: new Date().toISOString(),
    },
    VESSEL_DEPARTED: {
      title: "Zarpe del Buque de Origen (DCSA 315 / VD)",
      percentage: 30,
      amountEur: amount * 0.3,
      completed: false,
    },
    SEAL_VERIFIED: {
      title: "Verificación Telemática de Precinto IoT",
      percentage: 15,
      amountEur: amount * 0.15,
      completed: false,
    },
    CUSTOMS_CLEARED: {
      title: "Levante Aduanero de Importación (Circuito Verde DUA)",
      percentage: 15,
      amountEur: amount * 0.15,
      completed: false,
    },
    DISCHARGED_PORT: {
      title: "Descarga en Muelle y Entrada en Terminal",
      percentage: 10,
      amountEur: amount * 0.1,
      completed: false,
    },
    PROOF_OF_DELIVERY: {
      title: "Entrega Final y Cierre e-CMR / e-BL",
      percentage: 10,
      amountEur: amount * 0.1,
      completed: false,
    },
  };

  const contractRecord = {
    id: contractId,
    shipmentId: shipment.id,
    title: `Contrato Escrow Inteligente MLETR - ${shipment.origin || "CNSHA"} a ${shipment.destination || "ESVLC"}`,
    description:
      "Liquidacion automatizada de flete sujeta a oraculos DCSA y despacho DUA.",
    carrierScac: "MSCU",
    shipperName: "Iberia Global Exports S.L.",
    consigneeName: "American Logistic Hub LLC",
    escrowAmountEur: amount,
    escrowStatus: "FUNDED" as const,
    disputeReason: null,
    eblDataJson: JSON.stringify(eblData),
    milestonesDataJson: JSON.stringify(milestonesData),
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  await db
    .insert(schema.smartEscrowContracts)
    .values(contractRecord)
    .onConflictDoUpdate({
      target: schema.smartEscrowContracts.id,
      set: contractRecord,
    });

  const genesisBlockRecord = {
    id: `blk_${shipment.id}_0`,
    contractId: contractId,
    blockNumber: 0,
    timestamp: new Date().toISOString(),
    previousHash:
      "0000000000000000000000000000000000000000000000000000000000000000",
    blockHash:
      "e4a2c9183d719280b1e42847c92b8d00923184912839b1a0942c718293849182",
    eventType: "EBL_ISSUED",
    payloadDataJson: JSON.stringify({
      milestone: "EBL_ISSUED",
      actor: "MSC Mediterranean Shipping Company",
      details:
        "Conocimiento de embarque electrónico emitido bajo ley modelo MLETR.",
    }),
    signer: "MSCU-OFFICIAL-KEY-2026",
    createdAt: Date.now(),
  };

  await db
    .insert(schema.blockchainBlocks)
    .values(genesisBlockRecord)
    .onConflictDoUpdate({
      target: schema.blockchainBlocks.id,
      set: genesisBlockRecord,
    });

  return reply.status(200).send({
    success: true,
    contract: contractRecord,
    genesisBlock: genesisBlockRecord,
  });
}

export async function handleGetSmartContractPresets(
  _request: FastifyRequest,
  reply: FastifyReply,
) {
  return {
    success: true,
    presets: SMART_CONTRACTS_PRESETS,
  };
}

export async function handleSelectSmartContractPreset(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const { scenarioId } = SelectPresetSchema.parse(request.body);
    const preset = SMART_CONTRACTS_PRESETS[scenarioId];
    if (!preset) {
      return reply
        .code(404)
        .send({ success: false, error: "Escenario no encontrado" });
    }
    setSmartContractsActiveState({
      scenarioId: preset.scenarioId,
      title: preset.title,
      description: preset.description,
      ebl: { ...preset.ebl, endorsements: [...preset.ebl.endorsements] },
      escrow: {
        ...preset.escrow,
        conditions: [...preset.escrow.conditions],
      },
      ledger: [...preset.ledger],
    });

    return reply.send({
      success: true,
      data: getSmartContractsActiveState(),
    });
  } catch (err: unknown) {
    return reply
      .code(400)
      .send({ success: false, error: getErrorMessage(err) });
  }
}

export async function handleIngestOracleEvent(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const parsed = IngestOracleEventSchema.parse(request.body);

    const lastBlock =
      getSmartContractsActiveState().ledger[
        getSmartContractsActiveState().ledger.length - 1
      ];
    const newBlockNumber = lastBlock ? lastBlock.blockNumber + 1 : 1;
    const prevHash = lastBlock
      ? lastBlock.txHash
      : "0000000000000000000000000000000000000000000000000000000000000000";

    let eventType: BlockchainEventType = "TELEMETRY_PING";
    if (parsed.milestoneKey === "VESSEL_DEPARTED")
      eventType = "VESSEL_DEPARTED";
    if (parsed.milestoneKey === "SEAL_VERIFIED") eventType = "SEAL_INSPECTED";
    if (parsed.milestoneKey === "CUSTOMS_CLEARED")
      eventType = "CUSTOMS_CLEARED";
    if (parsed.milestoneKey === "DISCHARGED_PORT")
      eventType = "CONTAINER_DISCHARGED";
    if (parsed.milestoneKey === "PROOF_OF_DELIVERY")
      eventType = "PROOF_OF_DELIVERY";

    const newBlock = createBlock(newBlockNumber, prevHash, {
      event: eventType,
      contractId: getSmartContractsActiveState().escrow.contractId,
      eblNumber: getSmartContractsActiveState().ebl.eblNumber,
      containerNo: getSmartContractsActiveState().ebl.containerNumber,
      sender: parsed.sender,
      details: parsed.details,
      iotTelemetry: parsed.iotTelemetry,
    });

    const evaluation = evaluateSmartEscrowMilestone(
      getSmartContractsActiveState().escrow,
      parsed.milestoneKey,
      parsed.sender,
      newBlockNumber,
    );

    getSmartContractsActiveState().ledger.push(newBlock);
    getSmartContractsActiveState().escrow = evaluation.updatedContract;

    if (evaluation.isAutoSettled) {
      const settlementBlock = createBlock(newBlockNumber + 1, newBlock.txHash, {
        event: "SMART_CONTRACT_SETTLEMENT",
        contractId: getSmartContractsActiveState().escrow.contractId,
        eblNumber: getSmartContractsActiveState().ebl.eblNumber,
        sender: "Atlas Smart Escrow VM",
        details: `Liquidación automática ejecutada: $${getSmartContractsActiveState().escrow.releasedAmountUsd.toLocaleString()} USD transferidos al beneficiario ${getSmartContractsActiveState().escrow.beneficiaryName}.`,
        metadata: {
          settlementTxHash:
            getSmartContractsActiveState().escrow.settlementTxHash,
        },
      });
      getSmartContractsActiveState().ledger.push(settlementBlock);
      getSmartContractsActiveState().ebl.status = "SURRENDERED";
    }

    return reply.send({
      success: true,
      data: {
        block: newBlock,
        escrow: getSmartContractsActiveState().escrow,
        ebl: getSmartContractsActiveState().ebl,
        isAutoSettled: evaluation.isAutoSettled,
      },
    });
  } catch (err: unknown) {
    return reply
      .code(400)
      .send({ success: false, error: getErrorMessage(err) });
  }
}

export async function handleEndorseSmartTitle(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const parsed = EndorseTitleSchema.parse(request.body);
    const { updatedEbl, endorsementRecord } = endorseEblTitle(
      getSmartContractsActiveState().ebl,
      parsed.toParty,
      parsed.transferType,
      parsed.signerName ||
        getSmartContractsActiveState().ebl.currentTitleHolder,
    );

    getSmartContractsActiveState().ebl = updatedEbl;

    const lastBlock =
      getSmartContractsActiveState().ledger[
        getSmartContractsActiveState().ledger.length - 1
      ];
    const newBlockNumber = lastBlock ? lastBlock.blockNumber + 1 : 1;
    const prevHash = lastBlock
      ? lastBlock.txHash
      : "0000000000000000000000000000000000000000000000000000000000000000";

    const endorsementBlock = createBlock(newBlockNumber, prevHash, {
      event: "TITLE_ENDORSED",
      eblNumber: getSmartContractsActiveState().ebl.eblNumber,
      sender: endorsementRecord.fromParty,
      details: `Endoso de título e-BL (Ley Modelo MLETR) transmitido a favor de: ${parsed.toParty}.`,
      metadata: { endorsement: endorsementRecord },
    });

    getSmartContractsActiveState().ledger.push(endorsementBlock);

    try {
      const shipmentId =
        (request.query as { shipmentId?: string })?.shipmentId || "sh_demo_01";
      const existingMletr =
        await MletrLedgerService.findRecordByShipmentId(shipmentId);
      if (existingMletr) {
        const mappedTransferType: MletrEndorseInput["transferType"] =
          parsed.transferType === "PLEDGE_TO_BANK"
            ? "PLEDGE_TO_BANK"
            : "SPECIAL_ENDORSEMENT";
        await MletrLedgerService.endorseRecord({
          recordId: existingMletr.record.id,
          toParty: parsed.toParty,
          toRole:
            parsed.transferType === "PLEDGE_TO_BANK" ? "BANK" : "CONSIGNEE",
          transferType: mappedTransferType,
          signerName: parsed.signerName || existingMletr.record.currentHolder,
          details: `Endoso de título e-BL MLETR transmitido a favor de: ${parsed.toParty}.`,
        });
      }
    } catch {
      // Defensive synchronization fallback
    }

    return reply.send({
      success: true,
      data: {
        ebl: getSmartContractsActiveState().ebl,
        endorsement: endorsementRecord,
        block: endorsementBlock,
      },
    });
  } catch (err: unknown) {
    return reply
      .code(400)
      .send({ success: false, error: getErrorMessage(err) });
  }
}

export async function handleVerifySmartChain(
  _request: FastifyRequest,
  reply: FastifyReply,
) {
  const verification = verifyChainIntegrity(
    getSmartContractsActiveState().ledger,
  );
  return {
    success: true,
    verification,
    totalBlocks: getSmartContractsActiveState().ledger.length,
  };
}

export async function handleTriggerSmartDispute(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const { reason } = TriggerDisputeSchema.parse(request.body);
    getSmartContractsActiveState().escrow = triggerEscrowDispute(
      getSmartContractsActiveState().escrow,
      reason,
    );

    const lastBlock =
      getSmartContractsActiveState().ledger[
        getSmartContractsActiveState().ledger.length - 1
      ];
    const newBlockNumber = lastBlock ? lastBlock.blockNumber + 1 : 1;
    const prevHash = lastBlock
      ? lastBlock.txHash
      : "0000000000000000000000000000000000000000000000000000000000000000";

    const disputeBlock = createBlock(newBlockNumber, prevHash, {
      event: "ESCROW_DISPUTED",
      contractId: getSmartContractsActiveState().escrow.contractId,
      eblNumber: getSmartContractsActiveState().ebl.eblNumber,
      sender: "Security Oracle Guardian",
      details: `Disputa contractual registrada: ${reason}. Fondos congelados preventivamente.`,
    });

    getSmartContractsActiveState().ledger.push(disputeBlock);

    return reply.send({
      success: true,
      data: {
        escrow: getSmartContractsActiveState().escrow,
        block: disputeBlock,
      },
    });
  } catch (err: unknown) {
    return reply
      .code(400)
      .send({ success: false, error: getErrorMessage(err) });
  }
}

export async function handleDepositEscrow(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const body = (request.body as EscrowDepositBody | undefined) || {};
    const block = recordEscrowDeposit({
      contractId: body.contractId || `escrow_${Date.now()}`,
      eblNumber: body.eblNumber || `EBL-${Date.now()}`,
      sender: body.sender || "Client Shipper",
      amountUsd: Number(body.amountUsd || 2500),
      details:
        body.details ||
        "Depósito en garantía contractual bloqueado para reserva de flete.",
      metadata: body.metadata,
    });

    return reply.send({
      success: true,
      data: {
        escrow: getSmartContractsActiveState().escrow,
        block,
      },
    });
  } catch (err: unknown) {
    return reply
      .code(400)
      .send({ success: false, error: getErrorMessage(err) });
  }
}
