/**
 * @file tenant-guard.ts
 * @description Central cross-tenant guard. A global preHandler resolves every
 * tenant-owned entity a request names (shipment, booking, quote, invoice,
 * document, claim) and refuses the request with 403 when the entity belongs to
 * another company. Also exposes query helpers that scope shipment-child tables
 * to the caller's company.
 * @module @atlas/api/lib/tenancy/tenant-guard
 * @see {@link docs/adr/0076-central-tenant-isolation-guard.md}
 */

import { eq, inArray, or, type Column, type SQL } from "drizzle-orm";
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import { db } from "../../db/index.js";
import { shipments, bookings } from "../../db/schema/operations.js";
import { quotes } from "../../db/schema/pricing.js";
import { invoices } from "../../db/schema/finance.js";
import { documents } from "../../db/schema/support.js";
import { cargoClaims } from "../../db/schema/claims.js";
import { shipmentFiles } from "../../db/schema/shipment-files.js";
import { consolidations } from "../../db/schema/consolidations.js";
import { scmLogicalShipments } from "../../db/schema/scm_entities_sqlite.js";
import { isBookingLinkedToCompany } from "./linked-bookings.js";
import {
  getCurrentTenant,
  resolveTenantFromRequest,
  TenantAccessDeniedError,
  type TenantContext,
} from "./tenancy-context.js";

// ============================================================================
// 1. TENANT-OWNED RESOURCE REGISTRY
// ============================================================================

/** Tenant-owned resource kinds the guard knows how to resolve. */
export type TenantResourceKind =
  | "shipment"
  | "booking"
  | "quote"
  | "invoice"
  | "document"
  | "claim"
  | "file"
  | "consolidation";

/**
 * Owner lookup result: `undefined` when the record does not exist (the route
 * answers 404 itself), `null` when it exists without an owner (refused for
 * tenant-bound callers), otherwise the owning company id.
 */
type OwnerLookup = (id: string) => Promise<string | null | undefined>;

async function ownerOfShipment(id: string) {
  const rows = await db
    .select({ owner: shipments.companyId })
    .from(shipments)
    .where(eq(shipments.id, id))
    .limit(1);
  if (rows[0]) return rows[0].owner;
  // Some routes (document generation, SCM views) also accept SCM logical
  // shipment ids and may materialize a legacy row for them, so an id that is
  // only in the SCM store must not count as unknown.
  const logical = await db
    .select({ owner: scmLogicalShipments.owningOrganizationId })
    .from(scmLogicalShipments)
    .where(eq(scmLogicalShipments.shipmentId, id))
    .limit(1);
  return logical[0] ? logical[0].owner : undefined;
}

/** Owner of a child row whose tenancy is inherited from its parent shipment. */
async function ownerViaShipment(shipmentId: string | null | undefined) {
  if (!shipmentId) return null;
  const owner = await ownerOfShipment(shipmentId);
  return owner ?? null;
}

/** Owner company of the document stored at `url`, if any row records it. */
export async function ownerOfDocumentUrl(
  url: string,
): Promise<string | null | undefined> {
  const rows = await db
    .select({ shipmentId: documents.shipmentId })
    .from(documents)
    .where(eq(documents.url, url))
    .limit(1);
  return rows[0] ? ownerViaShipment(rows[0].shipmentId) : undefined;
}

export const TENANT_RESOURCE_OWNERS: Record<TenantResourceKind, OwnerLookup> = {
  shipment: ownerOfShipment,
  booking: async (id) => {
    const rows = await db
      .select({ owner: bookings.customerId })
      .from(bookings)
      .where(eq(bookings.id, id))
      .limit(1);
    return rows[0] ? rows[0].owner : undefined;
  },
  quote: async (id) => {
    const rows = await db
      .select({ owner: quotes.customerId })
      .from(quotes)
      .where(eq(quotes.id, id))
      .limit(1);
    return rows[0] ? rows[0].owner : undefined;
  },
  invoice: async (id) => {
    const rows = await db
      .select({ owner: invoices.companyId })
      .from(invoices)
      .where(eq(invoices.id, id))
      .limit(1);
    return rows[0] ? rows[0].owner : undefined;
  },
  document: async (id) => {
    const rows = await db
      .select({ shipmentId: documents.shipmentId })
      .from(documents)
      .where(eq(documents.id, id))
      .limit(1);
    return rows[0] ? ownerViaShipment(rows[0].shipmentId) : undefined;
  },
  claim: async (id) => {
    const rows = await db
      .select({ shipmentId: cargoClaims.shipmentId })
      .from(cargoClaims)
      .where(eq(cargoClaims.id, id))
      .limit(1);
    return rows[0] ? ownerViaShipment(rows[0].shipmentId) : undefined;
  },
  file: async (id) => {
    const rows = await db
      .select({ owner: shipmentFiles.companyId })
      .from(shipmentFiles)
      .where(eq(shipmentFiles.id, id))
      .limit(1);
    return rows[0] ? rows[0].owner : undefined;
  },
  consolidation: async (id) => {
    const rows = await db
      .select({ owner: consolidations.companyId })
      .from(consolidations)
      .where(eq(consolidations.id, id))
      .limit(1);
    return rows[0] ? rows[0].owner : undefined;
  },
};

