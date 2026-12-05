/**
 * @file state.ts
 * @description Shared MLETR/Escrow Zod schemas, interfaces, and in-memory contract ledger state.
 * @module @atlas/api/modules/smart-contracts/state
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

import { z } from "zod";
import { MletrLedgerService } from "../../services/mletr/mletr-ledger.service.js";
import {
  BlockchainBlock,
  DigitalBillOfLadingMLETR,
  SMART_CONTRACTS_PRESETS,
  createBlock,
  EscrowMilestoneKey,
} from "@atlas/shared";

export interface AuthenticatedUser {
  id?: string;
  username?: string;
}

export interface EscrowConditionRecord {
  milestoneKey: EscrowMilestoneKey;
  description: string;
  isCompleted: boolean;
  completedAt?: string;
  verificationSource: string;
}

export interface EscrowDepositBody {
  contractId?: string;
  eblNumber?: string;
  sender?: string;
  amountUsd?: number | string;
  details?: string;
  metadata?: Record<string, unknown>;
}

export type EblTransferType =
  DigitalBillOfLadingMLETR["endorsements"][number]["transferType"];
export type MletrEndorseInput = Parameters<
  typeof MletrLedgerService.endorseRecord
>[0];

// In-memory active contract state initialized to Shanghai-Valencia full flow
let activeState = {
  ...SMART_CONTRACTS_PRESETS.shanghai_valencia_full_success,
};

export const SelectPresetSchema = z.object({
  scenarioId: z.enum([
    "shanghai_valencia_full_success",
    "mletr_bank_endorsement",
    "tampered_seal_dispute",
  ]),
});

export const IngestOracleEventSchema = z.object({
  milestoneKey: z.enum([
    "EBL_ISSUED",
    "VESSEL_DEPARTED",
    "SEAL_VERIFIED",
    "CUSTOMS_CLEARED",
    "DISCHARGED_PORT",
    "PROOF_OF_DELIVERY",
  ] as [EscrowMilestoneKey, ...EscrowMilestoneKey[]]),
  sender: z.string().min(2),
  details: z.string().min(3),
  iotTelemetry: z
    .object({
      temperatureCelsius: z.number().optional(),
      humidityPercent: z.number().optional(),
      batteryPercent: z.number().optional(),
      isoSealNumber: z.string().optional(),
      sealStatus: z.enum(["INTACT", "TAMPERED", "VERIFIED"]),
    })
    .optional(),
});

export const EndorseTitleSchema = z.object({
  toParty: z.string().min(2),
  transferType: z
    .enum(["SPECIAL_ENDORSEMENT", "PLEDGE_TO_BANK", "BLANK_ENDORSEMENT"])
    .default("SPECIAL_ENDORSEMENT"),
  signerName: z.string().optional(),
});

export const TriggerDisputeSchema = z.object({
  reason: z.string().min(5),
});

export const MletrIssueSchema = z.object({
  documentId: z.string().optional(),
  shipmentId: z.string().min(1),
  registryType: z
    .enum([
      "ELECTRONIC_BILL_OF_LADING",
      "ELECTRONIC_AIR_WAYBILL",
      "ELECTRONIC_CMR",
    ])
    .optional(),
  documentReference: z.string().min(1),
  issuerName: z.string().min(1),
  consigneeName: z.string().min(1),
  signerName: z.string().optional(),
  signerTitle: z.string().optional(),
  details: z.string().optional(),
});

export const MletrEndorseSchema = z.object({
  recordId: z.string().min(1),
  toParty: z.string().min(1),
  toRole: z
    .enum(["SHIPPER", "BANK", "CONSIGNEE", "CARRIER"])
    .default("CONSIGNEE"),
  transferType: z
    .enum([
      "ORIGINAL_ISSUE",
      "PLEDGE_TO_BANK",
      "SPECIAL_ENDORSEMENT",
      "SURRENDER_FOR_RELEASE",
      "VOID_RECORD",
    ])
    .default("SPECIAL_ENDORSEMENT"),
  signerName: z.string().optional(),
  signerTitle: z.string().optional(),
  details: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const MletrSurrenderSchema = z.object({
  recordId: z.string().min(1),
  carrierName: z.string().optional(),
  signerName: z.string().optional(),
  notes: z.string().optional(),
});

export function setSmartContractsActiveState(next: typeof activeState): void {
  activeState = next;
}

export function recordEscrowDeposit(input: {
  contractId: string;
  eblNumber: string;
  sender: string;
  amountUsd: number;
  details: string;
  metadata?: Record<string, unknown>;
}): BlockchainBlock {
  const lastBlock = activeState.ledger[activeState.ledger.length - 1];
  const newBlockNumber = lastBlock ? lastBlock.blockNumber + 1 : 1;
  const prevHash = lastBlock
    ? lastBlock.txHash
    : "0000000000000000000000000000000000000000000000000000000000000000";

  const block = createBlock(newBlockNumber, prevHash, {
    event: "ESCROW_DEPOSITED",
    contractId: input.contractId,
    eblNumber: input.eblNumber,
    sender: input.sender,
    details: input.details,
    metadata: {
      amountUsd: input.amountUsd,
      ...input.metadata,
    },
  });

  activeState.ledger.push(block);
  activeState.escrow.status = "FUNDED";
  activeState.escrow.totalAmountUsd = input.amountUsd;

  return block;
}

export function getSmartContractsActiveState() {
  return activeState;
}
