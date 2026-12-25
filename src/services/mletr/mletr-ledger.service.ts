/**
 * @file mletr-ledger.service.ts
 * @description UNCITRAL MLETR transferable record registry with a SHA-256
 * chained endorsement ledger. Writes can join a caller's transaction, and
 * records bound to a shipment file transport document are fenced off from the
 * generic ledger endpoints (ADR 0092, delivery 3).
 * @module @atlas/services/mletr/mletr-ledger.service
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import crypto from "node:crypto";
import { v4 as uuidv4 } from "uuid";
import { db } from "../../db/index.js";
import {
  mletrTransferableRecords,
  mletrEndorsementsLedger,
  shipments,
  transportDocuments,
} from "../../db/schema/index.js";
import { and, asc, desc, eq, notExists } from "drizzle-orm";
import { outboxBus, type DbOrTx } from "../../scm/kernel/outbox-bus.js";
import { logger } from "../../config/logger.js";

export type MletrRegistryType =
  "ELECTRONIC_BILL_OF_LADING" | "ELECTRONIC_AIR_WAYBILL" | "ELECTRONIC_CMR";

export type MletrRecordStatus =
  "ISSUED" | "PLEDGED" | "ENDORSED" | "SURRENDERED" | "VOIDED";

export type MletrHolderRole = "SHIPPER" | "BANK" | "CONSIGNEE" | "CARRIER";

export type MletrTransferType =
  | "ORIGINAL_ISSUE"
  | "PLEDGE_TO_BANK"
  | "SPECIAL_ENDORSEMENT"
  | "SURRENDER_FOR_RELEASE"
  | "VOID_RECORD";

export interface CreateMletrRecordParams {
  documentId?: string;
  shipmentId: string;
  registryType?: MletrRegistryType;
  documentReference: string;
  issuerName: string;
  consigneeName: string;
  signerName: string;
  signerTitle?: string;
  details?: string;
}

export interface EndorseMletrParams {
  recordId: string;
  toParty: string;
  toRole: MletrHolderRole;
  transferType: MletrTransferType;
  signerName: string;
  signerTitle?: string;
  signerCertificate?: string;
  details?: string;
  metadata?: Record<string, unknown>;
}

/**
 * Options for ledger writes.
 * - `tx`: run every read and write in the caller's transaction (an outbox
 *   failure then rolls the caller back instead of being swallowed).
 * - `allowFileManaged`: let the shipment file services write to a record that
 *   is bound to a transport document; everyone else is refused.
 */
export type LedgerWriteOptions = { tx?: DbOrTx; allowFileManaged?: boolean };

/** Error message of a write refused because the record is file-managed. */
export const FILE_MANAGED_RECORD = "FILE_MANAGED_RECORD";

export interface ChainVerificationResult {
  isValid: boolean;
  totalBlocks: number;
  corruptedBlockNumber?: number;
  reason?: string;
  verifiedAt: string;
}

export class MletrLedgerService {
  /**
   * Helper to compute SHA-256 block hash
   */
  private static computeHash(data: string): string {
    return crypto.createHash("sha256").update(data).digest("hex");
  }