/**
 * Request fields (params, querystring or top-level body) that always name a
 * tenant-owned entity, whatever route carries them.
 */
export const TENANT_REFERENCE_FIELDS: Readonly<
  Record<string, TenantResourceKind>
> = {
  shipmentId: "shipment",
  shipment_id: "shipment",
  bookingId: "booking",
  booking_id: "booking",
  quoteId: "quote",
  quote_id: "quote",
  invoiceId: "invoice",
  invoice_id: "invoice",
  documentId: "document",
  document_id: "document",
  claimId: "claim",
  claim_id: "claim",
  fileId: "file",
  file_id: "file",
  consolidationId: "consolidation",
  consolidation_id: "consolidation",
};

/**
 * Route patterns whose generic `:id` parameter names a tenant-owned entity.
 * Matched against the registered route pattern, never the raw URL, so
 * `/api/quotes/rates/:id` does not match `/api/quotes/:id`.
 */
export const TENANT_ID_ROUTE_PREFIXES: ReadonlyArray<
  readonly [string, TenantResourceKind]
> = [
  ["/api/shipments/:id", "shipment"],
  ["/api/bookings/:id", "booking"],
  ["/api/operations/bookings/:id", "booking"],
  ["/api/quotes/:id", "quote"],
  // quotesRoutes is also mounted under /api/rates (legacy alias).
  ["/api/rates/:id", "quote"],
  ["/api/invoices/:id", "invoice"],
  ["/api/documents/:id", "document"],
  ["/api/claims/:id", "claim"],
  ["/api/files/:id", "file"],
  ["/api/consolidations/:id", "consolidation"],
];

// ============================================================================
// 2. REFERENCE EXTRACTION
// ============================================================================

