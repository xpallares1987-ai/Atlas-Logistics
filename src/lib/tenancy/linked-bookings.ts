/**
 * @file linked-bookings.ts
 * @description Read visibility of bookings for file parties. A booking owned by
 * another company is visible to a caller when a live `file_links` row ties that
 * booking to a shipment file where the caller's company is a party. Writes stay
 * owner-only; this module only answers read questions.
 * @module @atlas/api/lib/tenancy/linked-bookings
 * @see {@link docs/reference/seller-sites-review-2026-12-30.md}
 */

import { and, eq, inArray, isNotNull, or, type SQL } from "drizzle-orm";
import { db } from "../../db/index.js";
import { bookings } from "../../db/schema/operations.js";
import { fileLinks } from "../../db/schema/shipment-files.js";
import {
  assertTenantAccess,
  getCurrentTenant,
  TenantAccessDeniedError,
  type TenantContext,
} from "./tenancy-context.js";

// ==== 1. VISIBILITY QUERIES ====

/** Sub-select of booking ids linked to a file where `companyId` is a party. */
function linkedBookingIds(companyId: string) {
  return db
    .select({ id: fileLinks.bookingId })
    .from(fileLinks)
    .where(
      and(
        eq(fileLinks.companyId, companyId),
        isNotNull(fileLinks.bookingId),
        eq(fileLinks.isDeleted, false),
      ),
    );
}

/**
 * SQL condition matching bookings the company owns or is a file party to.
 * Use it in `where()` of a bookings query for a tenant-bound caller.
 */
export function bookingVisibleToCompany(companyId: string): SQL | undefined {
  return or(
    eq(bookings.customerId, companyId),
    inArray(bookings.id, linkedBookingIds(companyId)),
  );
}

/** True when a live file link ties the booking to a file of `companyId`. */
export async function isBookingLinkedToCompany(
  bookingId: string,
  companyId: string,
): Promise<boolean> {
  const rows = await db
    .select({ id: fileLinks.id })
    .from(fileLinks)
    .where(
      and(
        eq(fileLinks.bookingId, bookingId),
        eq(fileLinks.companyId, companyId),
        eq(fileLinks.isDeleted, false),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

// ==== 2. READ GUARD ====

/**
 * Read-side tenant check for a single booking: the owner passes as before;
 * otherwise a file party passes when a live file link ties the booking to its
 * company. Throws TenantAccessDeniedError otherwise. Super admins and
 * untenanted calls pass, as in assertTenantAccess.
 */
export async function assertBookingReadAccess(
  booking: { id: string; customerId: string | null | undefined },
  context: TenantContext | null = getCurrentTenant(),
): Promise<void> {
  try {
    assertTenantAccess(booking.customerId, context);
    return;
  } catch (error) {
    if (!(error instanceof TenantAccessDeniedError) || !context) throw error;
    if (context.isSuperAdmin || !context.organizationId) throw error;
    if (context.organizationId === "org_default") throw error;
    if (await isBookingLinkedToCompany(booking.id, context.organizationId)) {
      return;
    }
    throw error;
  }
}
