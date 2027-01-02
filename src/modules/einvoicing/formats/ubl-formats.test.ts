/**
 * @file ubl-formats.test.ts
 * @description Unit and integration tests for Slice 2 (#289): UBL 2.1 generation/parsing round-trips, XXE/DTD & size guards, EN 16931 + Spanish profile validation, PDF companion generation, and SHA-256 document archive integrity.
 * @module @atlas/modules/einvoicing/formats/ubl-formats.test
 * @see docs/superpowers/specs/2026-12-26-b2b-einvoicing-phase-2-formats-design.md
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { inArray } from "drizzle-orm";
import { db } from "../../../db/index.js";
import { companies } from "../../../db/schema/core/entities.js";
import { einvoicingDocuments } from "../../../db/schema/einvoicing.js";
import {
  computeSha256Hex,
  createInMemoryObjectStore,
  downloadVerifiedDocument,
  EinvoicingDocumentError,
  generateAndArchiveOutboundDocument,
  ingestInboundUblDocument,
} from "./document-archive.service.js";
import { validateEn16931 } from "./en16931-validator.js";
import { renderCompanionPdfBuffer } from "./pdf-companion.service.js";
import { MAX_UBL_XML_BYTES, type CanonicalEinvoice } from "./types.js";
import { generateUblXml } from "./ubl-generator.js";
import { parseUblXml } from "./ubl-parser.js";
import { buildUniqueInvoiceCode } from "./unique-code.js";

function sampleInvoice(
  overrides: Partial<CanonicalEinvoice> = {},
): CanonicalEinvoice {
  return {
    documentType: "INVOICE",
    series: "2027",
    number: "0001",
    issueDate: "2027-10-06",
    dueDate: "2027-11-05",
    currencyCode: "EUR",
    supplier: {
      name: "Atlas Freight & Logistics S.L.",
      taxId: "ESB12345678",
      address: {
        street: "Calle Marina 10",
        city: "Barcelona",
        postalCode: "08005",
        countryCode: "ES",
      },
    },
    customer: {
      name: "Iberia Cargo S.A.",
      taxId: "ESA87654321",
      address: {
        street: "Av. Castellana 200",
        city: "Madrid",
        postalCode: "28046",
        countryCode: "ES",
      },
    },
    lines: [
      {
        id: "1",
        description: "Flete marítimo FCL 40HC & gestión",
        quantity: 2,
        unitCode: "C62",
        unitPriceCents: 100_000,
        lineExtensionAmountCents: 200_000,
        taxCategoryCode: "S",
        taxRateBps: 2100,
      },
    ],
    taxSubtotals: [
      {
        taxableAmountCents: 200_000,
        taxAmountCents: 42_000,
        taxCategoryCode: "S",
        taxRateBps: 2100,
      },
    ],
    totals: {
      lineExtensionAmountCents: 200_000,
      taxExclusiveAmountCents: 200_000,
      taxTotalCents: 42_000,
      taxInclusiveAmountCents: 242_000,
      payableAmountCents: 242_000,
    },
    ...overrides,
  };
}

describe("UBL 2.1 generator, parser and EN 16931 validator", () => {
  it("builds deterministic unique invoice codes per Orden HAC/1028/2026 art. 6", () => {
    expect(
      buildUniqueInvoiceCode({
        issuerTaxId: " es b12345678 ",
        series: "a27",
        number: "0001",
        issueDate: "2027-10-06",
      }),
    ).toBe("ESB12345678|A27|0001|2027-10-06");
    expect(() =>
      buildUniqueInvoiceCode({
        issuerTaxId: "ES|BAD",
        series: "A",
        number: "1",
        issueDate: "2027-10-06",
      }),
    ).toThrow(RangeError);
  });

  it("round-trips Invoice and CreditNote XML cleanly with entity escaping and leading zeros", () => {
    const inv = sampleInvoice();
    expect(validateEn16931(inv).valid).toBe(true);
    const xml = generateUblXml(inv);
    expect(xml).toContain("&amp;");
    const parsed = parseUblXml(xml);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.doc.series).toBe("2027");
    expect(parsed.doc.number).toBe("0001");
    expect(parsed.doc.supplier.name).toBe("Atlas Freight & Logistics S.L.");
    expect(parsed.doc.totals.payableAmountCents).toBe(242_000);
    expect(validateEn16931(parsed.doc).valid).toBe(true);

    const cn = sampleInvoice({
      documentType: "CREDIT_NOTE",
      number: "0002",
      billingReferenceInvoiceNumber: "2027-0001",
      dueDate: undefined,
    });
    const cnXml = generateUblXml(cn);
    expect(cnXml).toContain("<CreditNote ");
    const parsedCn = parseUblXml(cnXml);
    expect(parsedCn.ok).toBe(true);
    if (!parsedCn.ok) return;
    expect(parsedCn.doc.documentType).toBe("CREDIT_NOTE");
    expect(parsedCn.doc.billingReferenceInvoiceNumber).toBe("2027-0001");
    expect(validateEn16931(parsedCn.doc).valid).toBe(true);
  });

  it("blocks DTD/ENTITY (XXE), oversized XML, and unsupported syntaxes", () => {
    const xxe =
      '<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><Invoice>&xxe;</Invoice>';
    const rXxe = parseUblXml(xxe);
    expect(rXxe.ok).toBe(false);
    if (!rXxe.ok) expect(rXxe.errors[0]?.ruleId).toBe("UBL-SEC-DTD-FORBIDDEN");

    const huge = Buffer.alloc(MAX_UBL_XML_BYTES + 1, "a");
    const rHuge = parseUblXml(huge);
    expect(rHuge.ok).toBe(false);
    if (!rHuge.ok) expect(rHuge.errors[0]?.ruleId).toBe("UBL-PARSE-SIZE");

    const cii = "<rsm:CrossIndustryInvoice></rsm:CrossIndustryInvoice>";
    const rCii = parseUblXml(cii);
    expect(rCii.ok).toBe(false);
    if (!rCii.ok) expect(rCii.errors[0]?.ruleId).toBe("UBL-SYNTAX-UNSUPPORTED");
  });

  it("catches EN 16931 arithmetic and Spanish profile errors", () => {
    const badTotals = sampleInvoice({
      totals: {
        lineExtensionAmountCents: 199_999,
        taxExclusiveAmountCents: 200_000,
        taxTotalCents: 42_000,
        taxInclusiveAmountCents: 242_001,
        payableAmountCents: 242_001,
      },
    });
    const res = validateEn16931(badTotals);
    expect(res.valid).toBe(false);
    const rules = res.issues.map((i) => i.ruleId);
    expect(rules).toContain("BR-09");
    expect(rules).toContain("BR-11");

    const badCn = sampleInvoice({
      documentType: "CREDIT_NOTE",
      billingReferenceInvoiceNumber: undefined,
    });
    expect(
      validateEn16931(badCn).issues.some((i) => i.ruleId === "BR-ES-02"),
    ).toBe(true);

    const badNif = sampleInvoice({
      supplier: {
        ...sampleInvoice().supplier,
        taxId: "NOT_A_NIF",
      },
    });
    expect(
      validateEn16931(badNif).issues.some((i) => i.ruleId === "BR-ES-01"),
    ).toBe(true);
  });

  it("renders a valid transitional companion PDF buffer via pdfkit", async () => {
    const pdf = await renderCompanionPdfBuffer(
      sampleInvoice(),
      "ESB12345678|2027|0001|2027-10-06",
    );
    expect(pdf.subarray(0, 4).toString("ascii")).toBe("%PDF");
    expect(pdf.byteLength).toBeGreaterThan(500);
  });
});

describe("einvoicing document archive & integrity", () => {
  const TEST_COS = ["test_einv_doc_a", "test_einv_doc_b"];

  beforeAll(async () => {
    await db
      .insert(companies)
      .values(TEST_COS.map((id) => ({ id, name: `Test ${id}` })))
      .onConflictDoNothing();
  });

  afterAll(async () => {
    await db
      .delete(einvoicingDocuments)
      .where(inArray(einvoicingDocuments.companyId, TEST_COS));
    await db.delete(companies).where(inArray(companies.id, TEST_COS));
  });

  it("archives outbound XML + companion PDF, verifies SHA-256, isolates tenants, and detects tampering", async () => {
    const store = createInMemoryObjectStore();
    const doc = await generateAndArchiveOutboundDocument(
      { userId: "u1", companyId: "test_einv_doc_a" },
      sampleInvoice(),
      { includePdfCompanion: true, store },
    );
    expect(doc.validationStatus).toBe("VALID");
    expect(doc.pdfCompanionObjectKey).toBeTruthy();
    expect(doc.pdfCompanionSha256).toHaveLength(64);

    // Duplicate blocked
    await expect(
      generateAndArchiveOutboundDocument(
        { userId: "u1", companyId: "test_einv_doc_a" },
        sampleInvoice(),
        { store },
      ),
    ).rejects.toMatchObject({ code: "DUPLICATE_DOCUMENT" });

    // Verified download succeeds for owner
    const got = await downloadVerifiedDocument(
      { userId: "u1", companyId: "test_einv_doc_a" },
      doc.id,
      store,
    );
    expect(computeSha256Hex(got.bytes)).toBe(doc.sha256);

    // Foreign tenant gets NOT_FOUND
    await expect(
      downloadVerifiedDocument(
        { userId: "u2", companyId: "test_einv_doc_b" },
        doc.id,
        store,
      ),
    ).rejects.toBeInstanceOf(EinvoicingDocumentError);

    // Tampered storage bytes trigger INTEGRITY_MISMATCH
    store.objects.set(
      doc.objectKey,
      Buffer.from("<Invoice>tampered</Invoice>"),
    );
    await expect(
      downloadVerifiedDocument(
        { userId: "u1", companyId: "test_einv_doc_a" },
        doc.id,
        store,
      ),
    ).rejects.toMatchObject({ code: "INTEGRITY_MISMATCH" });
  });

  it("ingests valid inbound UBL 2.1 XML and blocks invalid outbound generation", async () => {
    const store = createInMemoryObjectStore();
    const xml = generateUblXml(sampleInvoice({ number: "0099" }));
    const inbound = await ingestInboundUblDocument(
      { userId: "u1", companyId: "test_einv_doc_b" },
      xml,
      store,
    );
    expect(inbound.direction).toBe("INBOUND");
    expect(inbound.validationStatus).toBe("VALID");

    await expect(
      generateAndArchiveOutboundDocument(
        { userId: "u1", companyId: "test_einv_doc_a" },
        sampleInvoice({ number: "0100", lines: [] }),
        { store },
      ),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  });
});