export interface TenantReference {
  kind: TenantResourceKind;
  id: string;
  source: "params" | "query" | "body";
  field: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function routeMatchesPrefix(routeUrl: string, prefix: string): boolean {
  return routeUrl === prefix || routeUrl.startsWith(`${prefix}/`);
}

/**
 * Lists every tenant-owned entity a request names. Exported for tests and for
 * routes that want to reuse the same extraction rules.
 */
export function collectTenantReferences(input: {
  routeUrl?: string;
  params?: unknown;
  query?: unknown;
  body?: unknown;
}): TenantReference[] {
  const refs: TenantReference[] = [];
  const seen = new Set<string>();
  const push = (ref: TenantReference) => {
    const key = `${ref.kind}:${ref.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    refs.push(ref);
  };

  const sources: Array<[TenantReference["source"], unknown]> = [
    ["params", input.params],
    ["query", input.query],
    ["body", input.body],
  ];
  for (const [source, container] of sources) {
    if (!isRecord(container)) continue;
    for (const [field, kind] of Object.entries(TENANT_REFERENCE_FIELDS)) {
      const value = container[field];
      if (typeof value === "string" && value.trim() !== "") {
        push({ kind, id: value, source, field });
      }
    }
  }

  const routeUrl = input.routeUrl ?? "";
  const params = isRecord(input.params) ? input.params : undefined;
  const genericId = params?.id;
  if (typeof genericId === "string" && genericId.trim() !== "") {
    for (const [prefix, kind] of TENANT_ID_ROUTE_PREFIXES) {
      if (routeMatchesPrefix(routeUrl, prefix)) {
        push({ kind, id: genericId, source: "params", field: "id" });
        break;
      }
    }
  }

  return refs;
}

// ============================================================================
// 3. GUARD EVALUATION & FASTIFY PLUGIN
// ============================================================================

function isTenantBound(context: TenantContext): boolean {
  return !context.isSuperAdmin;
}

/**
 * Throws TenantAccessDeniedError when any referenced entity belongs to a
 * company other than the caller's. Entities that do not exist are skipped so
 * the route keeps answering 404.
 */
export async function assertTenantReferences(
  refs: TenantReference[],
  context: TenantContext,
  options: { allowLinkedBookingReads?: boolean } = {},
): Promise<void> {
  if (!isTenantBound(context) || refs.length === 0) return;
  if (!context.organizationId || context.organizationId === "org_default") {
    throw new TenantAccessDeniedError(
      "Access denied: authenticated tenant organization context is missing",
    );
  }
  for (const ref of refs) {
    const owner = await TENANT_RESOURCE_OWNERS[ref.kind](ref.id);
    // Unknown ids fall through to the route's own 404.
    if (owner === undefined) continue;
    // A record without an owning company (e.g. a claim or document not
    // linked to a shipment) is never handed to a tenant-bound caller.
    if (owner === null) {
      throw new TenantAccessDeniedError(
        `Access denied: ${ref.kind} is not linked to your organization`,
      );
    }
    if (
      owner !== context.organizationId &&
      ref.kind === "booking" &&
      options.allowLinkedBookingReads &&
      (await isBookingLinkedToCompany(ref.id, context.organizationId))
    ) {
      // File parties may read a booking tied to one of their files (GET only).
      continue;
    }
    if (owner !== context.organizationId) {
      throw new TenantAccessDeniedError(
        `Cross-tenant access violation: ${ref.kind} belongs to a different organization`,
      );
    }
  }
}

function hasAuthenticatedUser(request: FastifyRequest): boolean {
  const user = (request as unknown as { user?: unknown }).user;
  return isRecord(user);
}

/** preHandler body; exported so tests can drive it without a full app. */
export async function tenantGuardPreHandler(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<FastifyReply | void> {
  // Unauthenticated requests are either refused by the auth hook or are
  // public routes (health, signed webhooks) that carry no tenant identity.
  if (!hasAuthenticatedUser(request)) return;

  const context = resolveTenantFromRequest(request);
  const refs = collectTenantReferences({
    routeUrl: request.routeOptions?.url,
    params: request.params,
    query: request.query,
    body: request.body,
  });

  try {
    await assertTenantReferences(refs, context, {
      allowLinkedBookingReads: request.method === "GET",
    });
  } catch (error) {
    if (error instanceof TenantAccessDeniedError) {
      request.log.warn(
        {
          route: request.routeOptions?.url,
          userId: context.userId,
          references: refs.map((r) => `${r.source}.${r.field}`),
        },
        "Cross-tenant request refused",
      );
      return reply.code(403).send({
        error: "Forbidden",
        code: error.code,
        message: error.message,
      });
    }
    throw error;
  }
}

/**
 * Registers the guard as a root-level preHandler. Register it after
 * `tenancyPlugin` and before the application routes.
 */
export const tenantGuardPluginAsync: FastifyPluginAsync = async (fastify) => {
  fastify.addHook("preHandler", tenantGuardPreHandler);
};

(tenantGuardPluginAsync as unknown as Record<symbol, boolean>)[
  Symbol.for("skip-override")
] = true;

export const tenantGuardPlugin = tenantGuardPluginAsync;

// ============================================================================
// 4. QUERY SCOPING HELPERS
// ============================================================================

/**
 * Scopes a table that references `shipments.id` to the shipments of the
 * caller's company, e.g. `where(scopeToTenantShipments(cargoClaims.shipmentId))`.
 * SCM logical shipments the company owns count too, matching the owner lookup
 * the guard applies to single records.
 * Returns `undefined` outside a request or for super admins (no filter), and a
 * condition that matches nothing when a tenant-bound caller has no company.
 */
export function scopeToTenantShipments(
  shipmentIdColumn: Column,
  context: TenantContext | null = getCurrentTenant(),
): SQL | undefined {
  if (!context || context.isSuperAdmin) return undefined;
  const orgId = context.organizationId;
  if (!orgId || orgId === "org_default") {
    return eq(shipmentIdColumn, "__UNBOUNDED_TENANT_DENIED__");
  }
  return or(
    inArray(
      shipmentIdColumn,
      db
        .select({ id: shipments.id })
        .from(shipments)
        .where(eq(shipments.companyId, orgId)),
    ),
    inArray(
      shipmentIdColumn,
      db
        .select({ id: scmLogicalShipments.shipmentId })
        .from(scmLogicalShipments)
        .where(eq(scmLogicalShipments.owningOrganizationId, orgId)),
    ),
  );
}