  /**
   * Create an electronic transferable record and mine Block 1 (ORIGINAL_ISSUE)
   */
  public static async createTransferableRecord(
    params: CreateMletrRecordParams,
    opts?: LedgerWriteOptions,
  ) {
    const q = opts?.tx ?? db;
    // Verify foreign key for shipment
    const shp = await q
      .select({ id: shipments.id })
      .from(shipments)
      .where(eq(shipments.id, params.shipmentId))
      .limit(1);

    if (shp.length === 0) {
      // Defensive stub in shipments table if needed
      await q
        .insert(shipments)
        .values({
          id: params.shipmentId,
          status: "ACTIVE",
          serviceType: "MULTIMODAL",
          companyId: "c-1",
        })
        .onConflictDoNothing();
    }

    const recordId = `mletr_${uuidv4().replace(/-/g, "").slice(0, 16)}`;
    const now = new Date();
    const timestampMs = now.getTime();

    // Compute Genesis Hash
    const genesisSeed = `GENESIS:MLETR:${recordId}:${params.documentReference}:${params.issuerName}:${timestampMs}`;
    const genesisHash = this.computeHash(genesisSeed);

    // Compute Block 1 Hash
    const signer = params.signerName || params.issuerName;
    const cert = `CERT-ATLAS-PKI-${timestampMs}`;
    const signature = `SIG_PKI_${this.computeHash(`${signer}:${params.documentReference}:${timestampMs}`).slice(0, 32)}`;
    const details =
      params.details ||
      `Original e-Title issued under UNCITRAL MLETR Model Law. Initial legitimate holder: ${params.issuerName}.`;

    const block1Data = `1:${genesisHash}:ORIGINAL_ISSUE:${params.issuerName}:${params.issuerName}:${timestampMs}:${signature}`;
    const block1TxHash = this.computeHash(block1Data);

    const block1Id = `blk_${uuidv4().replace(/-/g, "").slice(0, 16)}`;

    // Persist Record
    await q.insert(mletrTransferableRecords).values({
      id: recordId,
      documentId: params.documentId,
      shipmentId: params.shipmentId,
      registryType: params.registryType || "ELECTRONIC_BILL_OF_LADING",
      documentReference: params.documentReference,
      status: "ISSUED",
      currentHolder: params.issuerName,
      currentHolderRole: "SHIPPER",
      issuerName: params.issuerName,
      consigneeName: params.consigneeName,
      totalEndorsements: 1,
      genesisHash,
      latestTxHash: block1TxHash,
      isSurrendered: false,
      createdAt: now,
      updatedAt: now,
    });

    // Persist Block 1
    await q.insert(mletrEndorsementsLedger).values({
      id: block1Id,
      recordId,
      blockNumber: 1,
      previousHash: genesisHash,
      txHash: block1TxHash,
      transferType: "ORIGINAL_ISSUE",
      fromParty: params.issuerName,
      toParty: params.issuerName,
      signerName: signer,
      signerTitle: params.signerTitle || "AUTHORIZED_SHIPPER_SIGNER",
      signerCertificate: cert,
      signature,
      details,
      metadataJson: JSON.stringify({
        initialRegistration: true,
        documentReference: params.documentReference,
      }),
      timestamp: now,
      createdAt: now,
    });

    logger.info(
      { recordId, block1TxHash, documentReference: params.documentReference },
      "MLETR e-Title registered with Genesis Block",
    );

    return {
      recordId,
      genesisHash,
      latestTxHash: block1TxHash,
      currentHolder: params.issuerName,
      currentHolderRole: "SHIPPER" as MletrHolderRole,
      status: "ISSUED" as MletrRecordStatus,
    };
  }

