/**
 * @file shipment-file-documents-service.test.ts
 * @description Service-level tests for the transport documents of a shipment
 * file (delivery 2): register, draft, patch, the read model in the file
 * aggregate and the leg delete guard. Uses `test_sfd_*` fixtures and deletes
 * only its own rows.
 * @module @atlas/tests/shipment-file-documents-service
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "../src/db/index.js";
import {
  addresses,
  companies,
  fileMilestones,
  filePhaseSegments,
  transportDocuments,
} from "../src/db/schema/index.js";
import { scmOutboxMessages } from "../src/db/schema/scm_foundation.js";
import { legRange } from "../src/scm/engines/transport-documents.engine.js";
import { deleteTestShipmentFiles } from "./helpers/shipment-file-cleanup.js";
import {
  createFile,
  getFile,
} from "../src/modules/shipment-files/shipment-files.service.js";
import {
  addLeg,
  deleteLeg,
  reorderLegs,
} from "../src/modules/shipment-files/file-legs.service.js";
import {
  createDocument,
  patchDocument,
} from "../src/modules/shipment-files/transport-documents.service.js";
import {
  CreateDocumentBodySchema,
  FileDomainError,
  PatchDocumentBodySchema,
  type CreateDocumentBody,
  type CreateFileBody,
  type FileCaller,
} from "../src/modules/shipment-files/shipment-files.schemas.js";

// ==== 1. FIXTURES ====

const suffix = randomUUID().slice(0, 8);
const coA = `test_sfd_co_${suffix}`;
const caller: FileCaller = {
  userId: `test_sfd_user_${suffix}`,
  companyId: coA,
  role: "OPERATOR",
  isSuperAdmin: false,
};
const stranger: FileCaller = {
  ...caller,
  companyId: `test_sfd_other_${suffix}`,
};
const createdFileIds: string[] = [];

const addr = {
  oca: `test_sfd_oca_${suffix}`,
  rca: `test_sfd_rca_${suffix}`,
  shipper: `test_sfd_shp_${suffix}`,
};

const forwarder: CreateFileBody = {
  role: "FORWARDER",
  actingFor: "BUYER",
  incotermRule: "EXW",
  incotermNamedPlace: "Valencia",
  primaryMode: "MULTIMODAL",
};

/** Seller on CIF: the main carriage is theirs, but the role cannot issue. */
const seller: CreateFileBody = {
  role: "SELLER",
  incotermRule: "CIF",
  incotermNamedPlace: "Valencia",
  primaryMode: "SEA_FCL",
};

async function make(body: CreateFileBody = forwarder): Promise<string> {
  const agg = await createFile(caller, body);
  createdFileIds.push(agg.file.id);
  return agg.file.id;
}

/** A forwarder file with a ROAD pre-carriage leg 1 and a SEA main leg 2. */
async function makeWithLegs() {
  const fileId = await make();
  const road = await addLeg(caller, fileId, {
    segmentCode: "PRE_CARRIAGE",
    mode: "ROAD",
    contractingCarrierAddressId: addr.rca,
  });
  const sea = await addLeg(caller, fileId, {
    segmentCode: "MAIN_CARRIAGE",
    mode: "SEA",
    contractingCarrierAddressId: addr.oca,
  });
  return { fileId, road: road.id, sea: sea.id };
}

const mbl = (extra: Partial<CreateDocumentBody> = {}): CreateDocumentBody => ({
  level: "MASTER",
  documentType: "MBL",
  issuedByAtlas: false,
  number: `TESTMBL-${randomUUID().slice(0, 8)}`,
  releaseType: "ORIGINAL",
  ...extra,
});

const hblDraft = (
  extra: Partial<CreateDocumentBody> = {},
): CreateDocumentBody => ({
  level: "HOUSE",
  documentType: "HBL",
  issuedByAtlas: true,
  ...extra,
});

const cmr = (extra: Partial<CreateDocumentBody> = {}): CreateDocumentBody => ({
  level: "HOUSE",
  documentType: "CMR",
  issuedByAtlas: false,
  number: `TESTCMR-${randomUUID().slice(0, 8)}`,
  ...extra,
});

