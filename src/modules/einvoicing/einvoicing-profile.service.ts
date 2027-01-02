/**
 * @file einvoicing-profile.service.ts
 * @description Reads and writes the caller's company e-invoicing profile and returns its applicability and the obligations in force today. Every query is scoped to the caller's companyId.
 * @module @atlas/modules/einvoicing/profile-service
 * @see docs/superpowers/specs/2026-12-26-b2b-einvoicing-phase-1-scope-design.md
 */
import { eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import { einvoicingProfiles } from "../../db/schema/einvoicing.js";
import { assertTenantAccess } from "../../lib/tenancy/tenancy-context.js";
import {
  evaluateEinvoicingApplicability,
  obligationsOn,
  type ApplicabilityResult,
  type EntityKind,
  type ObligationsOnDate,
} from "./applicability.js";
import {
  evaluateInvoiceEinvoicingScope,
  type EinvoicingChannelMode,
  type InvoiceEinvoicingScope,
} from "./exemptions.js";
import type {
  EvaluateInvoiceScopeBody,
  PutEinvoicingProfileBody,
} from "./einvoicing.schemas.js";

// ==== 1. TYPES ====

export interface EinvoicingCaller {
  userId: string;
  companyId: string;
}

export interface EinvoicingProfileView {
  profile: {
    priorYearVatTurnoverEur: number | null;
    entityKind: EntityKind | null;
    channelMode: EinvoicingChannelMode | null;
    updatedAt: string | null;
  };
  applicability: ApplicabilityResult;
  obligationsToday: ObligationsOnDate;
  evaluatedOn: string;
}

// ==== 2. HELPERS ====

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

async function buildView(companyId: string): Promise<EinvoicingProfileView> {
  assertTenantAccess(companyId);
  const [row] = await db
    .select()
    .from(einvoicingProfiles)
    .where(eq(einvoicingProfiles.companyId, companyId))
    .limit(1);
  const today = todayIso();
  const profile = {
    priorYearVatTurnoverEur: row?.priorYearVatTurnoverEur ?? null,
    entityKind: (row?.entityKind ?? null) as EntityKind | null,
    channelMode: (row?.channelMode ?? null) as EinvoicingChannelMode | null,
    updatedAt: row?.updatedAt ?? null,
  };
  const applicability = evaluateEinvoicingApplicability(
    {
      priorYearVatTurnoverEur: profile.priorYearVatTurnoverEur,
      entityKind: profile.entityKind,
    },
    today,
  );
  return {
    profile,
    applicability,
    obligationsToday: obligationsOn(applicability, today),
    evaluatedOn: today,
  };
}

// ==== 3. PUBLIC API ====

/** Returns the caller's company profile with its applicability and today's obligations. */
export async function getEinvoicingProfile(
  caller: EinvoicingCaller,
): Promise<EinvoicingProfileView> {
  return buildView(caller.companyId);
}

/**
 * Stores the caller's company inputs (upsert on the company id) and returns the refreshed view.
 * @param caller Authenticated caller; its companyId is the only tenant written.
 * @param body Validated profile inputs.
 */
export async function putEinvoicingProfile(
  caller: EinvoicingCaller,
  body: PutEinvoicingProfileBody,
): Promise<EinvoicingProfileView> {
  assertTenantAccess(caller.companyId);
  const now = new Date().toISOString();
  const [existing] = await db
    .select({ channelMode: einvoicingProfiles.channelMode })
    .from(einvoicingProfiles)
    .where(eq(einvoicingProfiles.companyId, caller.companyId))
    .limit(1);
  const nextChannelMode =
    body.channelMode !== undefined
      ? body.channelMode
      : (existing?.channelMode ?? null);

  await db
    .insert(einvoicingProfiles)
    .values({
      companyId: caller.companyId,
      priorYearVatTurnoverEur: body.priorYearVatTurnoverEur,
      entityKind: body.entityKind,
      channelMode: nextChannelMode,
      updatedAt: now,
      updatedBy: caller.userId,
    })
    .onConflictDoUpdate({
      target: einvoicingProfiles.companyId,
      set: {
        priorYearVatTurnoverEur: body.priorYearVatTurnoverEur,
        entityKind: body.entityKind,
        channelMode: nextChannelMode,
        updatedAt: now,
        updatedBy: caller.userId,
      },
    });
  return buildView(caller.companyId);
}

/**
 * Evaluates e-invoicing scope for a specific invoice using the caller company's stored profile
 * together with the recipient's establishment and optional art. 3-4 exemptions.
 */
export async function evaluateCallerInvoiceScope(
  caller: EinvoicingCaller,
  body: EvaluateInvoiceScopeBody,
): Promise<InvoiceEinvoicingScope> {
  assertTenantAccess(caller.companyId);
  const [row] = await db
    .select()
    .from(einvoicingProfiles)
    .where(eq(einvoicingProfiles.companyId, caller.companyId))
    .limit(1);
  const invoiceDate = body.invoiceDate ?? todayIso();
  return evaluateInvoiceEinvoicingScope(
    {
      priorYearVatTurnoverEur: row?.priorYearVatTurnoverEur ?? null,
      entityKind: (row?.entityKind ?? null) as EntityKind | null,
    },
    body.recipient,
    body.context,
    invoiceDate,
  );
}
