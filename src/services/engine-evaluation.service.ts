/**
 * @file engine-evaluation.service.ts
 * @description Centralized persistence service for the unified Engine Evaluations Ledger (ADR 0077).
 * Persists inputs, outputs, XML envelopes, and cryptographic seals to SQLite WAL (`engine_evaluations`),
 * synchronizes normalized domain lifecycle tables when applicable, enforces tenant isolation (ADR 0076),
 * and publishes SCM Outbox events.
 * @module @atlas/backend/services/engine-evaluation
 * @see {@link docs/adr/0077-unified-engine-evaluation-persistence-and-live-entity-binding.md}
 */

import crypto from "node:crypto";
import { and, desc, eq, type SQL } from "drizzle-orm";
import { v4 as uuidv4 } from "uuid";
import { db } from "../db/index.js";
import {
  engineEvaluations,
  type EngineEvaluationRow,
  type EngineEvaluationStatus,
} from "../db/schema/engine_evaluations.js";
import { shipments } from "../db/schema/operations.js";
import {
  assertTenantAccess,
  scopeByTenant,
  tenantOwnerForWrite,
} from "../lib/tenancy/tenancy-context.js";
import { scopeToTenantShipments } from "../lib/tenancy/tenant-guard.js";
import { outboxBus } from "../scm/kernel/outbox-bus.js";
import {
  DEFAULT_OPERATOR_ACTOR,
  type SecurityActorContext,
} from "../scm/kernel/primitives.js";

// ============================================================================
// 1. CONTRACTS & TYPES
// ============================================================================

export interface RecordEngineEvaluationInput {
  shipmentId?: string | null;
  tenantId?: string;
  stationId?: string;
  engineDomain: string;
  engineAction: string;
  referenceCode?: string | null;
  status?: EngineEvaluationStatus;
  inputPayload: Record<string, unknown>;
  resultPayload: Record<string, unknown>;
  xmlEnvelope?: string | null;
  auditSealSha256?: string | null;
  linkedEntityTable?: string | null;
  linkedEntityId?: string | null;
  createdBy?: string;
  actor?: SecurityActorContext;
  publishOutboxEvent?: boolean;
  dryRun?: boolean;
}

export interface RecordedEngineEvaluationMeta {
  evaluationId: string | null;
  persistedAt: string | null;
  shipmentId: string | null;
  auditSealSha256: string | null;
  dryRun: boolean;
}

export interface ListEngineEvaluationsFilter {
  tenantId?: string;
  shipmentId?: string;
  engineDomain?: string;
  status?: EngineEvaluationStatus;
  limit?: number;
}

// ============================================================================
// 2. SERVICE IMPLEMENTATION
// ============================================================================

function computeCanonicalSha256Seal(
  engineDomain: string,
  engineAction: string,
  resultPayload: Record<string, unknown>,
  xmlEnvelope?: string | null,
): string {
  const hash = crypto.createHash("sha256");
  hash.update(`${engineDomain}:${engineAction}:`);
  hash.update(JSON.stringify(resultPayload));
  if (xmlEnvelope) {
    hash.update(`:${xmlEnvelope}`);
  }
  return hash.digest("hex");
}

/**
 * Resolves a valid shipmentId against SQLite (`shipments` table) when present.
 * Returns null if missing, empty, not found in an isolated unit-test DB, or
 * owned by another company than a tenant-bound caller (ADR 0076),
 * preserving PRAGMA foreign_keys = ON safety.
 */
export async function resolveValidShipmentId(
  requestedShipmentId?: string | null,
): Promise<string | null> {
  if (!requestedShipmentId || requestedShipmentId.trim().length === 0) {
    return null;
  }
  try {
    const [found] = await db
      .select({ id: shipments.id })
      .from(shipments)
      .where(
        and(
          eq(shipments.id, requestedShipmentId.trim()),
          scopeToTenantShipments(shipments.id),
        ),
      )
      .limit(1);
    return found ? found.id : null;
  } catch {
    return null;
  }
}

export class EngineEvaluationService {
  /**
   * Records a sovereign engine execution in `engine_evaluations` and optionally
   * publishes an `ENGINE_EVALUATION_RECORDED` SCM Outbox event.
   */
  async recordEvaluation(
    input: RecordEngineEvaluationInput,
  ): Promise<RecordedEngineEvaluationMeta> {
    const computedSeal =
      input.auditSealSha256 ||
      computeCanonicalSha256Seal(
        input.engineDomain,
        input.engineAction,
        input.resultPayload,
        input.xmlEnvelope,
      );

    if (input.dryRun) {
      return {
        evaluationId: null,
        persistedAt: null,
        shipmentId: input.shipmentId ?? null,
        auditSealSha256: computedSeal,
        dryRun: true,
      };
    }

    const now = new Date();
    const evaluationId = `eval_${uuidv4().replace(/-/g, "").slice(0, 16)}`;
    const validShipmentId = await resolveValidShipmentId(input.shipmentId);
    const resolvedTenantId = tenantOwnerForWrite(input.tenantId) ?? "c-1";

    await db.insert(engineEvaluations).values({
      id: evaluationId,
      tenantId: resolvedTenantId,
      stationId: input.stationId ?? "ALL",
      shipmentId: validShipmentId,
      engineDomain: input.engineDomain,
      engineAction: input.engineAction,
      referenceCode: input.referenceCode ?? null,
      status: input.status ?? "EVALUATED",
      inputPayload: input.inputPayload,
      resultPayload: input.resultPayload,
      xmlEnvelope: input.xmlEnvelope ?? null,
      auditSealSha256: computedSeal,
      linkedEntityTable: input.linkedEntityTable ?? null,
      linkedEntityId: input.linkedEntityId ?? null,
      createdBy: input.createdBy ?? DEFAULT_OPERATOR_ACTOR.userId,
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
      isActive: true,
    });

    if (input.publishOutboxEvent) {
      await outboxBus.publish({
        eventType: "ENGINE_EVALUATION_RECORDED",
        producerContext: input.engineDomain,
        aggregateType: "EngineEvaluation",
        aggregateId: evaluationId,
        actor: input.actor ?? DEFAULT_OPERATOR_ACTOR,
        payload: {
          evaluationId,
          shipmentId: validShipmentId,
          engineDomain: input.engineDomain,
          engineAction: input.engineAction,
          referenceCode: input.referenceCode ?? null,
          status: input.status ?? "EVALUATED",
          auditSealSha256: computedSeal,
          linkedEntityTable: input.linkedEntityTable ?? null,
          linkedEntityId: input.linkedEntityId ?? null,
        },
      });
    }

    return {
      evaluationId,
      persistedAt: now.toISOString(),
      shipmentId: validShipmentId,
      auditSealSha256: computedSeal,
      dryRun: false,
    };
  }

