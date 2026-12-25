/**
 * @file transport-document-ebl.routes.test.ts
 * @description Route tests for the eBL of a shipment file transport document
 * (ADR 0092, delivery 3): endorse, surrender behind a WebAuthn step-up, read
 * and verify. The caller is an ADMIN user of a `test_eblr_*` company with a
 * real P-256 test passkey, so the step-up runs unmocked. Deletes only the rows
 * it created.
 * @module @atlas/modules/shipment-files/transport-document-ebl-routes.test
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

const { companyId, userId } = vi.hoisted(() => {
  const s = Math.random().toString(36).slice(2, 10);
  return {
    companyId: `test_eblr_co_${s}`,
    userId: `test_eblr_user_${s}`,
  };
});

vi.mock("../../middleware/auth.js", () => ({
  authMiddleware: vi.fn(async (req: { user?: unknown }) => {
    req.user = { id: userId, role: "ADMIN", companyId };
  }),
  requireRole: vi.fn(() => async () => {}),
}));

import { and, eq, inArray } from "drizzle-orm";
import app from "../../app.js";
import { db } from "../../db/index.js";
import {
  companies,
  fileLinks,
  fileMilestones,
  mletrEndorsementsLedger,
  mletrTransferableRecords,
  shipmentFiles,
  shipments,
  transportDocuments,
  userPasskeys,
  users,
} from "../../db/schema/index.js";
import { scmOutboxMessages } from "../../db/schema/scm_foundation.js";
import { resolveWebAuthnRpId } from "../../lib/webauthn.js";
import { deleteTestShipmentFiles } from "../../../tests/helpers/shipment-file-cleanup.js";
import {
  makeTestPasskey,
  type TestPasskey,
} from "../../../tests/helpers/webauthn-assertion.js";

// ==== 1. FIXTURES ====

const createdFileIds: string[] = [];
const shipmentIds: string[] = [];
const ORIGIN = "http://localhost:3100";
let key: TestPasskey;
let counter = 0;

const post = (url: string, payload?: object) =>
  app.inject({ method: "POST", url, ...(payload ? { payload } : {}) });
const get = (url: string) => app.inject({ method: "GET", url });

/** A forwarder file with a SEA leg and a primary shipment. */
async function createFile(): Promise<{ fileId: string; legId: string }> {
  const res = await post("/api/files", {
    role: "FORWARDER",
    actingFor: "BUYER",
    incotermRule: "EXW",
    incotermNamedPlace: "Valencia",
    title: "test_eblr_file",
  });
  expect(res.statusCode).toBe(201);
  const fileId = res.json().file.id as string;
  createdFileIds.push(fileId);
  const shipmentId = `test_eblr_sh_${fileId}`;
  shipmentIds.push(shipmentId);
  await db.insert(shipments).values({
    id: shipmentId,
    status: "ACTIVE",
    serviceType: "SEA",
    companyId,
  });
  await db.insert(fileLinks).values({
    id: `test_eblr_link_${fileId}`,
    fileId,
    companyId,
    linkRole: "PRIMARY_SHIPMENT",
    shipmentId,
  });
  const leg = await post(`/api/files/${fileId}/legs`, {
    segmentCode: "MAIN_CARRIAGE",
    mode: "SEA",
  });
  expect(leg.statusCode).toBe(201);
  return { fileId, legId: leg.json().id as string };
}

/** An issued Atlas HBL of a new file; an eBL unless `releaseType` says not. */
async function createIssued(releaseType = "EBL") {
  const { fileId, legId } = await createFile();
  const res = await post(`/api/files/${fileId}/documents`, {
    level: "HOUSE",
    documentType: "HBL",
    issuedByAtlas: true,
    releaseType,
    fromLegId: legId,
    toLegId: legId,
  });
  expect(res.statusCode).toBe(201);
  const docId = res.json().id as string;
  const url = `/api/files/${fileId}/documents/${docId}`;
  const issued = await post(`${url}/issue`);
  expect(issued.statusCode).toBe(200);
  return { fileId, docId, url, ebl: `${url}/ebl` };
}

/** Asks for surrender options and signs them with the test passkey. */
async function signedStepUp(ebl: string) {
  const res = await post(`${ebl}/surrender/options`);
  expect(res.statusCode).toBe(200);
  const body = res.json();
  expect(body.required).toBe(true);
  const challenge = body.options.challenge as string;
  counter += 1;
  return {
    credentialId: key.credentialId,
    challenge,
    ...key.sign(challenge, resolveWebAuthnRpId("localhost"), ORIGIN, counter),
  };
}

const docRow = async (docId: string) =>
  (
    await db
      .select()
      .from(transportDocuments)
      .where(eq(transportDocuments.id, docId))
  )[0];

