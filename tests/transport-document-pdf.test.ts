/**
 * @file transport-document-pdf.test.ts
 * @description Tests of the render payload of the transport documents (delivery 2):
 * the render type per document type, no demo fallbacks of the renderers on
 * sparse documents, AWB airports from the AIR leg, a PDF per renderer and the
 * seal. No database writes.
 * @module @atlas/tests/transport-document-pdf
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import crypto from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TransportDocumentRow } from "../src/db/schema/index.js";
import { DocumentSignerService } from "../src/services/documents/document-signer.service.js";
import { PDFService } from "../src/services/pdf.service.js";
import { TRANSPORT_DOCUMENT_TYPES } from "../src/scm/engines/shipment-file.vocabulary.js";
import {
  buildRenderPayload,
  renderDocumentPdf,
  renderTypeFor,
  type RenderInput,
  type RenderLeg,
} from "../src/modules/shipment-files/transport-document-pdf.js";

// ==== 1. FIXTURES ====

/** Values the renderers print when a box is not filled. */
const DEMO_VALUES = [
  "Global Shipper S.L.",
  "Atlas Client Corp",
  "MSC Vessel",
  "001A",
  "General Multimodal Cargo",
  "SH-DEFAULT",
  "075-88192031",
  "Iberia Cargo",
  "MAD - Madrid",
  "MIA - Miami",
  "Knight-Swift",
  "8812-LZB",
  "CMR-DEFAULT",
  "Paris",
];

function docRow(
  overrides: Partial<TransportDocumentRow> = {},
): TransportDocumentRow {
  return {
    id: "tdoc_test_pdf",
    companyId: "test_pdf_co",
    fileId: "test_pdf_file",
    level: "HOUSE",
    documentType: "HBL",
    number: null,
    status: "DRAFT",
    releaseType: null,
    issuedByAtlas: true,
    issuerAddressId: null,
    shipperAddressId: null,
    consigneeAddressId: null,
    notifyAddressId: null,
    fromLegId: null,
    toLegId: null,
    packages: null,
    packageType: null,
    grossWeightKg: null,
    volumeCbm: null,
    goodsDescription: null,
    marksAndNumbers: null,
    freightTerms: null,
    placeOfIssue: null,
    numberOfOriginals: null,
    revision: 0,
    issuedAt: null,
    releasedAt: null,
    voidedAt: null,
    voidReason: null,
    pdfDocumentId: null,
    airwayBillId: null,
    roadConsignmentId: null,
    createdAt: new Date("2026-03-01T00:00:00Z"),
    updatedAt: new Date("2026-03-01T00:00:00Z"),
    ...overrides,
  } as TransportDocumentRow;
}

const leg = (overrides: Partial<RenderLeg> = {}): RenderLeg => ({
  mode: "SEA",
  fromLabel: null,
  toLabel: null,
  carrierLabel: null,
  fromUnLocode: null,
  toUnLocode: null,
  transportMeansName: null,
  transportRef: null,
  ...overrides,
});

function input(
  doc: TransportDocumentRow,
  overrides: Partial<RenderInput> = {},
): RenderInput {
  return {
    doc,
    number: "TEST-00001",
    revision: 0,
    parties: { issuer: null, shipper: null, consignee: null, notify: null },
    legs: [],
    issuedAt: new Date("2026-03-02T10:00:00Z"),
    ...overrides,
  };
}

// ==== 2. TESTS ====