  /**
   * Endorse an electronic transferable record to a new legitimate holder
   */
  public static async endorseRecord(
    params: EndorseMletrParams,
    opts?: LedgerWriteOptions,
  ) {
    const q = opts?.tx ?? db;
    await this.assertWritable(params.recordId, q, opts);
    // 1. Fetch current record
    const records = await q
      .select()
      .from(mletrTransferableRecords)
      .where(eq(mletrTransferableRecords.id, params.recordId))
      .limit(1);

    if (records.length === 0) {
      throw new Error(`MLETR Record '${params.recordId}' not found`);
    }

    const record = records[0];

    if (record.isSurrendered || record.status === "SURRENDERED") {
      throw new Error(
        `MLETR Record '${params.recordId}' has already been SURRENDERED for cargo release and cannot be transferred`,
      );
    }
    if (record.status === "VOIDED") {
      throw new Error(`MLETR Record '${params.recordId}' is VOIDED`);
    }

    // 2. Fetch last block in ledger
    const lastBlocks = await q
      .select()
      .from(mletrEndorsementsLedger)
      .where(eq(mletrEndorsementsLedger.recordId, params.recordId))
      .orderBy(desc(mletrEndorsementsLedger.blockNumber))
      .limit(1);

    if (lastBlocks.length === 0) {
      throw new Error(
        `Corrupted ledger: No blocks found for '${params.recordId}'`,
      );
    }

    const lastBlock = lastBlocks[0];
    const nextBlockNumber = lastBlock.blockNumber + 1;
    const previousHash = lastBlock.txHash;

    const now = new Date();
    const timestampMs = now.getTime();
    const cert =
      params.signerCertificate ||
      `CERT-ATLAS-PKI-${params.toRole}-${timestampMs}`;
    const signature = `SIG_PKI_${this.computeHash(`${params.signerName}:${params.toParty}:${timestampMs}`).slice(0, 32)}`;

    // Compute new Block TxHash
    const blockData = `${nextBlockNumber}:${previousHash}:${params.transferType}:${record.currentHolder}:${params.toParty}:${timestampMs}:${signature}`;
    const txHash = this.computeHash(blockData);

    const blockId = `blk_${uuidv4().replace(/-/g, "").slice(0, 16)}`;
    const details =
      params.details ||
      `Title Endorsement (${params.transferType}) transmitted from '${record.currentHolder}' to '${params.toParty}' under MLETR & UCP 600 rules.`;

    // 3. Determine new status
    let nextStatus: MletrRecordStatus = "ENDORSED";
    if (params.transferType === "PLEDGE_TO_BANK") {
      nextStatus = "PLEDGED";
    } else if (params.transferType === "SURRENDER_FOR_RELEASE") {
      nextStatus = "SURRENDERED";
    }

    // 4. Insert new block
    await q.insert(mletrEndorsementsLedger).values({
      id: blockId,
      recordId: params.recordId,
      blockNumber: nextBlockNumber,
      previousHash,
      txHash,
      transferType: params.transferType,
      fromParty: record.currentHolder,
      toParty: params.toParty,
      signerName: params.signerName,
      signerTitle: params.signerTitle || "TRADE_FINANCE_SIGNER",
      signerCertificate: cert,
      signature,
      details,
      metadataJson: JSON.stringify(params.metadata || {}),
      timestamp: now,
      createdAt: now,
    });

    // 5. Update transferable record
    await q
      .update(mletrTransferableRecords)
      .set({
        currentHolder: params.toParty,
        currentHolderRole: params.toRole,
        status: nextStatus,
        latestTxHash: txHash,
        totalEndorsements: record.totalEndorsements + 1,
        isSurrendered: params.transferType === "SURRENDER_FOR_RELEASE",
        surrenderedAt:
          params.transferType === "SURRENDER_FOR_RELEASE" ? now : null,
        updatedAt: now,
      })
      .where(eq(mletrTransferableRecords.id, params.recordId));

    // 6. Enqueue Outbox Message
    const events = [
      {
        eventId: `evt_${uuidv4()}`,
        eventType: "mletr.TitleEndorsed.v1",
        schemaVersion: 1,
        producerContext: "smart_contracts",
        aggregateType: "MletrTransferableRecord",
        aggregateId: params.recordId,
        aggregateVersion: nextBlockNumber,
        correlationId: `corr_${uuidv4()}`,
        causationId: `cmd_endorse_${params.recordId}`,
        actor: {
          userId: params.signerName,
          organizationId: "org_atlas_global",
          legalEntityId: "le_atlas_iberia",
          branchId: "br_esbcn",
          teamIds: ["team_trade_finance"],
          roles: ["TRADE_FINANCE_OFFICER", "CARRIER_AGENT"],
        },
        occurredAt: now.toISOString(),
        payload: {
          recordId: params.recordId,
          shipmentId: record.shipmentId,
          transferType: params.transferType,
          fromParty: record.currentHolder,
          toParty: params.toParty,
          newHolderRole: params.toRole,
          blockNumber: nextBlockNumber,
          txHash,
          status: nextStatus,
        },
      },
    ];
    await this.enqueue(events, opts?.tx);

    return {
      success: true,
      recordId: params.recordId,
      newBlockNumber: nextBlockNumber,
      txHash,
      previousHash,
      fromParty: record.currentHolder,
      toParty: params.toParty,
      currentHolderRole: params.toRole,
      status: nextStatus,
    };
  }

  /**
   * Surrender record to carrier in destination for cargo release
   */
  public static async surrenderRecord(
    recordId: string,
    carrierName: string,
    signerName: string,
    notes?: string,
    opts?: LedgerWriteOptions,
    metadata?: Record<string, unknown>,
  ) {
    return this.endorseRecord(
      {
        recordId,
        toParty: carrierName || "Ocean Carrier Release Desk",
        toRole: "CARRIER",
        transferType: "SURRENDER_FOR_RELEASE",
        signerName,
        signerTitle: "IMPORT_CONSIGNEE_AGENT",
        details:
          notes ||
          `Negotiable e-Title formally surrendered to carrier '${carrierName}' for physical delivery release at POD.`,
        metadata,
      },
      opts,
    );
  }

