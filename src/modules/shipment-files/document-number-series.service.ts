/**
 * @file document-number-series.service.ts
 * @description Numbering of the documents Atlas issues, one series per company,
 * document type and year: peek at the next number, take it inside the issuing
 * transaction, and change the prefix or padding of a series. A series row is
 * created with the defaults the first time a number is taken.
 * @module @atlas/modules/shipment-files/document-number-series
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db } from "../../db/index.js";
import {
  companies,
  documentNumberSeries,
  type DocumentSeriesRow,
} from "../../db/schema/index.js";
import {
  assertTenantAccess,
  TenantAccessDeniedError,
} from "../../lib/tenancy/tenancy-context.js";
import type { TransportDocumentType } from "../../scm/engines/shipment-file.vocabulary.js";
import {
  companySeriesCode,
  defaultSeriesPrefix,
  formatDocumentNumber,
} from "../../scm/engines/transport-documents.engine.js";
import type { DbTx } from "./file-backfill.service.js";
import {
  FileDomainError,
  type FileCaller,
  type PatchSeriesBody,
} from "./shipment-files.schemas.js";

// ==== 1. DEFAULTS ====

const FIRST_NUMBER = 1;
const DEFAULT_PADDING = 5;

/** The single series of a company, type and year. */
const seriesKey = (
  companyId: string,
  type: TransportDocumentType,
  year: number,
) =>
  and(
    eq(documentNumberSeries.companyId, companyId),
    eq(documentNumberSeries.documentType, type),
    eq(documentNumberSeries.year, year),
  );

/** Prefix a new series of this company starts with. */
async function defaultPrefixFor(
  tx: DbTx,
  companyId: string,
  type: TransportDocumentType,
  year: number,
): Promise<string> {
  const [company] = await tx
    .select({ groupCode: companies.groupCode })
    .from(companies)
    .where(eq(companies.id, companyId));
  const code = companySeriesCode({
    id: companyId,
    groupCode: company?.groupCode ?? null,
  });
  return defaultSeriesPrefix(type, year, code);
}

// ==== 2. NUMBERING ====

/**
 * The number the next issue would get. Writes nothing.
 * @returns The formatted number and its sequence, to pass to `takeNumber`.
 */
export async function peekNextNumber(
  tx: DbTx,
  companyId: string,
  type: TransportDocumentType,
  year: number,
): Promise<{ number: string; seq: number }> {
  const [row] = await tx
    .select()
    .from(documentNumberSeries)
    .where(seriesKey(companyId, type, year));
  const prefix =
    row?.prefix ?? (await defaultPrefixFor(tx, companyId, type, year));
  const seq = row?.nextNumber ?? FIRST_NUMBER;
  const padding = row?.padding ?? DEFAULT_PADDING;
  return { number: formatDocumentNumber(prefix, seq, padding), seq };
}

/**
 * Takes the number with sequence `expectedSeq` and moves the series on.
 * @returns The formatted number, or null when the series is no longer at
 * `expectedSeq` because another issue took it first.
 */
export async function takeNumber(
  tx: DbTx,
  companyId: string,
  type: TransportDocumentType,
  year: number,
  expectedSeq: number,
): Promise<string | null> {
  await tx
    .insert(documentNumberSeries)
    .values({
      id: `dns_${randomUUID()}`,
      companyId,
      documentType: type,
      year,
      prefix: await defaultPrefixFor(tx, companyId, type, year),
      nextNumber: FIRST_NUMBER,
      padding: DEFAULT_PADDING,
    })
    .onConflictDoNothing({
      target: [
        documentNumberSeries.companyId,
        documentNumberSeries.documentType,
        documentNumberSeries.year,
      ],
    });
  const [taken] = await tx
    .update(documentNumberSeries)
    .set({
      nextNumber: sql`${documentNumberSeries.nextNumber} + 1`,
      updatedAt: new Date(),
    })
    .where(
      and(
        seriesKey(companyId, type, year),
        eq(documentNumberSeries.nextNumber, expectedSeq),
      ),
    )
    .returning({
      prefix: documentNumberSeries.prefix,
      nextNumber: documentNumberSeries.nextNumber,
      padding: documentNumberSeries.padding,
    });
  if (!taken) return null;
  // RETURNING gives the row after the increment.
  return formatDocumentNumber(
    taken.prefix,
    taken.nextNumber - 1,
    taken.padding,
  );
}

// ==== 3. SERIES SETTINGS ====

/** Refuses a series of another company as NOT_FOUND, like a foreign file. */
function assertSeriesAccess(
  series: DocumentSeriesRow,
  caller: FileCaller,
): void {
  try {
    assertTenantAccess(series.companyId, {
      organizationId: caller.companyId,
      userId: caller.userId,
      role: caller.role,
      isSuperAdmin: caller.isSuperAdmin,
    });
  } catch (err) {
    if (err instanceof TenantAccessDeniedError) {
      throw new FileDomainError("NOT_FOUND", 404);
    }
    throw err;
  }
}

/** Changes the prefix or padding used by the numbers not yet taken. */
export async function patchSeries(
  caller: FileCaller,
  id: string,
  body: PatchSeriesBody,
): Promise<DocumentSeriesRow> {
  const [series] = await db
    .select()
    .from(documentNumberSeries)
    .where(eq(documentNumberSeries.id, id));
  if (!series) throw new FileDomainError("NOT_FOUND", 404);
  assertSeriesAccess(series, caller);
  const [updated] = await db
    .update(documentNumberSeries)
    .set({
      prefix: body.prefix,
      padding: body.padding,
      updatedAt: new Date(),
    })
    .where(eq(documentNumberSeries.id, series.id))
    .returning();
  return updated;
}
