/**
 * @file dcsa-ebl-lifecycle.engine.ts
 * @description Pure domain calculation engine for DCSA eBL v3.0 electronic bills of lading,
 * UNCITRAL MLETR legal state transitions, canonical SHA-256 genesis hashing, and Merkle chain verification.
 * @module @atlas/scm/engines/dcsa-ebl-lifecycle
 * @see {@link docs/adr/0047-dcsa-ebl-title-transfer-and-decentralized-trust-engine.md}
 */

import crypto from "node:crypto";

// ============================================================================
// 1. TYPES & DATA CONTRACTS
// ============================================================================

export type DcsaDocumentStatus =
  | "DRAFT"
  | "ISSUED"
  | "PLEDGED"
  | "ENDORSED"
  | "SURRENDERED"
  | "ACCOMPLISHED"
  | "VOIDED";

export type DcsaDocumentType = "BOL" | "BOL_TO_ORDER" | "SWB";

export type DcsaHolderRole = "SHIPPER" | "BANK" | "CONSIGNEE" | "CARRIER";

export type DcsaTransferType =
  | "ORIGINAL_ISSUE"
  | "PLEDGE_TO_BANK"
  | "SPECIAL_ENDORSEMENT"
  | "BLANK_ENDORSEMENT"
  | "SURRENDER_FOR_RELEASE"
  | "ACCOMPLISH_CARGO_RELEASE"
  | "VOID_RECORD";

export interface DcsaPartyDid {
  name: string;
  did: string; // e.g. "did:ebl:carrier:mscu"
  role: DcsaHolderRole;
  address?: string;
  countryCode?: string;
}

export interface DcsaCargoSummary {
  description: string;
  grossWeightKg: number;
  volumeCbm: number;
  containerNumber: string;
  sealNumber?: string;
  hsCode?: string;
}

export interface DcsaEblCoreDocument {
  documentReference: string;
  documentType: DcsaDocumentType;
  isNegotiable: boolean;
  carrier: DcsaPartyDid;
  shipper: DcsaPartyDid;
  consignee: DcsaPartyDid;
  notifyParty?: DcsaPartyDid;
  portOfLoading: string; // UN/LOCODE
  portOfDischarge: string; // UN/LOCODE
  vesselName: string;
  voyageNumber: string;
  cargoItems: DcsaCargoSummary[];
  freightPaymentTerms: "PREPAID" | "COLLECT";
  issueDate: string;
}

export interface EndorsementChainBlock {
  blockNumber: number;
  previousHash: string;
  txHash: string;
  transferType: DcsaTransferType;
  fromParty: string;
  toParty: string;
  signerName: string;
  signerTitle?: string;
  signature: string;
  details: string;
  timestamp: string;
}

export interface TransitionValidationResult {
  isValid: boolean;
  targetStatus?: DcsaDocumentStatus;
  targetHolderRole?: DcsaHolderRole;
  error?: string;
}

export interface ChainVerificationReport {
  isValid: boolean;
  totalBlocks: number;
  corruptedBlockIndex?: number;
  error?: string;
  verifiedAt: string;
}

// ============================================================================
// 2. PURE DETERMINISTIC ENGINES
// ============================================================================

/**
 * Validates whether a requested title transfer or lifecycle state transition is legally permissible
 * under DCSA eBL v3.0 and UNCITRAL MLETR rules of exclusive control.
 */
