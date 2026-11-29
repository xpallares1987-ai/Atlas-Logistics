/**
 * @file dcsa-ebl-lifecycle.engine.test.ts
 * @description Unit tests for pure domain DCSA eBL v3.0 Lifecycle Engine, state transitions,
 * canonical hashing, and Merkle endorsement chain integrity.
 * @module @atlas/tests/dcsa
 * @see {@link docs/adr/0047-dcsa-ebl-title-transfer-and-decentralized-trust-engine.md}
 */

import { describe, it, expect } from "vitest";
import {
  validateEblStateTransition,
  computeCanonicalEblHash,
  computeEndorsementBlockHash,
  verifyEndorsementChainIntegrity,
  EndorsementChainBlock,
} from "../../src/scm/engines/dcsa-ebl-lifecycle.engine.js";

describe("DCSA eBL v3.0 Lifecycle Engine (ADR 0047)", () => {
  describe("State Transition Validation", () => {
    it("allows valid lifecycle transitions from issue to cargo release", () => {
      // 1. Issue
      const issueRes = validateEblStateTransition(
        "DRAFT",
        "ORIGINAL_ISSUE",
        "Maersk Line",
        "Maersk Line",
        true,
      );
      expect(issueRes.isValid).toBe(true);
      expect(issueRes.targetStatus).toBe("ISSUED");
      expect(issueRes.targetHolderRole).toBe("SHIPPER");

      // 2. Pledge to Bank
      const pledgeRes = validateEblStateTransition(
        "ISSUED",
        "PLEDGE_TO_BANK",
        "Atlas Shipper Corp",
        "Atlas Shipper Corp",
        true,
      );
      expect(pledgeRes.isValid).toBe(true);
      expect(pledgeRes.targetStatus).toBe("PLEDGED");
      expect(pledgeRes.targetHolderRole).toBe("BANK");

      // 3. Bank Endorsement to Consignee
      const endorseRes = validateEblStateTransition(
        "PLEDGED",
        "SPECIAL_ENDORSEMENT",
        "Santander Trade Bank",
        "Santander Trade Bank",
        true,
      );
      expect(endorseRes.isValid).toBe(true);
      expect(endorseRes.targetStatus).toBe("ENDORSED");
      expect(endorseRes.targetHolderRole).toBe("CONSIGNEE");

      // 4. Surrender for Release
      const surrenderRes = validateEblStateTransition(
        "ENDORSED",
        "SURRENDER_FOR_RELEASE",
        "Global Import SL",
        "Global Import SL",
        true,
      );
      expect(surrenderRes.isValid).toBe(true);
      expect(surrenderRes.targetStatus).toBe("SURRENDERED");
      expect(surrenderRes.targetHolderRole).toBe("CARRIER");

      // 5. Accomplish
      const accomplishRes = validateEblStateTransition(
        "SURRENDERED",
        "ACCOMPLISH_CARGO_RELEASE",
        "Maersk Line",
        "Maersk Line",
        true,
      );
      expect(accomplishRes.isValid).toBe(true);
      expect(accomplishRes.targetStatus).toBe("ACCOMPLISHED");
    });

    it("rejects endorsement initiated by non-holder", () => {
      const res = validateEblStateTransition(
        "ISSUED",
        "SPECIAL_ENDORSEMENT",
        "Atlas Shipper Corp",
        "Malicious Impostor LLC",
        true,
      );
      expect(res.isValid).toBe(false);
      expect(res.error).toContain("is not the current legitimate title holder");
    });

    it("rejects endorsement of non-negotiable Sea Waybills (SWB)", () => {
      const res = validateEblStateTransition(
        "ISSUED",
        "SPECIAL_ENDORSEMENT",
        "Atlas Shipper Corp",
        "Atlas Shipper Corp",
        false, // Non-negotiable
      );
      expect(res.isValid).toBe(false);
      expect(res.error).toContain("Non-negotiable Sea Waybill");
    });

    it("rejects transfer attempts on ACCOMPLISHED or VOIDED eBLs", () => {
      const accomplished = validateEblStateTransition(
        "ACCOMPLISHED",
        "SPECIAL_ENDORSEMENT",
        "Global Import SL",
        "Global Import SL",
        true,
      );
      expect(accomplished.isValid).toBe(false);
      expect(accomplished.error).toContain("already ACCOMPLISHED");

      const voided = validateEblStateTransition(
        "VOIDED",
        "SPECIAL_ENDORSEMENT",
        "Global Import SL",
        "Global Import SL",
        true,
      );
      expect(voided.isValid).toBe(false);
      expect(voided.error).toContain("is VOIDED");
    });
  });

  describe("Canonical Deterministic Hashing", () => {
    it("generates identical SHA-256 hash regardless of object key order", () => {
      const objA = {
        documentReference: "MSK-EBL-2026-001",
        carrier: { code: "MSCU", name: "MSC Line" },
        ports: ["ESBCN", "USNYC"],
        amount: 4500.0,
      };

      const objB = {
        amount: 4500.0,
        ports: ["ESBCN", "USNYC"],
        carrier: { name: "MSC Line", code: "MSCU" },
        documentReference: "MSK-EBL-2026-001",
      };

      const hashA = computeCanonicalEblHash(objA);
      const hashB = computeCanonicalEblHash(objB);

      expect(hashA).toBe(hashB);
      expect(hashA).toMatch(/^[a-f0-9]{64}$/);
    });
  });

  describe("Merkle Endorsement Chain Verification", () => {
    it("verifies 100% cryptographic integrity of a multi-block endorsement chain", () => {
      const genesisHash =
        "1111111111111111111111111111111111111111111111111111111111111111";

      const block0: EndorsementChainBlock = {
        blockNumber: 0,
        previousHash: "0".repeat(64),
        txHash: genesisHash,
        transferType: "ORIGINAL_ISSUE",
        fromParty: "MAERSK LINE",
        toParty: "ATLAS SHIPPER CORP",
        signerName: "Carrier Agent",
        signature: "SIG_0",
        details: "Genesis issue",
        timestamp: "2026-11-20T10:00:00Z",
      };

      const block1TxHash = computeEndorsementBlockHash({
        blockNumber: 1,
        previousHash: block0.txHash,
        transferType: "PLEDGE_TO_BANK",
        fromParty: "ATLAS SHIPPER CORP",
        toParty: "SANTANDER TRADE BANK",
        signerName: "Shipper Officer",
        timestamp: "2026-11-21T12:00:00Z",
        details: "L/C UCP 600 pledge",
      });

      const block1: EndorsementChainBlock = {
        blockNumber: 1,
        previousHash: block0.txHash,
        txHash: block1TxHash,
        transferType: "PLEDGE_TO_BANK",
        fromParty: "ATLAS SHIPPER CORP",
        toParty: "SANTANDER TRADE BANK",
        signerName: "Shipper Officer",
        signature: "SIG_1",
        details: "L/C UCP 600 pledge",
        timestamp: "2026-11-21T12:00:00Z",
      };

      const block2TxHash = computeEndorsementBlockHash({
        blockNumber: 2,
        previousHash: block1.txHash,
        transferType: "SPECIAL_ENDORSEMENT",
        fromParty: "SANTANDER TRADE BANK",
        toParty: "GLOBAL IMPORT SL",
        signerName: "Bank Officer",
        timestamp: "2026-11-22T14:00:00Z",
        details: "Special endorsement to buyer",
      });

      const block2: EndorsementChainBlock = {
        blockNumber: 2,
        previousHash: block1.txHash,
        txHash: block2TxHash,
        transferType: "SPECIAL_ENDORSEMENT",
        fromParty: "SANTANDER TRADE BANK",
        toParty: "GLOBAL IMPORT SL",
        signerName: "Bank Officer",
        signature: "SIG_2",
        details: "Special endorsement to buyer",
        timestamp: "2026-11-22T14:00:00Z",
      };

      const report = verifyEndorsementChainIntegrity(
        [block0, block1, block2],
        genesisHash,
      );

      expect(report.isValid).toBe(true);
      expect(report.totalBlocks).toBe(3);
    });

    it("detects tampering when an intermediate block content is altered", () => {
      const genesisHash =
        "2222222222222222222222222222222222222222222222222222222222222222";

      const block0: EndorsementChainBlock = {
        blockNumber: 0,
        previousHash: "0".repeat(64),
        txHash: genesisHash,
        transferType: "ORIGINAL_ISSUE",
        fromParty: "CARRIER",
        toParty: "SHIPPER",
        signerName: "Signer 0",
        signature: "SIG_0",
        details: "Genesis",
        timestamp: "2026-11-20T10:00:00Z",
      };

      const block1TxHash = computeEndorsementBlockHash({
        blockNumber: 1,
        previousHash: block0.txHash,
        transferType: "SPECIAL_ENDORSEMENT",
        fromParty: "SHIPPER",
        toParty: "CONSIGNEE",
        signerName: "Signer 1",
        timestamp: "2026-11-21T12:00:00Z",
        details: "Endorsement",
      });

      // Tampered block: details altered without updating txHash
      const tamperedBlock1: EndorsementChainBlock = {
        blockNumber: 1,
        previousHash: block0.txHash,
        txHash: block1TxHash,
        transferType: "SPECIAL_ENDORSEMENT",
        fromParty: "SHIPPER",
        toParty: "FRAUDULENT_PARTY", // Changed party!
        signerName: "Signer 1",
        signature: "SIG_1",
        details: "Endorsement",
        timestamp: "2026-11-21T12:00:00Z",
      };

      const report = verifyEndorsementChainIntegrity(
        [block0, tamperedBlock1],
        genesisHash,
      );

      expect(report.isValid).toBe(false);
      expect(report.corruptedBlockIndex).toBe(1);
      expect(report.error).toContain("Tampering detected");
    });
  });
});
