/**
 * @file capacity.service.ts
 * @description Loading units of a consolidation (ADR 0092, delivery 5): a
 * container takes its limits from the ISO 6346 catalogue, a ULD or truck has
 * them typed in. Every write settles the consolidation, so an overload is
 * refused unless forced.
 * @module @atlas/modules/consolidations/capacity-service
 * @see docs/superpowers/specs/2026-12-21-shipment-file-legs-documents-consolidations-design.md
 */
import { randomUUID } from "node:crypto";
import { isValidIso6346 } from "@atlas/shared";
import { and, asc, count, eq, ne } from "drizzle-orm";
import { db } from "../../db/index.js";
import {
  consolidationCapacityUnits,
  type ConsolidationCapacityUnitRow,
} from "../../db/schema/consolidation-costing.js";
import { containerIsoTypes } from "../../db/schema/containers.js";
import type { CapacityUnitKind } from "../../scm/engines/shipment-file.vocabulary.js";
import { CONSOLIDATION_MAX_UNITS } from "../../scm/engines/consolidations.engine.js";
import type { DbTx } from "../shipment-files/file-backfill.service.js";
import {
  FileDomainError,
  type FileCaller,
} from "../shipment-files/shipment-files.schemas.js";
import {
  loadWritableConsolidation,
  publishConsolidationEvent,
} from "./consolidation-access.js";
import type {
  CreateCapacityUnitBody,
  PatchCapacityUnitBody,
  RemoveCapacityUnitBody,
} from "./consolidations.schemas.js";
import {
  loadStowageContainers,
  readConsolidationAggregate,
  type ConsolidationAggregate,
} from "./consolidations.service.js";
import { measure, settleConsolidation } from "./settlement.service.js";

// ==== 1. CATALOGUE ====

export interface ContainerTypeView {
  isoCode: string;
  industryCode: string;
  description: string;
  maxPayloadKg: number;
  volumeCbm: number;
}

/** The ISO 6346 container types a unit can be (shared, untenanted). */
export async function listContainerTypes(): Promise<ContainerTypeView[]> {
  return db
    .select({
      isoCode: containerIsoTypes.isoCode,
      industryCode: containerIsoTypes.industryCode,
      description: containerIsoTypes.description,
      maxPayloadKg: containerIsoTypes.maxPayloadKg,
      volumeCbm: containerIsoTypes.cubicCapacityCbm,
    })
    .from(containerIsoTypes)
    .orderBy(asc(containerIsoTypes.industryCode));
}

// ==== 2. UNIT RULES ====

type UnitValues = Pick<
  ConsolidationCapacityUnitRow,
  | "unitKind"
  | "containerIsoCode"
  | "unitRef"
  | "maxPayloadKg"
  | "maxVolumeCbm"
  | "shipmentContainerId"
>;

const invalid = (field: string) =>
  new FileDomainError("CAPACITY_UNIT_INVALID", 422, field);

/** The limits and catalogue code a unit of this kind ends up with. */
async function resolveLimits(
  tx: DbTx,
  kind: CapacityUnitKind,
  body: PatchCapacityUnitBody,
  current: UnitValues | null,
): Promise<
  Pick<UnitValues, "containerIsoCode" | "maxPayloadKg" | "maxVolumeCbm">
> {
  const isoCode =
    body.containerIsoCode !== undefined
      ? body.containerIsoCode
      : (current?.containerIsoCode ?? null);
  if (kind !== "CONTAINER") {
    if (body.containerIsoCode != null) throw invalid("containerIsoCode");
    const maxPayloadKg = body.maxPayloadKg ?? current?.maxPayloadKg;
    const maxVolumeCbm = body.maxVolumeCbm ?? current?.maxVolumeCbm;
    if (maxPayloadKg === undefined) throw invalid("maxPayloadKg");
    if (maxVolumeCbm === undefined) throw invalid("maxVolumeCbm");
    return { containerIsoCode: null, maxPayloadKg, maxVolumeCbm };
  }
  if (body.maxPayloadKg !== undefined) throw invalid("maxPayloadKg");
  if (body.maxVolumeCbm !== undefined) throw invalid("maxVolumeCbm");
  if (!isoCode) throw invalid("containerIsoCode");
  if (current && isoCode === current.containerIsoCode) {
    const { maxPayloadKg, maxVolumeCbm } = current;
    return { containerIsoCode: isoCode, maxPayloadKg, maxVolumeCbm };
  }
  const [type] = await tx
    .select()
    .from(containerIsoTypes)
    .where(eq(containerIsoTypes.isoCode, isoCode));
  if (!type) throw invalid("containerIsoCode");
  return {
    containerIsoCode: isoCode,
    maxPayloadKg: type.maxPayloadKg,
    maxVolumeCbm: type.cubicCapacityCbm,
  };
}

/**
 * The values a write would store. `unitRef` and `shipmentContainerId` are
 * checked when sent; a foreign container answers as an unknown one, and one
 * already linked to another unit is refused, or its limits would count twice.
 */