async function expectDomainError(
  p: Promise<unknown>,
  code: string,
  status: number,
) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(FileDomainError);
  expect((err as FileDomainError).code).toBe(code);
  expect((err as FileDomainError).status).toBe(status);
}

async function documentMilestones(docId: string) {
  return db
    .select()
    .from(fileMilestones)
    .where(
      and(
        eq(fileMilestones.scopeType, "DOCUMENT"),
        eq(fileMilestones.scopeRefId, docId),
      ),
    );
}

async function segmentId(
  fileId: string,
  code: "PRE_CARRIAGE" | "MAIN_CARRIAGE",
) {
  const [s] = await db
    .select({ id: filePhaseSegments.id })
    .from(filePhaseSegments)
    .where(
      and(
        eq(filePhaseSegments.fileId, fileId),
        eq(filePhaseSegments.segmentCode, code),
      ),
    );
  return s.id;
}

async function setStatus(docId: string, status: "RELEASED" | "VOID") {
  await db
    .update(transportDocuments)
    .set({ status, number: `TEST-SET-${docId}` })
    .where(eq(transportDocuments.id, docId));
}

// ==== 2. TESTS ====

describe("transport documents service", () => {
  beforeAll(async () => {
    await db
      .insert(companies)
      .values({ id: coA, name: `Test SFD Co ${suffix}` });
    const base = {
      companyId: coA,
      street1: "Test Street 1",
      zipCode: "00000",
      city: "Test City",
      country: "ES",
    };
    await db.insert(addresses).values([
      {
        ...base,
        id: addr.oca,
        addressType: "OCA",
        companyName: "Test Ocean Carrier",
      },
      {
        ...base,
        id: addr.rca,
        addressType: "RCA",
        companyName: "Test Road Carrier",
      },
      {
        ...base,
        id: addr.shipper,
        addressType: "POL",
        companyName: "Test Shipper",
      },
    ]);
  });

  afterAll(async () => {
    await deleteTestShipmentFiles(createdFileIds);
    await db
      .delete(addresses)
      .where(inArray(addresses.id, Object.values(addr)));
    await db.delete(companies).where(eq(companies.id, coA));
  });

  // ---- register ----

  it("registers an MBL with its number", async () => {
    const { fileId } = await makeWithLegs();
    const issuedAt = new Date("2026-03-01T10:00:00.000Z");
    const doc = await createDocument(
      caller,
      fileId,
      mbl({ number: "TESTMBL-1", issuedAt }),
    );
    expect(doc.id.startsWith("tdoc_")).toBe(true);
    expect(doc.status).toBe("ISSUED");
    expect(doc.issuedByAtlas).toBe(false);
    expect(doc.number).toBe("TESTMBL-1");
    expect(doc.issuedAt).toEqual(issuedAt);
    expect(doc.segmentCode).toBe("MAIN_CARRIAGE");

    const rows = await documentMilestones(doc.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].code).toBe("DOCUMENT_ISSUED");
    expect(rows[0].actualAt).toEqual(issuedAt);
    expect(rows[0].ownerSide).toBe("CARRIER");
    expect(rows[0].source).toBe("MANUAL");
    expect(rows[0].segmentId).toBe(await segmentId(fileId, "MAIN_CARRIAGE"));
    expect(doc.milestones.map((m) => m.id)).toEqual([rows[0].id]);

    const events = await db
      .select()
      .from(scmOutboxMessages)
      .where(
        and(
          eq(scmOutboxMessages.aggregateId, fileId),
          eq(scmOutboxMessages.eventType, "file.document_registered"),
        ),
      );
    expect(events).toHaveLength(1);
  });

  it("register without a number is DOCUMENT_NUMBER_REQUIRED", async () => {
    const fileId = await make();
    await expectDomainError(
      createDocument(caller, fileId, mbl({ number: undefined })),
      "DOCUMENT_NUMBER_REQUIRED",
      422,
    );
  });

  // ---- draft ----

  it("creates an HBL draft without a number", async () => {
    const fileId = await make({ ...forwarder, primaryMode: "SEA_FCL" });
    const doc = await createDocument(
      caller,
      fileId,
      hblDraft({ shipperAddressId: addr.shipper }),
    );
    expect(doc.status).toBe("DRAFT");
    expect(doc.number).toBeNull();
    expect(doc.issuedAt).toBeNull();
    expect(doc.milestones).toEqual([]);
    expect(doc.shipperLabel).toBe("Test Shipper, Test City");
    expect(doc.consigneeLabel).toBeNull();
    expect(doc.numberOfOriginals).toBe(3);
  });

  it("a draft with a number is DOCUMENT_NUMBER_NOT_ALLOWED", async () => {
    const fileId = await make({ ...forwarder, primaryMode: "SEA_FCL" });
    await expectDomainError(
      createDocument(caller, fileId, hblDraft({ number: "TEST-1" })),
      "DOCUMENT_NUMBER_NOT_ALLOWED",
      422,
    );
  });

  // ---- validation ----

  it("refuses a MASTER typed HBL", async () => {
    const fileId = await make();
    await expectDomainError(
      createDocument(caller, fileId, mbl({ documentType: "HBL" })),
      "DOCUMENT_LEVEL_TYPE_MISMATCH",
      422,
    );
  });

  it("HBL over a ROAD-only range is DOCUMENT_MODE_MISMATCH; over legs 1-2 it passes", async () => {
    const { fileId, road, sea } = await makeWithLegs();
    await expectDomainError(
      createDocument(
        caller,
        fileId,
        hblDraft({ fromLegId: road, toLegId: road }),
      ),
      "DOCUMENT_MODE_MISMATCH",
      422,
    );
    const doc = await createDocument(
      caller,
      fileId,
      hblDraft({ fromLegId: road, toLegId: sea }),
    );
    expect(doc.segmentCode).toBe("PRE_CARRIAGE");
  });

  it("a half range or a foreign leg is DOCUMENT_RANGE_INVALID", async () => {
    const { fileId, sea } = await makeWithLegs();
    const other = await makeWithLegs();
    await expectDomainError(
      createDocument(caller, fileId, hblDraft({ fromLegId: sea })),
      "DOCUMENT_RANGE_INVALID",
      422,
    );
    await expectDomainError(
      createDocument(
        caller,
        fileId,
        hblDraft({ fromLegId: sea, toLegId: other.sea }),
      ),
      "DOCUMENT_RANGE_INVALID",
      422,
    );
  });

  it("registered HAWB without legs on a SEA_FCL file is DOCUMENT_MODE_MISMATCH", async () => {
    const fileId = await make({ ...forwarder, primaryMode: "SEA_FCL" });
    await expectDomainError(
      createDocument(caller, fileId, {
        level: "HOUSE",
        documentType: "HAWB",
        issuedByAtlas: false,
        number: "TESTHAWB-1",
      }),
      "DOCUMENT_MODE_MISMATCH",
      422,
    );
  });

  it("applies the release type rule", async () => {
    const fileId = await make();
    await expectDomainError(
      createDocument(caller, fileId, mbl({ releaseType: undefined })),
      "RELEASE_TYPE_REQUIRED",
      422,
    );
    await expectDomainError(
      createDocument(caller, fileId, cmr({ releaseType: "TELEX" })),
      "RELEASE_TYPE_NOT_ALLOWED",
      422,
    );
  });

  it("refuses link targets that are not allowed or do not exist", async () => {
    const fileId = await make();
    await expectDomainError(
      createDocument(caller, fileId, mbl({ roadConsignmentId: "test_none" })),
      "NOT_FOUND",
      404,
    );
    await expectDomainError(
      createDocument(caller, fileId, cmr({ roadConsignmentId: "test_none" })),
      "NOT_FOUND",
      404,
    );
    await expectDomainError(
      createDocument(caller, fileId, cmr({ airwayBillId: "test_none" })),
      "LINK_TYPE_OPERATOR_ONLY",
      403,
    );
    const mawb: CreateDocumentBody = {
      level: "MASTER",
      documentType: "MAWB",
      issuedByAtlas: false,
      number: "TESTMAWB-1",
      airwayBillId: "test_none",
    };
    await expectDomainError(
      createDocument(caller, fileId, mawb),
      "LINK_TYPE_OPERATOR_ONLY",
      403,
    );
    await expectDomainError(
      createDocument({ ...caller, isSuperAdmin: true }, fileId, mawb),
      "NOT_FOUND",
      404,
    );
    await expectDomainError(
      createDocument(caller, fileId, mbl({ notifyAddressId: "test_none" })),
      "ADDRESS_NOT_FOUND",
      422,
    );
  });

  it("registering the same HBL number twice on one file is DOCUMENT_NUMBER_TAKEN", async () => {
    const fileId = await make();
    const body: CreateDocumentBody = {
      level: "HOUSE",
      documentType: "HBL",
      issuedByAtlas: false,
      number: "TESTHBL-DUP",
      releaseType: "TELEX",
    };
    await createDocument(caller, fileId, body);
    await expectDomainError(
      createDocument(caller, fileId, body),
      "DOCUMENT_NUMBER_TAKEN",
      409,
    );
  });

  // ---- rights ----

  it("draft on a SELLER-role file is DOCUMENT_ISSUE_NOT_ALLOWED; register passes", async () => {
    const fileId = await make(seller);
    await expectDomainError(
      createDocument(caller, fileId, hblDraft()),
      "DOCUMENT_ISSUE_NOT_ALLOWED",
      403,
    );
    const doc = await createDocument(caller, fileId, mbl());
    expect(doc.status).toBe("ISSUED");
    expect(doc.canEdit).toBe(true);
    expect(doc.canIssue).toBe(false);
  });

  it("range starting in a counterparty segment is FILE_SEGMENT_NOT_OWNED", async () => {
    const { fileId, road, sea } = await makeWithLegs();
    const mine = await createDocument(caller, fileId, hblDraft());
    await db
      .update(filePhaseSegments)
      .set({ ownership: "COUNTERPARTY" })
      .where(eq(filePhaseSegments.id, await segmentId(fileId, "PRE_CARRIAGE")));
    await expectDomainError(
      createDocument(
        caller,
        fileId,
        hblDraft({ fromLegId: road, toLegId: sea }),
      ),
      "FILE_SEGMENT_NOT_OWNED",
      403,
    );
    // Moving an editable document into that segment is refused too.
    await expectDomainError(
      patchDocument(caller, fileId, mine.id, {
        fromLegId: road,
        toLegId: sea,
      }),
      "FILE_SEGMENT_NOT_OWNED",
      403,
    );
  });

  // ---- patch ----

  it("patch edits a draft; patch on a RELEASED document is DOCUMENT_STATUS_INVALID", async () => {
    const fileId = await make({ ...forwarder, primaryMode: "SEA_FCL" });
    const draft = await createDocument(
      caller,
      fileId,
      hblDraft({ packages: 4, goodsDescription: "Test goods" }),
    );
    const patched = await patchDocument(caller, fileId, draft.id, {
      packages: 7,
      goodsDescription: null,
      consigneeAddressId: addr.shipper,
    });
    expect(patched.packages).toBe(7);
    expect(patched.goodsDescription).toBeNull();
    expect(patched.consigneeLabel).toBe("Test Shipper, Test City");
    expect(patched.status).toBe("DRAFT");
    await expectDomainError(
      patchDocument(caller, fileId, draft.id, { number: "TEST-2" }),
      "DOCUMENT_NUMBER_NOT_ALLOWED",
      422,
    );
    await setStatus(draft.id, "RELEASED");
    await expectDomainError(
      patchDocument(caller, fileId, draft.id, { packages: 1 }),
      "DOCUMENT_STATUS_INVALID",
      409,
    );
  });

  it("patching a registered document re-validates and keeps its milestone", async () => {
    const { fileId, road, sea } = await makeWithLegs();
    const doc = await createDocument(caller, fileId, mbl());
    await expectDomainError(
      patchDocument(caller, fileId, doc.id, { releaseType: null }),
      "RELEASE_TYPE_REQUIRED",
      422,
    );
    await expectDomainError(
      patchDocument(caller, fileId, doc.id, { number: null }),
      "DOCUMENT_NUMBER_REQUIRED",
      422,
    );
    const issuedAt = new Date("2026-04-02T08:00:00.000Z");
    const patched = await patchDocument(caller, fileId, doc.id, {
      issuedAt,
      fromLegId: road,
      toLegId: sea,
    });
    expect(patched.issuedAt).toEqual(issuedAt);
    const rows = await documentMilestones(doc.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].actualAt).toEqual(issuedAt);
    expect(rows[0].segmentId).toBe(await segmentId(fileId, "PRE_CARRIAGE"));
  });

  // ---- legs ----

  it("deleting a leg used by a document is LEG_IN_USE_BY_DOCUMENT; after void it deletes", async () => {
    const { fileId, road, sea } = await makeWithLegs();
    const doc = await createDocument(
      caller,
      fileId,
      hblDraft({ fromLegId: road, toLegId: sea }),
    );
    for (const legId of [road, sea]) {
      await expectDomainError(
        deleteLeg(caller, fileId, legId),
        "LEG_IN_USE_BY_DOCUMENT",
        409,
      );
    }
    await setStatus(doc.id, "VOID");
    await expect(deleteLeg(caller, fileId, sea)).resolves.toEqual({
      deleted: true,
    });
    const [row] = await db
      .select()
      .from(transportDocuments)
      .where(eq(transportDocuments.id, doc.id));
    expect(row.fromLegId).toBeNull();
    expect(row.toLegId).toBeNull();
  });

  it("reordering legs keeps the range readable", async () => {
    const fileId = await make();
    const first = await addLeg(caller, fileId, {
      segmentCode: "MAIN_CARRIAGE",
      mode: "SEA",
    });
    const second = await addLeg(caller, fileId, {
      segmentCode: "MAIN_CARRIAGE",
      mode: "ROAD",
    });
    const doc = await createDocument(
      caller,
      fileId,
      hblDraft({ fromLegId: first.id, toLegId: second.id }),
    );
    const { legs } = await reorderLegs(caller, fileId, [second.id, first.id]);
    const range = legRange(legs, doc.fromLegId ?? "", doc.toLegId ?? "");
    expect(range?.map((l) => l.id)).toEqual([second.id, first.id]);
  });

  // ---- tenancy and read model ----

  it("another company's caller gets NOT_FOUND on create and patch", async () => {
    const fileId = await make();
    const doc = await createDocument(caller, fileId, mbl());
    await expectDomainError(
      createDocument(stranger, fileId, mbl()),
      "NOT_FOUND",
      404,
    );
    await expectDomainError(
      patchDocument(stranger, fileId, doc.id, { packages: 1 }),
      "NOT_FOUND",
      404,
    );
    const otherFile = await make();
    await expectDomainError(
      patchDocument(caller, otherFile, doc.id, { packages: 1 }),
      "NOT_FOUND",
      404,
    );
  });

  it("getFile aggregate lists documents with canEdit, canIssue and actions", async () => {
    const fileId = await make();
    const master = await createDocument(caller, fileId, mbl());
    const house = await createDocument(caller, fileId, hblDraft());
    const { documents } = await getFile(caller, fileId);
    expect(documents.map((d) => d.id)).toEqual([house.id, master.id]);
    expect(documents[0]).toMatchObject({
      canEdit: true,
      canIssue: true,
      actions: {
        edit: true,
        issue: true,
        amend: false,
        release: false,
        void: true,
      },
    });
    expect(documents[1].actions).toEqual({
      edit: true,
      issue: false,
      amend: false,
      release: true,
      void: true,
      endorse: false,
      surrender: false,
    });
  });

  // ---- schemas ----

  it("body schemas parse dates and require at least one patch key", () => {
    const parsed = CreateDocumentBodySchema.parse({
      level: "MASTER",
      documentType: "MBL",
      issuedByAtlas: false,
      issuedAt: "2026-03-01T10:00:00Z",
    });
    expect(parsed.issuedAt).toEqual(new Date("2026-03-01T10:00:00Z"));
    expect(
      CreateDocumentBodySchema.safeParse({ ...parsed, issuedAt: null }).success,
    ).toBe(false);
    expect(PatchDocumentBodySchema.safeParse({}).success).toBe(false);
    expect(PatchDocumentBodySchema.safeParse({ level: "HOUSE" }).success).toBe(
      false,
    );
    expect(PatchDocumentBodySchema.parse({ packages: null })).toEqual({
      packages: null,
    });
    expect(
      PatchDocumentBodySchema.safeParse({ numberOfOriginals: 11 }).success,
    ).toBe(false);
  });
});