  /**
   * Void a record: appends a VOID_RECORD block and sets status VOIDED. The
   * holder stays as it was, so the ledger shows who held the title when it
   * was cancelled.
   */
  public static async voidRecord(
    recordId: string,
    signerName: string,
    reason: string,
    opts?: LedgerWriteOptions,
  ): Promise<{ recordId: string; newBlockNumber: number; status: "VOIDED" }> {
    const q = opts?.tx ?? db;
    await this.assertWritable(recordId, q, opts);
    const record = (
      await q
        .select()
        .from(mletrTransferableRecords)
        .where(eq(mletrTransferableRecords.id, recordId))
        .limit(1)
    )[0];
    if (!record) throw new Error(`MLETR Record '${recordId}' not found`);
    if (record.status === "VOIDED") {
      throw new Error(`MLETR Record '${recordId}' is VOIDED`);
    }
    if (record.isSurrendered || record.status === "SURRENDERED") {
      throw new Error(
        `MLETR Record '${recordId}' has already been SURRENDERED and cannot be voided`,
      );
    }
    const lastBlock = (
      await q
        .select()
        .from(mletrEndorsementsLedger)
        .where(eq(mletrEndorsementsLedger.recordId, recordId))
        .orderBy(desc(mletrEndorsementsLedger.blockNumber))
        .limit(1)
    )[0];
    if (!lastBlock) {
      throw new Error(`Corrupted ledger: No blocks found for '${recordId}'`);
    }

    const now = new Date();
    const timestampMs = now.getTime();
    const newBlockNumber = lastBlock.blockNumber + 1;
    const previousHash = lastBlock.txHash;
    const holder = record.currentHolder;
    const signature = `SIG_PKI_${this.computeHash(`${signerName}:VOID:${recordId}:${timestampMs}`).slice(0, 32)}`;
    const txHash = this.computeHash(
      `${newBlockNumber}:${previousHash}:VOID_RECORD:${holder}:${holder}:${timestampMs}:${signature}`,
    );

    await q.insert(mletrEndorsementsLedger).values({
      id: `blk_${uuidv4().replace(/-/g, "").slice(0, 16)}`,
      recordId,
      blockNumber: newBlockNumber,
      previousHash,
      txHash,
      transferType: "VOID_RECORD",
      fromParty: holder,
      toParty: holder,
      signerName,
      signerTitle: "DOCUMENT_ISSUER",
      signerCertificate: `CERT-ATLAS-PKI-VOID-${timestampMs}`,
      signature,
      details: `e-Title voided: ${reason}`,
      metadataJson: JSON.stringify({ reason }),
      timestamp: now,
      createdAt: now,
    });
    await q
      .update(mletrTransferableRecords)
      .set({
        status: "VOIDED",
        latestTxHash: txHash,
        totalEndorsements: record.totalEndorsements + 1,
        updatedAt: now,
      })
      .where(eq(mletrTransferableRecords.id, recordId));

    return { recordId, newBlockNumber, status: "VOIDED" };
  }

  /** True when a shipment file transport document is bound to the record. */
  public static async isFileManaged(
    recordId: string,
    tx?: DbOrTx,
  ): Promise<boolean> {
    const q = tx ?? db;
    const rows = await q
      .select({ id: transportDocuments.id })
      .from(transportDocuments)
      .where(eq(transportDocuments.mletrRecordId, recordId))
      .limit(1);
    return rows.length > 0;
  }

  /** Refuses writes to file-managed records unless the caller opted in. */
  private static async assertWritable(
    recordId: string,
    q: DbOrTx,
    opts?: LedgerWriteOptions,
  ): Promise<void> {
    if (opts?.allowFileManaged) return;
    if (await this.isFileManaged(recordId, q)) {
      throw new Error(FILE_MANAGED_RECORD);
    }
  }

  /**
   * Enqueues ledger events. Inside a caller's transaction a failure must roll
   * the caller back, so it is rethrown; standalone it is logged and swallowed.
   */
  private static async enqueue(
    events: Parameters<typeof outboxBus.enqueueEvents>[0],
    tx?: DbOrTx,
  ): Promise<void> {
    if (tx) {
      await outboxBus.enqueueEvents(events, tx);
      return;
    }
    try {
      await outboxBus.enqueueEvents(events);
    } catch (err) {
      logger.warn({ err }, "MLETR outbox enqueue failed");
    }
  }