export function validateEblStateTransition(
  currentStatus: DcsaDocumentStatus,
  action: DcsaTransferType,
  currentHolderName: string,
  initiatorName: string,
  isNegotiable = true,
): TransitionValidationResult {
  // 1. Exclusive Holder Custody Rule (MLETR Art. 10 & 11)
  if (
    action !== "ORIGINAL_ISSUE" &&
    action !== "VOID_RECORD" &&
    action !== "ACCOMPLISH_CARGO_RELEASE"
  ) {
    if (
      currentHolderName.trim().toLowerCase() !==
      initiatorName.trim().toLowerCase()
    ) {
      return {
        isValid: false,
        error: `Illegal transfer: Initiator '${initiatorName}' is not the current legitimate title holder '${currentHolderName}'.`,
      };
    }
  }

  // 2. Non-Negotiable Sea Waybill Rule
  if (
    !isNegotiable &&
    (action === "SPECIAL_ENDORSEMENT" ||
      action === "BLANK_ENDORSEMENT" ||
      action === "PLEDGE_TO_BANK")
  ) {
    return {
      isValid: false,
      error:
        "Illegal transfer: Non-negotiable Sea Waybill (SWB) cannot be endorsed or pledged.",
    };
  }

  // 3. State Machine Transition Table
  switch (currentStatus) {
    case "DRAFT":
      if (action === "ORIGINAL_ISSUE") {
        return {
          isValid: true,
          targetStatus: "ISSUED",
          targetHolderRole: "SHIPPER",
        };
      }
      return {
        isValid: false,
        error: `Cannot perform action '${action}' on a DRAFT eBL. Must issue original first.`,
      };

    case "ISSUED":
    case "ENDORSED":
      if (action === "PLEDGE_TO_BANK") {
        return {
          isValid: true,
          targetStatus: "PLEDGED",
          targetHolderRole: "BANK",
        };
      }
      if (action === "SPECIAL_ENDORSEMENT" || action === "BLANK_ENDORSEMENT") {
        return {
          isValid: true,
          targetStatus: "ENDORSED",
          targetHolderRole: "CONSIGNEE",
        };
      }
      if (action === "SURRENDER_FOR_RELEASE") {
        return {
          isValid: true,
          targetStatus: "SURRENDERED",
          targetHolderRole: "CARRIER",
        };
      }
      if (action === "VOID_RECORD") {
        return {
          isValid: true,
          targetStatus: "VOIDED",
          targetHolderRole: "CARRIER",
        };
      }
      return {
        isValid: false,
        error: `Action '${action}' is not permissible for eBL in '${currentStatus}' status.`,
      };

    case "PLEDGED":
      if (action === "SPECIAL_ENDORSEMENT") {
        // Bank releases pledge upon letter of credit payment to final buyer
        return {
          isValid: true,
          targetStatus: "ENDORSED",
          targetHolderRole: "CONSIGNEE",
        };
      }
      if (action === "SURRENDER_FOR_RELEASE") {
        return {
          isValid: true,
          targetStatus: "SURRENDERED",
          targetHolderRole: "CARRIER",
        };
      }
      return {
        isValid: false,
        error: `Bank-pledged eBL can only be endorsed upon L/C settlement or surrendered. Cannot perform '${action}'.`,
      };

    case "SURRENDERED":
      if (action === "ACCOMPLISH_CARGO_RELEASE") {
        return {
          isValid: true,
          targetStatus: "ACCOMPLISHED",
          targetHolderRole: "CARRIER",
        };
      }
      return {
        isValid: false,
        error: `Surrendered eBL can only be ACCOMPLISHED upon container gate release. Cannot perform '${action}'.`,
      };

    case "ACCOMPLISHED":
      return {
        isValid: false,
        error:
          "eBL is already ACCOMPLISHED and extinguished. Title cannot be transferred.",
      };

    case "VOIDED":
      return {
        isValid: false,
        error:
          "eBL is VOIDED (switched to paper B/L or cancelled). Title cannot be transferred.",
      };

    default:
      return {
        isValid: false,
        error: `Unknown current status '${currentStatus}'.`,
      };
  }
}

/**
 * Computes canonical deterministic SHA-256 hash of any JSON object.
 * Recursively sorts keys to ensure bit-level reproducible hashes regardless of serialization order.
 */
export function computeCanonicalEblHash(obj: unknown): string {
  function canonicalize(val: unknown): unknown {
    if (val === null || typeof val !== "object") {
      return val;
    }
    if (Array.isArray(val)) {
      return val.map(canonicalize);
    }
    const sortedKeys = Object.keys(val as Record<string, unknown>).sort();
    const result: Record<string, unknown> = {};
    for (const key of sortedKeys) {
      result[key] = canonicalize((val as Record<string, unknown>)[key]);
    }
    return result;
  }

  const canonicalJson = JSON.stringify(canonicalize(obj));
  return crypto
    .createHash("sha256")
    .update(canonicalJson, "utf8")
    .digest("hex");
}

