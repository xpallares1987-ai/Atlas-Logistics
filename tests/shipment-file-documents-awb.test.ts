/**
 * @file shipment-file-documents-awb.test.ts
 * @description Air waybill ownership through the HAWB and MAWB documents of a
 * shipment file (delivery 2): creation on register and issue, the global
 * number rule, renames on patch, and the tenant's link candidates and links.
 * Uses `test_sfdawb_*` fixtures and deletes only its own rows.
 * @module @atlas/tests/shipment-file-documents-awb
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { db } from "../src/db/index.js";
import { DocumentSignerService } from "../src/services/documents/document-signer.service.js";
import {
  addresses,
  airwayBills,
  companies,
  documentNumberSeries,
  documents,
  transportDocuments,
} from "../src/db/schema/index.js";
import { deleteTestShipmentFiles } from "./helpers/shipment-file-cleanup.js";
import {
  addLink,
  createFile,
} from "../src/modules/shipment-files/shipment-files.service.js";
import { addLeg } from "../src/modules/shipment-files/file-legs.service.js";
import { listLinkCandidates } from "../src/modules/shipment-files/file-link-candidates.service.js";
import {
  createDocument,
  patchDocument,
} from "../src/modules/shipment-files/transport-documents.service.js";
import { issueDocument } from "../src/modules/shipment-files/transport-document-lifecycle.service.js";
import {
  FileDomainError,
  LinkCandidatesQuerySchema,
  type CreateDocumentBody,
  type FileCaller,
} from "../src/modules/shipment-files/shipment-files.schemas.js";

// ==== 1. FIXTURES ====

const suffix = randomUUID().slice(0, 8);
const coA = `test_sfdawb_co_${suffix}`;
/** Unique company code: AWB numbers are global, so the series prefix must be. */
const code = `AWB${suffix}`.toUpperCase();
const caller: FileCaller = {
  userId: `test_sfdawb_user_${suffix}`,
  companyId: coA,
  role: "OPERATOR",
  isSuperAdmin: false,
};
const superCaller: FileCaller = { ...caller, isSuperAdmin: true };
/** A second tenant, for the company filter of the AWB ownership. */
const coB = `test_sfdawb_cob_${suffix}`;
const callerB: FileCaller = { ...caller, companyId: coB };
const createdFileIds: string[] = [];
/** AWBs inserted without a document; the shared cleanup does not know them. */
const looseAwbIds: string[] = [];

const addr = {
  aca: `test_sfdawb_aca_${suffix}`,
  mad: `test_sfdawb_mad_${suffix}`,
  mia: `test_sfdawb_mia_${suffix}`,
};

/** A forwarder file with one AIR main leg ESMAD -> USMIA. */
async function makeAirFile(as: FileCaller = caller) {
  const agg = await createFile(as, {
    role: "FORWARDER",
    actingFor: "BUYER",
    incotermRule: "EXW",
    incotermNamedPlace: "Madrid",
    primaryMode: "AIR",
  });
  const fileId = agg.file.id;
  createdFileIds.push(fileId);
  const leg = await addLeg(as, fileId, {
    segmentCode: "MAIN_CARRIAGE",
    mode: "AIR",
    contractingCarrierAddressId: addr.aca,
    fromAddressId: addr.mad,
    toAddressId: addr.mia,
    transportRef: "TEST123",
  });
  return { fileId, legId: leg.id };
}

const testNumber = () => `test_awbno_${randomUUID().slice(0, 12)}`;

const hawb = (
  legId: string,
  extra: Partial<CreateDocumentBody> = {},
): CreateDocumentBody => ({
  level: "HOUSE",
  documentType: "HAWB",
  issuedByAtlas: false,
  number: testNumber(),
  fromLegId: legId,
  toLegId: legId,
  ...extra,
});

async function looseAwb() {
  const id = `test_sfdawb_awb_${randomUUID().slice(0, 8)}`;
  const awbNumber = testNumber();
  await db.insert(airwayBills).values({ id, awbNumber });
  looseAwbIds.push(id);
  return { id, awbNumber };
}

