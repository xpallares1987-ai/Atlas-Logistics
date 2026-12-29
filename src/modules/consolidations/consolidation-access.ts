/**
 * @file consolidation-access.ts
 * @description Tenant-scoped loading of consolidations and their outbox
 * events. A consolidation of another company is NOT_FOUND to the service, as
 * a foreign file is; the central tenant guard answers 403 before that over
 * HTTP. COMPLETED and CANCELLED consolidations are read-only.
 * @module @atlas/modules/consolidations/access
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import { eq } from "drizzle-orm";
import {
  consolidations,
  type ConsolidationRow,
} from "../../db/schema/consolidations.js";
import {
  assertTenantAccess,
  TenantAccessDeniedError,
} from "../../lib/tenancy/tenancy-context.js";
import { outboxBus } from "../../scm/kernel/outbox-bus.js";
import type { DbTx } from "../shipment-files/file-backfill.service.js";
import { fileActor } from "../shipment-files/file-milestones.service.js";
import {
  FileDomainError,
  type FileCaller,
} from "../shipment-files/shipment-files.schemas.js";

// ==== 1. EVENTS ====

/** Outbox events of a consolidation aggregate. */
export type ConsolidationEventType =
  | "consolidation.created"
  | "consolidation.changed"
  | "consolidation.member_joined"
  | "consolidation.member_left"
  | "consolidation.capacity_changed"
  | "consolidation.capacity_forced"
  | "consolidation.costs_allocated"
  | "consolidation.milestone_recorded"
  | "consolidation.document_registered";

/** Publishes a consolidation outbox event inside the caller's transaction. */
export async function publishConsolidationEvent(
  tx: DbTx,
  caller: FileCaller,
  eventType: ConsolidationEventType,
  cons: Pick<ConsolidationRow, "id" | "companyId">,
  payload: Record<string, unknown>,
): Promise<void> {
  await outboxBus.publish(
    {
      eventType,
      producerContext: "consolidations",
      aggregateType: "consolidation",
      aggregateId: cons.id,
      actor: fileActor(caller),
      payload: {
        ...payload,
        companyId: cons.companyId,
        consolidationId: cons.id,
      },
    },
    tx,
  );
}

// ==== 2. LOADING ====

/** Throws NOT_FOUND (404) when the caller may not see this company's data. */
export function assertConsolidationAccess(
  companyId: string,
  caller: FileCaller,
): void {
  try {
    assertTenantAccess(companyId, {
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

/** Loads a consolidation; a foreign or missing one is NOT_FOUND. */
export async function loadConsolidationForCaller(
  tx: DbTx,
  caller: FileCaller,
  id: string,
): Promise<ConsolidationRow> {
  const [cons] = await tx
    .select()
    .from(consolidations)
    .where(eq(consolidations.id, id));
  if (!cons) throw new FileDomainError("NOT_FOUND", 404);
  assertConsolidationAccess(cons.companyId, caller);
  return cons;
}

/** True while the consolidation still accepts writes. */
export function isConsolidationWritable(cons: ConsolidationRow): boolean {
  return cons.status === "OPEN" || cons.status === "CLOSED";
}

/** Loads a consolidation for a write: COMPLETED or CANCELLED is read-only. */
export async function loadWritableConsolidation(
  tx: DbTx,
  caller: FileCaller,
  id: string,
): Promise<ConsolidationRow> {
  const cons = await loadConsolidationForCaller(tx, caller, id);
  if (!isConsolidationWritable(cons)) {
    throw new FileDomainError("CONSOLIDATION_READ_ONLY", 409);
  }
  return cons;
}