/**
 * Generates the SHA-256 transaction hash for an endorsement block in the Merkle DAG.
 */
export function computeEndorsementBlockHash(data: {
  blockNumber: number;
  previousHash: string;
  transferType: string;
  fromParty: string;
  toParty: string;
  signerName: string;
  timestamp: string;
  details: string;
}): string {
  const content = [
    data.blockNumber,
    data.previousHash,
    data.transferType,
    data.fromParty.trim().toUpperCase(),
    data.toParty.trim().toUpperCase(),
    data.signerName.trim(),
    data.timestamp,
    data.details.trim(),
  ].join("|");

  return crypto.createHash("sha256").update(content, "utf8").digest("hex");
}

/**
 * Verifies the 100% cryptographic integrity of the entire eBL endorsement chain.
 * Validates block continuity (`previousHash === parent.txHash`) and recomputes block hashes.
 */
export function verifyEndorsementChainIntegrity(
  blocks: EndorsementChainBlock[],
  genesisHash: string,
): ChainVerificationReport {
  const now = new Date().toISOString();

  if (!blocks || blocks.length === 0) {
    return {
      isValid: false,
      totalBlocks: 0,
      error: "Endorsement chain contains zero blocks.",
      verifiedAt: now,
    };
  }

  // 1. Genesis Block (Block #0) Check
  const genesisBlock = blocks[0];
  if (genesisBlock.blockNumber !== 0) {
    return {
      isValid: false,
      totalBlocks: blocks.length,
      corruptedBlockIndex: 0,
      error: `Genesis block must have blockNumber 0, found ${genesisBlock.blockNumber}.`,
      verifiedAt: now,
    };
  }

  const expectedInitialPrev = "0".repeat(64);
  if (genesisBlock.previousHash !== expectedInitialPrev) {
    return {
      isValid: false,
      totalBlocks: blocks.length,
      corruptedBlockIndex: 0,
      error: "Genesis block previousHash must be 64 zeros.",
      verifiedAt: now,
    };
  }

  if (genesisBlock.txHash !== genesisHash) {
    return {
      isValid: false,
      totalBlocks: blocks.length,
      corruptedBlockIndex: 0,
      error: `Genesis block txHash '${genesisBlock.txHash}' does not match registered genesisHash '${genesisHash}'.`,
      verifiedAt: now,
    };
  }

  // 2. Sequential Blocks Verification
  for (let i = 1; i < blocks.length; i++) {
    const prevBlock = blocks[i - 1];
    const currentBlock = blocks[i];

    // Block number sequential check
    if (currentBlock.blockNumber !== prevBlock.blockNumber + 1) {
      return {
        isValid: false,
        totalBlocks: blocks.length,
        corruptedBlockIndex: i,
        error: `Sequence breach at block ${i}: expected blockNumber ${prevBlock.blockNumber + 1}, found ${currentBlock.blockNumber}.`,
        verifiedAt: now,
      };
    }

    // Previous hash pointer check
    if (currentBlock.previousHash !== prevBlock.txHash) {
      return {
        isValid: false,
        totalBlocks: blocks.length,
        corruptedBlockIndex: i,
        error: `Hash pointer broken at block ${i}: previousHash does not match parent txHash.`,
        verifiedAt: now,
      };
    }

    // Recomputed content hash check
    const expectedTxHash = computeEndorsementBlockHash({
      blockNumber: currentBlock.blockNumber,
      previousHash: currentBlock.previousHash,
      transferType: currentBlock.transferType,
      fromParty: currentBlock.fromParty,
      toParty: currentBlock.toParty,
      signerName: currentBlock.signerName,
      timestamp: currentBlock.timestamp,
      details: currentBlock.details,
    });

    if (currentBlock.txHash !== expectedTxHash) {
      return {
        isValid: false,
        totalBlocks: blocks.length,
        corruptedBlockIndex: i,
        error: `Tampering detected at block ${i}: block content does not hash to txHash '${currentBlock.txHash}'.`,
        verifiedAt: now,
      };
    }
  }

  return {
    isValid: true,
    totalBlocks: blocks.length,
    verifiedAt: now,
  };
}