const awbsNumbered = (awbNumber: string) =>
  db.select().from(airwayBills).where(eq(airwayBills.awbNumber, awbNumber));

async function awbById(id: string) {
  const [awb] = await db
    .select()
    .from(airwayBills)
    .where(eq(airwayBills.id, id));
  return awb;
}

async function expectDomainError(
  p: Promise<unknown>,
  errorCode: string,
  status: number,
): Promise<FileDomainError> {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(FileDomainError);
  expect((err as FileDomainError).code).toBe(errorCode);
  expect((err as FileDomainError).status).toBe(status);
  return err as FileDomainError;
}

/** A registered HAWB, so the company owns one air waybill. */
async function registered(as: FileCaller = caller) {
  const { fileId, legId } = await makeAirFile(as);
  const doc = await createDocument(as, fileId, hawb(legId));
  return { fileId, legId, doc, awbId: doc.airwayBillId as string };
}

// ==== 2. TESTS ====

describe("air waybill ownership", () => {
  beforeAll(async () => {
    await db.insert(companies).values([
      { id: coA, name: "Test SFDAWB Co", groupCode: code },
      { id: coB, name: "Test SFDAWB Co B", groupCode: `${code}B` },
    ]);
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
        id: addr.aca,
        addressType: "ACA",
        companyName: "Test Air Carrier",
      },
      {
        ...base,
        id: addr.mad,
        addressType: "POL",
        companyName: "Test Origin",
        unLocode: "ESMAD",
      },
      {
        ...base,
        id: addr.mia,
        addressType: "POD",
        companyName: "Test Destination",
        unLocode: "USMIA",
      },
    ]);
  });

  afterAll(async () => {
    await deleteTestShipmentFiles(createdFileIds);
    if (looseAwbIds.length > 0) {
      await db.delete(airwayBills).where(inArray(airwayBills.id, looseAwbIds));
    }
    await db
      .delete(addresses)
      .where(inArray(addresses.id, Object.values(addr)));
    await db.delete(companies).where(inArray(companies.id, [coA, coB]));
  });

  // ---- creation ----

  it("registering a HAWB creates its airway bill", async () => {
    const { fileId, legId } = await makeAirFile();
    const number = testNumber();
    const doc = await createDocument(
      caller,
      fileId,
      hawb(legId, { number, packages: 7, grossWeightKg: 120.5 }),
    );

    const rows = await awbsNumbered(number);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      type: "HAWB",
      originAirport: "MAD",
      destinationAirport: "MIA",
      flightNumber: "TEST123",
      pieces: 7,
      grossWeightKg: 120.5,
      volumeCbm: 0,
      status: "DRAFT",
    });
    expect(doc.airwayBillId).toBe(rows[0].id);
  });

  it("a MAWB without a range gets unknown airports and one piece", async () => {
    const { fileId } = await makeAirFile();
    const number = testNumber();
    await createDocument(caller, fileId, {
      level: "MASTER",
      documentType: "MAWB",
      issuedByAtlas: false,
      number,
    });
    const [awb] = await awbsNumbered(number);
    expect(awb).toMatchObject({
      type: "MAWB",
      originAirport: "---",
      destinationAirport: "---",
      flightNumber: null,
      pieces: 1,
    });
  });

  it("issuing a HAWB draft creates the airway bill with the series number", async () => {
    const { fileId, legId } = await makeAirFile();
    const draft = await createDocument(
      caller,
      fileId,
      hawb(legId, { issuedByAtlas: true, number: undefined }),
    );
    expect(draft.airwayBillId).toBeNull();

    const issued = await issueDocument(caller, fileId, draft.id, {
      now: new Date("2026-05-01T00:00:00.000Z"),
    });

    expect(issued.number).toBe(`HAWB-${code}-2026-00001`);
    const awb = await awbById(issued.airwayBillId as string);
    expect(awb.awbNumber).toBe(issued.number);
    expect(awb.originAirport).toBe("MAD");
  });

  it("a number already in airway_bills is AWB_NUMBER_TAKEN", async () => {
    const { fileId, legId } = await makeAirFile();
    const other = await looseAwb();
    const err = await expectDomainError(
      createDocument(caller, fileId, hawb(legId, { number: other.awbNumber })),
      "AWB_NUMBER_TAKEN",
      409,
    );
    expect(err.message).not.toContain(other.id);
    expect(err.message).not.toContain("_co_");
    const docs = await db
      .select()
      .from(transportDocuments)
      .where(eq(transportDocuments.fileId, fileId));
    expect(docs).toEqual([]);
  });

  it("does not name the company or document that holds a number", async () => {
    const theirs = await registered(callerB);
    const { fileId, legId } = await makeAirFile();
    const err = await expectDomainError(
      createDocument(
        caller,
        fileId,
        hawb(legId, { number: theirs.doc.number as string }),
      ),
      "AWB_NUMBER_TAKEN",
      409,
    );
    const body = JSON.stringify({ ...err, message: err.message });
    expect(body).not.toContain(coB);
    expect(body).not.toContain(theirs.doc.id);
    expect(body).not.toContain(theirs.awbId);
  });

  it("issuing skips a series number another air waybill holds", async () => {
    const { fileId, legId } = await makeAirFile();
    const held = `HAWB-${code}-2027-00001`;
    const heldId = `test_sfdawb_awb_${randomUUID().slice(0, 8)}`;
    await db.insert(airwayBills).values({ id: heldId, awbNumber: held });
    looseAwbIds.push(heldId);
    const before = await awbById(heldId);
    const draft = await createDocument(
      caller,
      fileId,
      hawb(legId, { issuedByAtlas: true, number: undefined }),
    );

    const issued = await issueDocument(caller, fileId, draft.id, {
      now: new Date("2027-05-01T00:00:00.000Z"),
    });

    expect(issued.number).toBe(`HAWB-${code}-2027-00002`);
    expect((await awbById(issued.airwayBillId as string)).awbNumber).toBe(
      issued.number,
    );
    const series = await db
      .select()
      .from(documentNumberSeries)
      .where(eq(documentNumberSeries.companyId, coA));
    expect(series.find((r) => r.year === 2027)?.nextNumber).toBe(3);
    const pdfs = await db
      .select({ id: documents.id })
      .from(documents)
      .where(
        eq(documents.url, `/api/files/${fileId}/documents/${draft.id}/pdf`),
      );
    expect(pdfs.map((r) => r.id)).toEqual([issued.pdfDocumentId]);
    expect(await awbById(heldId)).toEqual(before);
  });

  it("two companies issue their first MAWB without colliding", async () => {
    const issueMawb = async (as: FileCaller) => {
      const { fileId } = await makeAirFile(as);
      const draft = await createDocument(as, fileId, {
        level: "MASTER",
        documentType: "MAWB",
        issuedByAtlas: true,
      });
      return issueDocument(as, fileId, draft.id, {
        now: new Date("2031-05-01T00:00:00.000Z"),
      });
    };
    expect((await issueMawb(caller)).number).toBe(`MAWB-${code}-2031-00001`);

    const render = vi.spyOn(DocumentSignerService, "renderPdf");
    try {
      expect((await issueMawb(callerB)).number).toBe(
        `MAWB-${code}B-2031-00001`,
      );
      // One render: no attempt was lost to a number company A holds.
      expect(render).toHaveBeenCalledTimes(1);
    } finally {
      render.mockRestore();
    }
  });

  it("linking an air waybill of another document is AWB_NUMBER_TAKEN", async () => {
    const { awbId } = await registered();
    const { fileId, legId } = await makeAirFile();
    await expectDomainError(
      createDocument(superCaller, fileId, hawb(legId, { airwayBillId: awbId })),
      "AWB_NUMBER_TAKEN",
      409,
    );
  });

  // ---- patch ----

  it("patching the number renames the linked airway bill", async () => {
    const { fileId, doc, awbId } = await registered();
    const number = testNumber();
    const patched = await patchDocument(caller, fileId, doc.id, { number });
    expect(patched.airwayBillId).toBe(awbId);
    expect((await awbById(awbId)).awbNumber).toBe(number);
    expect(await awbsNumbered(doc.number as string)).toEqual([]);
  });

  it("patching the number to a held one is AWB_NUMBER_TAKEN", async () => {
    const { fileId, doc, awbId } = await registered();
    const other = await looseAwb();
    await expectDomainError(
      patchDocument(caller, fileId, doc.id, { number: other.awbNumber }),
      "AWB_NUMBER_TAKEN",
      409,
    );
    expect((await awbById(awbId)).awbNumber).toBe(doc.number);
    const [stored] = await db
      .select({ number: transportDocuments.number })
      .from(transportDocuments)
      .where(eq(transportDocuments.id, doc.id));
    expect(stored.number).toBe(doc.number);
  });

  it("patching the number of a document without an airway bill creates it", async () => {
    const { fileId, doc, awbId } = await registered();
    // A document registered before air waybills had an owner.
    await db
      .update(transportDocuments)
      .set({ airwayBillId: null })
      .where(eq(transportDocuments.id, doc.id));
    await db.delete(airwayBills).where(eq(airwayBills.id, awbId));

    const number = testNumber();
    const patched = await patchDocument(caller, fileId, doc.id, { number });

    const [awb] = await awbsNumbered(number);
    expect(patched.airwayBillId).toBe(awb.id);
  });

  it("a super admin moving the link does not rename the chosen airway bill", async () => {
    const { fileId, doc } = await registered();
    const other = await looseAwb();
    const patched = await patchDocument(superCaller, fileId, doc.id, {
      airwayBillId: other.id,
      number: testNumber(),
    });
    // The first AWB has no document now: the shared cleanup cannot find it.
    looseAwbIds.push(doc.airwayBillId as string);
    expect(patched.airwayBillId).toBe(other.id);
    expect((await awbById(other.id)).awbNumber).toBe(other.awbNumber);
  });

  // ---- tenant access ----

  it("tenant link candidates include the owned AWB", async () => {
    const { fileId, awbId } = await registered();
    const other = await looseAwb();
    const { items } = await listLinkCandidates(
      fileId,
      LinkCandidatesQuerySchema.parse({ type: "AIRWAY_BILL", limit: 50 }),
      caller,
    );
    const ids = items.map((i) => i.id);
    expect(ids).toContain(awbId);
    expect(ids).not.toContain(other.id);
  });

  it("another company's owned AWB is not listed or linkable", async () => {
    const theirs = await registered(callerB);
    const mine = await registered();
    const { items } = await listLinkCandidates(
      mine.fileId,
      LinkCandidatesQuerySchema.parse({ type: "AIRWAY_BILL", limit: 50 }),
      caller,
    );
    const ids = items.map((i) => i.id);
    expect(ids).toContain(mine.awbId);
    expect(ids).not.toContain(theirs.awbId);
    await expectDomainError(
      addLink(caller, mine.fileId, {
        linkRole: "AIRWAY_BILL",
        airwayBillId: theirs.awbId,
      }),
      "NOT_FOUND",
      404,
    );
  });

  it("tenant can link the owned AWB", async () => {
    const { fileId, doc, awbId } = await registered();
    const agg = await addLink(caller, fileId, {
      linkRole: "AIRWAY_BILL",
      airwayBillId: awbId,
    });
    const link = agg.links.find((l) => l.airwayBillId === awbId);
    expect(link?.label).toBe(doc.number);

    const other = await looseAwb();
    await expectDomainError(
      addLink(caller, fileId, {
        linkRole: "AIRWAY_BILL",
        airwayBillId: other.id,
      }),
      "NOT_FOUND",
      404,
    );
  });

  it("a tenant passing airwayBillId on a document is LINK_TYPE_OPERATOR_ONLY", async () => {
    const { fileId, legId, doc, awbId } = await registered();
    await expectDomainError(
      createDocument(caller, fileId, hawb(legId, { airwayBillId: awbId })),
      "LINK_TYPE_OPERATOR_ONLY",
      403,
    );
    await expectDomainError(
      patchDocument(caller, fileId, doc.id, { airwayBillId: null }),
      "LINK_TYPE_OPERATOR_ONLY",
      403,
    );
  });
});