async function resolveUnit(
  tx: DbTx,
  consolidationId: string,
  kind: CapacityUnitKind,
  body: PatchCapacityUnitBody,
  current: ConsolidationCapacityUnitRow | null,
): Promise<UnitValues> {
  const limits = await resolveLimits(tx, kind, body, current);
  if (kind === "CONTAINER" && body.unitRef && !isValidIso6346(body.unitRef)) {
    throw invalid("unitRef");
  }
  if (body.shipmentContainerId) {
    const containers = await loadStowageContainers(tx, consolidationId);
    if (!containers.some((c) => c.id === body.shipmentContainerId)) {
      throw invalid("shipmentContainerId");
    }
    const [taken] = await tx
      .select({ id: consolidationCapacityUnits.id })
      .from(consolidationCapacityUnits)
      .where(
        and(
          eq(consolidationCapacityUnits.consolidationId, consolidationId),
          eq(
            consolidationCapacityUnits.shipmentContainerId,
            body.shipmentContainerId,
          ),
          current ? ne(consolidationCapacityUnits.id, current.id) : undefined,
        ),
      )
      .limit(1);
    if (taken) throw invalid("shipmentContainerId");
  }
  return {
    unitKind: kind,
    ...limits,
    unitRef:
      body.unitRef !== undefined ? body.unitRef : (current?.unitRef ?? null),
    shipmentContainerId:
      body.shipmentContainerId !== undefined
        ? body.shipmentContainerId
        : (current?.shipmentContainerId ?? null),
  };
}

// ==== 3. WRITES ====

async function loadUnit(
  tx: DbTx,
  consolidationId: string,
  unitId: string,
): Promise<ConsolidationCapacityUnitRow> {
  const [unit] = await tx
    .select()
    .from(consolidationCapacityUnits)
    .where(
      and(
        eq(consolidationCapacityUnits.id, unitId),
        eq(consolidationCapacityUnits.consolidationId, consolidationId),
      ),
    );
  if (!unit) throw new FileDomainError("NOT_FOUND", 404);
  return unit;
}

/** Adds a unit. Never blocked: more capacity cannot grow an overload (D3). */
export async function addCapacityUnit(
  caller: FileCaller,
  id: string,
  body: CreateCapacityUnitBody,
): Promise<ConsolidationAggregate> {
  return db.transaction(async (tx) => {
    const cons = await loadWritableConsolidation(tx, caller, id);
    const [{ n }] = await tx
      .select({ n: count() })
      .from(consolidationCapacityUnits)
      .where(eq(consolidationCapacityUnits.consolidationId, cons.id));
    if (n >= CONSOLIDATION_MAX_UNITS) {
      throw new FileDomainError("CONSOLIDATION_TOO_LARGE", 413);
    }
    const values = await resolveUnit(tx, cons.id, body.unitKind, body, null);
    const unitId = `ccap_${randomUUID()}`;
    await tx
      .insert(consolidationCapacityUnits)
      .values({ id: unitId, consolidationId: cons.id, ...values });
    await settleConsolidation(tx, caller, cons.id, {
      before: null,
      checkCapacity: false,
      reallocate: false,
    });
    await publishConsolidationEvent(
      tx,
      caller,
      "consolidation.capacity_changed",
      cons,
      { action: "added", unitId },
    );
    return readConsolidationAggregate(tx, caller, cons.id);
  });
}

export async function patchCapacityUnit(
  caller: FileCaller,
  id: string,
  unitId: string,
  body: PatchCapacityUnitBody,
): Promise<ConsolidationAggregate> {
  return db.transaction(async (tx) => {
    const cons = await loadWritableConsolidation(tx, caller, id);
    const unit = await loadUnit(tx, cons.id, unitId);
    const values = await resolveUnit(tx, cons.id, unit.unitKind, body, unit);
    const before = await measure(tx, cons.id);
    await tx
      .update(consolidationCapacityUnits)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(consolidationCapacityUnits.id, unit.id));
    await settleConsolidation(tx, caller, cons.id, {
      before,
      checkCapacity: true,
      reallocate: false,
      force: body,
    });
    await publishConsolidationEvent(
      tx,
      caller,
      "consolidation.capacity_changed",
      cons,
      { action: "changed", unitId },
    );
    return readConsolidationAggregate(tx, caller, cons.id);
  });
}

export async function removeCapacityUnit(
  caller: FileCaller,
  id: string,
  unitId: string,
  body: RemoveCapacityUnitBody,
): Promise<ConsolidationAggregate> {
  return db.transaction(async (tx) => {
    const cons = await loadWritableConsolidation(tx, caller, id);
    const unit = await loadUnit(tx, cons.id, unitId);
    const before = await measure(tx, cons.id);
    await tx
      .delete(consolidationCapacityUnits)
      .where(eq(consolidationCapacityUnits.id, unit.id));
    await settleConsolidation(tx, caller, cons.id, {
      before,
      checkCapacity: true,
      reallocate: false,
      force: body,
    });
    await publishConsolidationEvent(
      tx,
      caller,
      "consolidation.capacity_changed",
      cons,
      { action: "removed", unitId },
    );
    return readConsolidationAggregate(tx, caller, cons.id);
  });
}
