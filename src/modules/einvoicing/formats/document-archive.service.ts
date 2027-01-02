/**
 * @file document-archive.service.ts
 * @description Archives immutable UBL 2.1 XML bytes (and optional companion PDF) in StorageService (S3/MinIO) with SHA-256 integrity checks and metadata rows in einvoicing_documents.
 * @module @atlas/modules/einvoicing/formats/document-archive
 * @see docs/superpowers/specs/2026-12-26-b2b-einvoicing-phase-2-formats-design.md
 */
import crypto from "node:crypto";
import { PutObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "../../../db/index.js";
import { einvoicingDocuments } from "../../../db/schema/einvoicing.js";
import { assertTenantAccess } from "../../../lib/tenancy/tenancy-context.js";
import { StorageService } from "../../../services/storage/storage.service.js";
import { validateEn16931 } from "./en16931-validator.js";
import { renderCompanionPdfBuffer } from "./pdf-companion.service.js";
import {
  EN16931_RULESET_VERSION,
  UBL_SCHEMA_VERSION,
  UBL_SYNTAX,
  type CanonicalEinvoice,
  type ValidationIssue,
} from "./types.js";
import { generateUblXml } from "./ubl-generator.js";
import { parseUblXml } from "./ubl-parser.js";
import { buildUniqueInvoiceCode } from "./unique-code.js";

// ==== 1. OBJECT STORE PORT ====

export interface EinvoicingObjectStore {
  putObject(key: string, body: Buffer, contentType: string): Promise<void>;
  getObject(key: string): Promise<Buffer>;
}

/** Default S3/MinIO adapter reusing the singleton StorageService (lazy client init). */
export function createS3EinvoicingObjectStore(
  storage: StorageService = StorageService.getInstance(),
): EinvoicingObjectStore {
  return {
    async putObject(key: string, body: Buffer, contentType: string) {
      await storage.getS3Client().send(
        new PutObjectCommand({
          Bucket: storage.getBucketName(),
          Key: key,
          Body: body,
          ContentType: contentType,
        }),
      );
    },
    async getObject(key: string) {
      const out = await storage.getS3Client().send(
        new GetObjectCommand({
          Bucket: storage.getBucketName(),
          Key: key,
        }),
      );
      if (!out.Body) {
        throw new Error(`Object body missing for key '${key}'.`);
      }
      const bytes = await out.Body.transformToByteArray();
      return Buffer.from(bytes);
    },
  };
}

/** Deterministic in-memory adapter for unit/integration tests without MinIO. */
export function createInMemoryObjectStore(): EinvoicingObjectStore & {
  objects: Map<string, Buffer>;
} {
  const objects = new Map<string, Buffer>();
  return {
    objects,
    async putObject(key: string, body: Buffer) {
      objects.set(key, Buffer.from(body));
    },
    async getObject(key: string) {
      const hit = objects.get(key);
      if (!hit) throw new Error(`Object not found for key '${key}'.`);
      return Buffer.from(hit);
    },
  };
}

// ==== 2. HELPERS ====

export function computeSha256Hex(buffer: Buffer): string {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function makeObjectKey(
  companyId: string,
  direction: "OUTBOUND" | "INBOUND",
  docId: string,
  ext: "xml" | "pdf",
): string {
  return `einvoicing/${companyId}/${direction.toLowerCase()}/${docId}.${ext}`;
}

export class EinvoicingDocumentError extends Error {
  constructor(
    public readonly code:
      | "VALIDATION_FAILED"
      | "NOT_FOUND"
      | "INTEGRITY_MISMATCH"
      | "DUPLICATE_DOCUMENT",
    message: string,
    public readonly statusCode: 404 | 409 | 422 | 500,
    public readonly issues?: ValidationIssue[],
  ) {
    super(message);
    this.name = "EinvoicingDocumentError";
  }
}

export interface DocumentArchiveCaller {
  userId: string;
  companyId: string;
}

export interface ArchiveOutboundOptions {
  invoiceId?: string | null;
  replacesInvoiceCode?: string | null;
  includePdfCompanion?: boolean;
  store?: EinvoicingObjectStore;
}

// ==== 3. PUBLIC API ====

/**
 * Validates, generates UBL 2.1 XML, optionally renders the transitional companion PDF,
 * stores immutable bytes in ObjectStorage, and inserts metadata into einvoicing_documents.
 * Strictly blocks issuance if EN 16931 validation fails.
 */
export async function generateAndArchiveOutboundDocument(
  caller: DocumentArchiveCaller,
  canonical: CanonicalEinvoice,
  options: ArchiveOutboundOptions = {},
) {
  assertTenantAccess(caller.companyId);
  const validation = validateEn16931(canonical);
  if (!validation.valid) {
    throw new EinvoicingDocumentError(
      "VALIDATION_FAILED",
      "Generated invoice failed EN 16931 validation; issuance blocked.",
      422,
      validation.issues,
    );
  }

  const xml = generateUblXml(canonical);
  const xmlBuffer = Buffer.from(xml, "utf8");
  const sha256 = computeSha256Hex(xmlBuffer);
  const uniqueInvoiceCode = buildUniqueInvoiceCode({
    issuerTaxId: canonical.supplier.taxId,
    series: canonical.series,
    number: canonical.number,
    issueDate: canonical.issueDate,
  });

  const [existing] = await db
    .select({ id: einvoicingDocuments.id })
    .from(einvoicingDocuments)
    .where(
      and(
        eq(einvoicingDocuments.companyId, caller.companyId),
        eq(einvoicingDocuments.uniqueInvoiceCode, uniqueInvoiceCode),
        eq(einvoicingDocuments.direction, "OUTBOUND"),
      ),
    )
    .limit(1);
  if (existing) {
    throw new EinvoicingDocumentError(
      "DUPLICATE_DOCUMENT",
      `Outbound document '${uniqueInvoiceCode}' already exists for this company.`,
      409,
    );
  }

  const store = options.store ?? createS3EinvoicingObjectStore();
  const id = crypto.randomUUID();
  const objectKey = makeObjectKey(caller.companyId, "OUTBOUND", id, "xml");
  await store.putObject(objectKey, xmlBuffer, "application/xml; charset=utf-8");

  let pdfKey: string | null = null;
  let pdfSha: string | null = null;
  if (options.includePdfCompanion) {
    const pdfBuf = await renderCompanionPdfBuffer(canonical, uniqueInvoiceCode);
    pdfKey = makeObjectKey(caller.companyId, "OUTBOUND", id, "pdf");
    pdfSha = computeSha256Hex(pdfBuf);
    await store.putObject(pdfKey, pdfBuf, "application/pdf");
  }

  const [row] = await db
    .insert(einvoicingDocuments)
    .values({
      id,
      companyId: caller.companyId,
      invoiceId: options.invoiceId ?? null,
      direction: "OUTBOUND",
      uniqueInvoiceCode,
      replacesInvoiceCode: options.replacesInvoiceCode ?? null,
      documentType: canonical.documentType,
      syntax: UBL_SYNTAX,
      schemaVersion: UBL_SCHEMA_VERSION,
      rulesetVersion: EN16931_RULESET_VERSION,
      objectKey,
      sha256,
      byteSize: xmlBuffer.byteLength,
      pdfCompanionObjectKey: pdfKey,
      pdfCompanionSha256: pdfSha,
      validationStatus: "VALID",
      validationErrors: null,
      createdAt: new Date().toISOString(),
      createdBy: caller.userId,
    })
    .returning();

  return row;
}

/**
 * Parses, validates and archives an incoming UBL 2.1 XML document (INBOUND).
 * Invalid XML payloads that parse structurally are still rejected with 422 before archival.
 */
export async function ingestInboundUblDocument(
  caller: DocumentArchiveCaller,
  xmlInput: string | Buffer,
  store: EinvoicingObjectStore = createS3EinvoicingObjectStore(),
) {
  assertTenantAccess(caller.companyId);
  const xmlBuffer =
    typeof xmlInput === "string" ? Buffer.from(xmlInput, "utf8") : xmlInput;
  const parsed = parseUblXml(xmlBuffer);
  if (!parsed.ok) {
    throw new EinvoicingDocumentError(
      "VALIDATION_FAILED",
      "Incoming XML failed UBL 2.1 parsing.",
      422,
      parsed.errors,
    );
  }
  const validation = validateEn16931(parsed.doc);
  if (!validation.valid) {
    throw new EinvoicingDocumentError(
      "VALIDATION_FAILED",
      "Incoming UBL 2.1 document failed EN 16931 validation.",
      422,
      validation.issues,
    );
  }

  const sha256 = computeSha256Hex(xmlBuffer);
  const uniqueInvoiceCode = buildUniqueInvoiceCode({
    issuerTaxId: parsed.doc.supplier.taxId,
    series: parsed.doc.series,
    number: parsed.doc.number,
    issueDate: parsed.doc.issueDate,
  });

  const [existing] = await db
    .select({ id: einvoicingDocuments.id })
    .from(einvoicingDocuments)
    .where(
      and(
        eq(einvoicingDocuments.companyId, caller.companyId),
        eq(einvoicingDocuments.uniqueInvoiceCode, uniqueInvoiceCode),
        eq(einvoicingDocuments.direction, "INBOUND"),
      ),
    )
    .limit(1);
  if (existing) {
    throw new EinvoicingDocumentError(
      "DUPLICATE_DOCUMENT",
      `Inbound document '${uniqueInvoiceCode}' already exists for this company.`,
      409,
    );
  }

  const id = crypto.randomUUID();
  const objectKey = makeObjectKey(caller.companyId, "INBOUND", id, "xml");
  await store.putObject(objectKey, xmlBuffer, "application/xml; charset=utf-8");

  const [row] = await db
    .insert(einvoicingDocuments)
    .values({
      id,
      companyId: caller.companyId,
      invoiceId: null,
      direction: "INBOUND",
      uniqueInvoiceCode,
      replacesInvoiceCode: null,
      documentType: parsed.doc.documentType,
      syntax: UBL_SYNTAX,
      schemaVersion: UBL_SCHEMA_VERSION,
      rulesetVersion: EN16931_RULESET_VERSION,
      objectKey,
      sha256,
      byteSize: xmlBuffer.byteLength,
      pdfCompanionObjectKey: null,
      pdfCompanionSha256: null,
      validationStatus: "VALID",
      validationErrors: null,
      createdAt: new Date().toISOString(),
      createdBy: caller.userId,
    })
    .returning();

  return row;
}

/**
 * Retrieves an archived document strictly scoped to caller.companyId and verifies
 * its SHA-256 checksum against the stored original bytes before returning them.
 */
export async function downloadVerifiedDocument(
  caller: DocumentArchiveCaller,
  documentId: string,
  store: EinvoicingObjectStore = createS3EinvoicingObjectStore(),
): Promise<{
  document: typeof einvoicingDocuments.$inferSelect;
  bytes: Buffer;
}> {
  assertTenantAccess(caller.companyId);
  const [doc] = await db
    .select()
    .from(einvoicingDocuments)
    .where(
      and(
        eq(einvoicingDocuments.id, documentId),
        eq(einvoicingDocuments.companyId, caller.companyId),
        isNull(einvoicingDocuments.deletedAt),
      ),
    )
    .limit(1);

  if (!doc) {
    throw new EinvoicingDocumentError(
      "NOT_FOUND",
      "E-invoicing document not found.",
      404,
    );
  }

  const bytes = await store.getObject(doc.objectKey);
  const actualSha = computeSha256Hex(bytes);
  if (actualSha !== doc.sha256) {
    throw new EinvoicingDocumentError(
      "INTEGRITY_MISMATCH",
      "Stored document checksum does not match archived SHA-256 digest.",
      500,
    );
  }

  return { document: doc, bytes };
}