describe("transport document PDF", () => {
  afterEach(() => vi.restoreAllMocks());

  it("renderTypeFor maps every type", () => {
    expect(
      Object.fromEntries(
        TRANSPORT_DOCUMENT_TYPES.map((t) => [t, renderTypeFor(t)]),
      ),
    ).toEqual({
      HBL: "HBL",
      FBL: "HBL",
      HAWB: "AWB",
      CMR: "ECMR",
      CIM: "CIM",
      MBL: "HBL",
      SWB: "HBL",
      MAWB: "AWB",
    });
    const title = (documentType: "HBL" | "FBL" | "MBL" | "SWB") =>
      buildRenderPayload(input(docRow({ documentType }))).payload.title;
    expect([title("HBL"), title("FBL"), title("MBL"), title("SWB")]).toEqual([
      "HOUSE BILL OF LADING",
      "FIATA MULTIMODAL BILL OF LADING",
      "MASTER BILL OF LADING",
      "SEA WAYBILL",
    ]);
  });

  it("buildRenderPayload never falls back to demo values", () => {
    const { renderType, payload } = buildRenderPayload(input(docRow()));
    expect(renderType).toBe("HBL");
    const text = JSON.stringify(payload);
    for (const demo of DEMO_VALUES) expect(text).not.toContain(demo);
    expect(payload.blNumber).toBe("TEST-00001");
    expect(payload.notifyParty).toBe("—");
    expect(payload.vessel).toBe("—");
  });

  it("hands no demo value to any renderer for a sparse document", async () => {
    const spies = [
      vi.spyOn(PDFService, "generateHBL"),
      vi.spyOn(PDFService, "generateAirWaybill"),
      vi.spyOn(PDFService, "generateEcmrWaybill"),
      vi.spyOn(PDFService, "generateCimConsignmentNote"),
    ];
    for (const documentType of ["HBL", "HAWB", "CMR", "CIM"] as const) {
      await renderDocumentPdf(input(docRow({ documentType })));
    }
    const sent = JSON.stringify(spies.map((s) => s.mock.calls[0]?.[0]));
    for (const demo of [
      ...DEMO_VALUES,
      "IB6251",
      "Marc Vidal",
      "UNION_GOODS",
    ]) {
      expect(sent).not.toContain(demo);
    }
    // The signer must not replace an unknown number or date with its own.
    const awb = spies[1].mock.calls[0][0] as unknown as Record<string, unknown>;
    expect(awb.grossWeightKg).toBe("—");
    const cmr = spies[2].mock.calls[0][0] as unknown as Record<string, unknown>;
    expect([cmr.pickupDate, cmr.deliveryDate, cmr.totalGrossWeightKg]).toEqual([
      "—",
      "—",
      "—",
    ]);
  });

  it("HAWB payload takes airports from the AIR leg un_locode", () => {
    const { payload } = buildRenderPayload(
      input(docRow({ documentType: "HAWB" }), {
        legs: [
          leg({ mode: "ROAD", fromUnLocode: "ESZAZ", toUnLocode: "ESMAD" }),
          leg({
            mode: "AIR",
            fromUnLocode: "ESMAD",
            toUnLocode: "USMIA",
            transportRef: "TEST123",
          }),
        ],
      }),
    );
    expect(payload).toMatchObject({
      originAirport: "MAD",
      destinationAirport: "MIA",
      airportOfDeparture: "MAD",
      airportOfDestination: "MIA",
      flightNumber: "TEST123",
    });
    const none = buildRenderPayload(input(docRow({ documentType: "HAWB" })));
    expect(none.payload.originAirport).toBe("---");
  });

  it("prints routing, release and amendment boxes of an HBL", () => {
    const { payload } = buildRenderPayload(
      input(
        docRow({
          releaseType: "ORIGINAL",
          numberOfOriginals: 2,
          freightTerms: "COLLECT",
          goodsDescription: "Test goods",
          packages: 4,
        }),
        {
          revision: 1,
          legs: [
            leg({
              mode: "ROAD",
              fromLabel: "A, X",
              toLabel: "B, Y",
              transportRef: "TRUCK1",
            }),
            leg({
              fromLabel: "B, Y",
              toLabel: "C, Z",
              transportMeansName: "Test Ship",
              transportRef: "V1",
            }),
          ],
        },
      ),
    );
    expect(payload).toMatchObject({
      placeOfReceipt: "A, X",
      placeOfDelivery: "C, Z",
      portOfLoading: "B, Y",
      portOfDischarge: "C, Z",
      vessel: "Test Ship",
      voyage: "V1",
      routing: [
        "1. ROAD A, X → B, Y TRUCK1",
        "2. SEA B, Y → C, Z Test Ship/V1",
      ],
      releaseType: "ORIGINAL",
      numberOfOriginals: 2,
      freightTerms: "COLLECT",
      amendment: 1,
    });
  });

  it("renders a PDF buffer for HBL, HAWB, CMR and CIM", async () => {
    for (const documentType of ["HBL", "HAWB", "CMR", "CIM"] as const) {
      const { bytes } = await renderDocumentPdf(
        input(docRow({ documentType })),
      );
      expect(bytes.subarray(0, 4).toString()).toBe("%PDF");
    }
  });

  it("a renderer failure is DOCUMENT_RENDER_FAILED", async () => {
    vi.spyOn(DocumentSignerService, "renderPdf").mockRejectedValueOnce(
      new Error("boom"),
    );
    await expect(renderDocumentPdf(input(docRow()))).rejects.toMatchObject({
      code: "DOCUMENT_RENDER_FAILED",
      status: 500,
    });
  });

  it("buildSeal hashes the bytes", () => {
    const bytes = Buffer.from("%PDF-test");
    const seal = DocumentSignerService.buildSeal(bytes, {
      signedBy: "test_signer",
      signerTitle: "Test Company",
    });
    expect(seal.sha256Hash).toBe(
      crypto.createHash("sha256").update(bytes).digest("hex"),
    );
    expect(seal).toMatchObject({
      status: "SIGNED",
      signedBy: "test_signer",
      signerTitle: "Test Company",
    });
    expect(seal.signerCertificate).toMatch(/^CERT-ATLAS-PKI-\d{6}$/);
    expect(seal.signedAt).toBeInstanceOf(Date);
  });
});