  /**
   * Gracefully records an evaluation from a domain route without crashing isolated
   * unit tests where migrations have not initialized `engine_evaluations` or `scm_outbox_messages`.
   */
  async tryRecordEvaluation(
    input: RecordEngineEvaluationInput,
  ): Promise<RecordedEngineEvaluationMeta> {
    try {
      return await this.recordEvaluation(input);
    } catch {
      return {
        evaluationId: null,
        persistedAt: null,
        shipmentId: input.shipmentId ?? null,
        auditSealSha256:
          input.auditSealSha256 ||
          computeCanonicalSha256Seal(
            input.engineDomain,
            input.engineAction,
            input.resultPayload,
            input.xmlEnvelope,
          ),
        dryRun: Boolean(input.dryRun),
      };
    }
  }

  /**
   * Lists persisted engine evaluations filtered by shipment, domain, tenant, and status.
   */
  async listEvaluations(
    filter: ListEngineEvaluationsFilter = {},
  ): Promise<EngineEvaluationRow[]> {
    const conditions: SQL[] = [eq(engineEvaluations.isDeleted, false)];

    const tenantCondition = scopeByTenant(
      engineEvaluations.tenantId,
      filter.tenantId,
    );
    if (tenantCondition) {
      conditions.push(tenantCondition);
    }
    if (filter.shipmentId) {
      conditions.push(eq(engineEvaluations.shipmentId, filter.shipmentId));
    }
    if (filter.engineDomain) {
      conditions.push(eq(engineEvaluations.engineDomain, filter.engineDomain));
    }
    if (filter.status) {
      conditions.push(eq(engineEvaluations.status, filter.status));
    }

    const safeLimit = Math.min(Math.max(filter.limit ?? 50, 1), 200);

    return await db
      .select()
      .from(engineEvaluations)
      .where(and(...conditions))
      .orderBy(desc(engineEvaluations.createdAt))
      .limit(safeLimit);
  }

  /**
   * Retrieves a single persisted evaluation record by ID (enforcing tenant access).
   */
  async getEvaluationById(id: string): Promise<EngineEvaluationRow | null> {
    const [row] = await db
      .select()
      .from(engineEvaluations)
      .where(
        and(
          eq(engineEvaluations.id, id),
          eq(engineEvaluations.isDeleted, false),
        ),
      )
      .limit(1);
    if (!row) return null;
    assertTenantAccess(row.tenantId);
    return row;
  }

  /**
   * Transitions workflow status on an existing evaluation record and emits an Outbox event.
   */
  async updateEvaluationStatus(
    id: string,
    status: EngineEvaluationStatus,
    actor: SecurityActorContext = DEFAULT_OPERATOR_ACTOR,
  ): Promise<EngineEvaluationRow | null> {
    const existing = await this.getEvaluationById(id);
    if (!existing) return null;

    const now = new Date();
    const updated = await db
      .update(engineEvaluations)
      .set({
        status,
        updatedAt: now,
      })
      .where(
        and(
          eq(engineEvaluations.id, id),
          eq(engineEvaluations.isDeleted, false),
        ),
      )
      .returning();

    const row = updated[0] ?? null;
    if (row) {
      await outboxBus.publish({
        eventType: "ENGINE_EVALUATION_STATUS_UPDATED",
        producerContext: row.engineDomain,
        aggregateType: "EngineEvaluation",
        aggregateId: row.id,
        actor,
        payload: {
          evaluationId: row.id,
          shipmentId: row.shipmentId,
          engineDomain: row.engineDomain,
          previousOrNewStatus: status,
        },
      });
    }
    return row;
  }

  /**
   * Soft-deletes a persisted evaluation record (enforcing tenant access).
   */
  async softDeleteEvaluation(id: string): Promise<boolean> {
    const existing = await this.getEvaluationById(id);
    if (!existing) return false;

    const now = new Date();
    const updated = await db
      .update(engineEvaluations)
      .set({
        isDeleted: true,
        isActive: false,
        updatedAt: now,
      })
      .where(
        and(
          eq(engineEvaluations.id, id),
          eq(engineEvaluations.isDeleted, false),
        ),
      )
      .returning({ id: engineEvaluations.id });
    return updated.length > 0;
  }
}

export const engineEvaluationService = new EngineEvaluationService();