// ==== 2. TESTS ====

describe("Transport document eBL routes", () => {
  beforeAll(async () => {
    vi.stubEnv("WEBAUTHN_RP_ID", "");
    await db
      .insert(companies)
      .values({ id: companyId, name: `Test EBLR Co ${companyId}` });
    await db.insert(users).values({
      id: userId,
      companyId,
      email: `${userId}@example.test`,
      role: "ADMIN",
    });
    key = makeTestPasskey();
    await db.insert(userPasskeys).values({
      id: `test_eblr_pk_${userId}`,
      userId,
      credentialId: key.credentialId,
      publicKey: key.publicKeyPem,
    });
    await app.ready();
  }, 60_000);

  afterAll(async () => {
    vi.unstubAllEnvs();
    await deleteTestShipmentFiles(createdFileIds);
    if (shipmentIds.length > 0) {
      await db
        .delete(mletrTransferableRecords)
        .where(inArray(mletrTransferableRecords.shipmentId, shipmentIds));
      await db.delete(shipments).where(inArray(shipments.id, shipmentIds));
    }
    await db.delete(userPasskeys).where(eq(userPasskeys.userId, userId));
    await db.delete(users).where(eq(users.id, userId));
    await db.delete(companies).where(eq(companies.id, companyId));
    await app.close();
  });

  it("endorses to a bank, then to the consignee, and reads the chain", async () => {
    const { ebl } = await createIssued();

    const bank = await post(`${ebl}/endorse`, {
      toParty: "Test Bank",
      toRole: "BANK",
    });
    expect(bank.statusCode).toBe(200);
    expect(bank.json().ebl).toMatchObject({
      currentHolder: "Test Bank",
      currentHolderRole: "BANK",
      status: "PLEDGED",
    });

    const consignee = await post(`${ebl}/endorse`, {
      toParty: "Test Consignee",
      toRole: "CONSIGNEE",
    });
    expect(consignee.statusCode).toBe(200);
    expect(consignee.json().ebl).toMatchObject({
      currentHolder: "Test Consignee",
      currentHolderRole: "CONSIGNEE",
      status: "ENDORSED",
      totalEndorsements: 3,
    });

    const read = await get(ebl);
    expect(read.statusCode).toBe(200);
    expect(read.json().blocks).toHaveLength(3);
    expect(read.json().verification.isValid).toBe(true);

    const verify = await post(`${ebl}/verify`);
    expect(verify.statusCode).toBe(200);
    expect(verify.json()).toMatchObject({ isValid: true, totalBlocks: 3 });
  });

  it("surrenders with a step-up: the document is released", async () => {
    const { fileId, docId, ebl } = await createIssued();
    const stepUp = await signedStepUp(ebl);

    const res = await post(`${ebl}/surrender`, { notes: "test", stepUp });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: "RELEASED" });
    expect(res.json().ebl.status).toBe("SURRENDERED");

    const doc = await docRow(docId);
    expect(doc.status).toBe("RELEASED");
    expect(doc.releasedAt).toBeInstanceOf(Date);
    const milestones = await db
      .select()
      .from(fileMilestones)
      .where(
        and(
          eq(fileMilestones.fileId, fileId),
          eq(fileMilestones.code, "DOCUMENT_RELEASED"),
        ),
      );
    expect(milestones).toHaveLength(1);
    const events = await db
      .select()
      .from(scmOutboxMessages)
      .where(
        and(
          eq(scmOutboxMessages.aggregateId, fileId),
          eq(scmOutboxMessages.eventType, "file.ebl_surrendered"),
        ),
      );
    expect(events).toHaveLength(1);
    const [pk] = await db
      .select()
      .from(userPasskeys)
      .where(eq(userPasskeys.userId, userId));
    expect(pk.counter).toBe(counter);
    expect(pk.lastUsedAt).toBeInstanceOf(Date);

    // A spent challenge does not surrender twice, and the title is closed.
    const again = await post(`${ebl}/surrender`, { stepUp });
    expect(again.statusCode).toBe(409);
    const endorse = await post(`${ebl}/endorse`, {
      toParty: "Test Bank",
      toRole: "BANK",
    });
    expect(endorse.statusCode).toBe(409);
    expect(endorse.json().error).toBe("DOCUMENT_STATUS_INVALID");
  });

  it("refuses a surrender without a step-up with 403", async () => {
    const { docId, ebl } = await createIssued();
    const res = await post(`${ebl}/surrender`, {});
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toBe("EBL_STEP_UP_REQUIRED");
    expect((await docRow(docId)).status).toBe("ISSUED");
  });

  it("refuses a step-up signed for another document", async () => {
    const first = await createIssued();
    const second = await createIssued();
    const stepUp = await signedStepUp(first.ebl);
    const res = await post(`${second.ebl}/surrender`, { stepUp });
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toBe("EBL_STEP_UP_FAILED");
    expect((await docRow(second.docId)).status).toBe("ISSUED");
  });

  it("serialises concurrent endorsements into one valid chain", async () => {
    const { ebl } = await createIssued();
    const [a, b] = await Promise.all([
      post(`${ebl}/endorse`, { toParty: "Test Bank", toRole: "BANK" }),
      post(`${ebl}/endorse`, {
        toParty: "Test Consignee",
        toRole: "CONSIGNEE",
      }),
    ]);
    expect(a.statusCode).toBe(200);
    expect(b.statusCode).toBe(200);

    const read = (await get(ebl)).json();
    expect(
      read.blocks.map((blk: { blockNumber: number }) => blk.blockNumber),
    ).toEqual([1, 2, 3]);
    expect(read.record.totalEndorsements).toBe(3);
    expect(read.verification.isValid).toBe(true);
  });

  it("answers 404 for a document of another file", async () => {
    const first = await createIssued();
    const other = await createFile();
    const res = await get(
      `/api/files/${other.fileId}/documents/${first.docId}/ebl`,
    );
    expect(res.statusCode).toBe(404);
  });

  it("answers 409 EBL_NOT_ENABLED for a document without a record", async () => {
    const { ebl } = await createIssued("ORIGINAL");
    const read = await get(ebl);
    expect(read.statusCode).toBe(409);
    expect(read.json().error).toBe("EBL_NOT_ENABLED");
    const endorse = await post(`${ebl}/endorse`, {
      toParty: "Test Bank",
      toRole: "BANK",
    });
    expect(endorse.statusCode).toBe(409);
    expect(endorse.json().error).toBe("EBL_NOT_ENABLED");
  });

  it("validates the endorse body", async () => {
    const { ebl } = await createIssued();
    const empty = await post(`${ebl}/endorse`, {
      toParty: " ",
      toRole: "BANK",
    });
    expect(empty.statusCode).toBe(400);
    const carrier = await post(`${ebl}/endorse`, {
      toParty: "Test Carrier",
      toRole: "CARRIER",
    });
    expect(carrier.statusCode).toBe(400);
  });

  it("refuses endorse and surrender when the file role cannot issue", async () => {
    const { fileId, ebl } = await createIssued();
    await db
      .update(shipmentFiles)
      .set({ userRole: "SELLER" })
      .where(eq(shipmentFiles.id, fileId));

    const endorse = await post(`${ebl}/endorse`, {
      toParty: "Test Bank",
      toRole: "BANK",
    });
    expect(endorse.statusCode).toBe(403);
    expect(endorse.json().error).toBe("DOCUMENT_ISSUE_NOT_ALLOWED");
    const options = await post(`${ebl}/surrender/options`);
    expect(options.statusCode).toBe(403);
    const surrender = await post(`${ebl}/surrender`, { notes: "test" });
    expect(surrender.statusCode).toBe(403);
    expect(surrender.json().error).toBe("DOCUMENT_ISSUE_NOT_ALLOWED");

    const read = await get(ebl);
    expect(read.json().blocks).toHaveLength(1);
  });

  it("records who acted on whose behalf in each transfer block (D2)", async () => {
    const { ebl } = await createIssued();
    const before = await get(ebl);
    const recordId = before.json().record.id as string;
    const shipper = before.json().record.currentHolder as string;

    await post(`${ebl}/endorse`, { toParty: "Test Bank", toRole: "BANK" });
    await post(`${ebl}/endorse`, {
      toParty: "Test Consignee",
      toRole: "CONSIGNEE",
    });
    const stepUp = await signedStepUp(ebl);
    const done = await post(`${ebl}/surrender`, { stepUp });
    expect(done.statusCode).toBe(200);

    const blocks = await db
      .select()
      .from(mletrEndorsementsLedger)
      .where(eq(mletrEndorsementsLedger.recordId, recordId))
      .orderBy(mletrEndorsementsLedger.blockNumber);
    const meta = blocks.slice(1).map((b) => JSON.parse(b.metadataJson ?? "{}"));
    expect(meta).toEqual([
      expect.objectContaining({ recordedBy: userId, onBehalfOf: shipper }),
      expect.objectContaining({ recordedBy: userId, onBehalfOf: "Test Bank" }),
      expect.objectContaining({
        recordedBy: userId,
        onBehalfOf: "Test Consignee",
      }),
    ]);
  });
});