  /**
   * Verify mathematical integrity of the entire DLT hash chain from Block 1 to N
   */
  public static async verifyChainIntegrity(
    recordId: string,
    tx?: DbOrTx,
  ): Promise<ChainVerificationResult> {
    const q = tx ?? db;
    const records = await q
      .select()
      .from(mletrTransferableRecords)
      .where(eq(mletrTransferableRecords.id, recordId))
      .limit(1);

    if (records.length === 0) {
      return {
        isValid: false,
        totalBlocks: 0,
        reason: `Record '${recordId}' does not exist`,
        verifiedAt: new Date().toISOString(),
      };
    }

    const record = records[0];

    const blocks = await q
      .select()
      .from(mletrEndorsementsLedger)
      .where(eq(mletrEndorsementsLedger.recordId, recordId))
      .orderBy(asc(mletrEndorsementsLedger.blockNumber));

    if (blocks.length === 0) {
      return {
        isValid: false,
        totalBlocks: 0,
        reason: "No blocks found in ledger",
        verifiedAt: new Date().toISOString(),
      };
    }

    // Verify Block 1 link to genesisHash
    if (blocks[0].previousHash !== record.genesisHash) {
      return {
        isValid: false,
        totalBlocks: blocks.length,
        corruptedBlockNumber: 1,
        reason: `Block 1 previousHash does not match Genesis Hash`,
        verifiedAt: new Date().toISOString(),
      };
    }

    // Verify consecutive block chain
    for (let i = 1; i < blocks.length; i++) {
      const prev = blocks[i - 1];
      const current = blocks[i];

      if (current.previousHash !== prev.txHash) {
        return {
          isValid: false,
          totalBlocks: blocks.length,
          corruptedBlockNumber: current.blockNumber,
          reason: `Cryptographic disconnect: Block ${current.blockNumber} previousHash (${current.previousHash.slice(0, 10)}...) does not match Block ${prev.blockNumber} txHash (${prev.txHash.slice(0, 10)}...)`,
          verifiedAt: new Date().toISOString(),
        };
      }

      if (current.blockNumber !== prev.blockNumber + 1) {
        return {
          isValid: false,
          totalBlocks: blocks.length,
          corruptedBlockNumber: current.blockNumber,
          reason: `Sequence break: Expected block number ${prev.blockNumber + 1}, found ${current.blockNumber}`,
          verifiedAt: new Date().toISOString(),
        };
      }
    }

    // Verify latestTxHash in record matches last block
    const lastBlock = blocks[blocks.length - 1];
    if (record.latestTxHash !== lastBlock.txHash) {
      return {
        isValid: false,
        totalBlocks: blocks.length,
        reason: `Record latestTxHash does not match current head block txHash`,
        verifiedAt: new Date().toISOString(),
      };
    }

    return {
      isValid: true,
      totalBlocks: blocks.length,
      verifiedAt: new Date().toISOString(),
    };
  }

  /**
   * Fetch full record and chronological ledger blocks
   */
  public static async getRecordWithLedger(recordId: string, tx?: DbOrTx) {
    const q = tx ?? db;
    const records = await q
      .select()
      .from(mletrTransferableRecords)
      .where(eq(mletrTransferableRecords.id, recordId))
      .limit(1);

    if (records.length === 0) return null;

    const record = records[0];
    const blocks = await q
      .select()
      .from(mletrEndorsementsLedger)
      .where(eq(mletrEndorsementsLedger.recordId, recordId))
      .orderBy(asc(mletrEndorsementsLedger.blockNumber));

    const verification = await this.verifyChainIntegrity(recordId, tx);

    return {
      record,
      blocks,
      verification,
    };
  }

  /**
   * Find the newest transferable record of a shipment that no shipment file
   * transport document manages (those are reached through the file).
   */
  public static async findRecordByShipmentId(shipmentId: string) {
    const records = await db
      .select()
      .from(mletrTransferableRecords)
      .where(
        and(
          eq(mletrTransferableRecords.shipmentId, shipmentId),
          notExists(
            db
              .select({ id: transportDocuments.id })
              .from(transportDocuments)
              .where(
                eq(
                  transportDocuments.mletrRecordId,
                  mletrTransferableRecords.id,
                ),
              ),
          ),
        ),
      )
      .orderBy(desc(mletrTransferableRecords.createdAt))
      .limit(1);

    if (records.length === 0) return null;
    return this.getRecordWithLedger(records[0].id);
  }
}
