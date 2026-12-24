/**
 * @file shipment-file-legs-service.test.ts
 * @description Service-level tests for the transport legs of a shipment file
 * (delivery 1): add/patch/delete/reorder with server-assigned sequences,
 * segment-ownership and carrier-type checks, vessel fields per mode, and the
 * primary mode derived from the legs (with the `patchFile` refusal). Uses
 * `test_sfl_*` fixtures and deletes only its own rows.
 * @module @atlas/tests/shipment-file-legs-service
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 * @see docs/superpowers/plans/2026-12-21-shipment-file-legs-delivery-1.md Task 4
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "../src/db/index.js";
import {
  addresses,
  companies,
  fileLegs,
  fileMilestones,
  shipmentFiles,
} from "../src/db/schema/index.js";
import { scmOutboxMessages } from "../src/db/schema/scm_foundation.js";
import { deleteTestShipmentFiles } from "./helpers/shipment-file-cleanup.js";
import {
  createFile,
  getFile,
  patchFile,
} from "../src/modules/shipment-files/shipment-files.service.js";
import { loadWritableFile } from "../src/modules/shipment-files/file-milestones.service.js";
import {
  addLeg,
  deleteLeg,
  insertLegInTx,
  patchLeg,
  reorderLegs,
} from "../src/modules/shipment-files/file-legs.service.js";
import {
  FileDomainError,
  type CreateFileBody,
  type FileCaller,
  type LegBody,
} from "../src/modules/shipment-files/shipment-files.schemas.js";

// ==== 1. FIXTURES ====

const suffix = randomUUID().slice(0, 8);
const coA = `test_sfl_co_${suffix}`;
const caller: FileCaller = {
  userId: `test_sfl_user_${suffix}`,
  companyId: coA,
  role: "OPERATOR",
  isSuperAdmin: false,
};
const createdFileIds: string[] = [];

const addr = {
  oca: `test_sfl_oca_${suffix}`,
  aca: `test_sfl_aca_${suffix}`,
  rca: `test_sfl_rca_${suffix}`,
  pol: `test_sfl_pol_${suffix}`,
  pod: `test_sfl_pod_${suffix}`,
};

/** Buyer's forwarder on EXW: every transport segment is PROVIDER_SCOPE. */
const exwForwarder: CreateFileBody = {
  role: "FORWARDER",
  actingFor: "BUYER",
  incotermRule: "EXW",
  incotermNamedPlace: "Valencia",
  primaryMode: "MULTIMODAL",
};

async function make(body: CreateFileBody = exwForwarder) {
  const agg = await createFile(caller, body);
  createdFileIds.push(agg.file.id);
  return agg;
}

async function expectDomainError(
  p: Promise<unknown>,
  code: string,
  status: number,
) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(FileDomainError);
  expect((err as FileDomainError).code).toBe(code);
  expect((err as FileDomainError).status).toBe(status);
}

const mainSea = (extra: Partial<LegBody> = {}): LegBody => ({
  segmentCode: "MAIN_CARRIAGE",
  mode: "SEA",
  contractingCarrierAddressId: addr.oca,
  ...extra,
});

const road = (
  segmentCode: LegBody["segmentCode"],
  extra: Partial<LegBody> = {},
): LegBody => ({
  segmentCode,
  mode: "ROAD",
  contractingCarrierAddressId: addr.rca,
  ...extra,
});

async function legRows(fileId: string) {
  return db
    .select()
    .from(fileLegs)
    .where(eq(fileLegs.fileId, fileId))
    .orderBy(asc(fileLegs.sequence));
}

async function legMilestones(legId: string) {
  return db
    .select()
    .from(fileMilestones)
    .where(
      and(
        eq(fileMilestones.scopeType, "LEG"),
        eq(fileMilestones.scopeRefId, legId),
      ),
    );
}

async function outbox(fileId: string, eventType: string) {
  return db
    .select()
    .from(scmOutboxMessages)
    .where(
      and(
        eq(scmOutboxMessages.aggregateId, fileId),
        eq(scmOutboxMessages.eventType, eventType),
      ),
    );
}

async function primaryModeOf(fileId: string) {
  const [f] = await db
    .select({ primaryMode: shipmentFiles.primaryMode })
    .from(shipmentFiles)
    .where(eq(shipmentFiles.id, fileId));
  return f.primaryMode;
}

// ==== 2. TESTS ====

describe("file legs service", () => {
  beforeAll(async () => {
    await db
      .insert(companies)
      .values({ id: coA, name: `Test SFL Co ${suffix}` });
    const base = {
      companyId: coA,
      street1: "Test Street 1",
      zipCode: "00000",
      city: "Test City",
      country: "ES",
    };
    await db.insert(addresses).values([
      {
        ...base,
        id: addr.oca,
        addressType: "OCA",
        companyName: "Test Ocean Carrier",
      },
      {
        ...base,
        id: addr.aca,
        addressType: "ACA",
        companyName: "Test Air Carrier",
      },
      {
        ...base,
        id: addr.rca,
        addressType: "RCA",
        companyName: "Test Road Carrier",
      },
      {
        ...base,
        id: addr.pol,
        addressType: "POL",
        companyName: "Test Port Of Loading",
      },
      {
        ...base,
        id: addr.pod,
        addressType: "POD",
        companyName: "Test Port Of Discharge",
      },
    ]);
  });

  afterAll(async () => {
    await deleteTestShipmentFiles(createdFileIds);
    await db
      .delete(addresses)
      .where(inArray(addresses.id, Object.values(addr)));
    await db.delete(companies).where(eq(companies.id, coA));
  });

  it("addLeg adds a MAIN SEA leg with its LEG milestones", async () => {
    const agg = await make();
    const leg = await addLeg(
      caller,
      agg.file.id,
      mainSea({ fromAddressId: addr.pol, toAddressId: addr.pod }),
    );
    expect(leg.sequence).toBe(1);
    expect(leg.canEdit).toBe(true);
    expect(leg.segmentCode).toBe("MAIN_CARRIAGE");
    expect(leg.id.startsWith("fleg_")).toBe(true);
    const codes = leg.milestones.map((m) => m.code).sort();
    expect(codes).toEqual(["ARRIVED", "DEPARTED"]);
    for (const m of leg.milestones) {
      expect(m.scopeType).toBe("LEG");
      expect(m.ownerSide).toBe("CARRIER");
      expect(m.plannedAt).toBeNull();
      expect(m.actualAt).toBeNull();
    }
    expect(await outbox(agg.file.id, "file.leg_added")).toHaveLength(1);
    expect(await primaryModeOf(agg.file.id)).toBe("SEA_FCL");
  });

  it("labels the leg's places and carriers for display", async () => {
    const agg = await make();
    const leg = await addLeg(
      caller,
      agg.file.id,
      mainSea({ fromAddressId: addr.pol, toAddressId: addr.pod }),
    );
    expect(leg.fromLabel).toBe("Test Port Of Loading, Test City");
    expect(leg.toLabel).toBe("Test Port Of Discharge, Test City");
    expect(leg.contractingCarrierLabel).toBe("Test Ocean Carrier");
    expect(leg.performingCarrierLabel).toBeNull();
  });

  it("the aggregate names the transport segments the caller may add legs to", async () => {
    const agg = await make();
    expect(agg.editableLegSegments).toEqual([
      "PRE_CARRIAGE",
      "MAIN_CARRIAGE",
      "ON_CARRIAGE",
    ]);
    const seller = await make({
      role: "SELLER",
      incotermRule: "FOB",
      incotermNamedPlace: "Valencia",
    });
    expect(seller.editableLegSegments).not.toContain("MAIN_CARRIAGE");
  });

  it("assigns sequences in segment order", async () => {
    const agg = await make();
    const on = await addLeg(caller, agg.file.id, road("ON_CARRIAGE"));
    const pre = await addLeg(caller, agg.file.id, road("PRE_CARRIAGE"));
    const main = await addLeg(caller, agg.file.id, mainSea());
    const rows = await legRows(agg.file.id);
    expect(rows.map((r) => r.id)).toEqual([pre.id, main.id, on.id]);
    expect(rows.map((r) => r.sequence)).toEqual([1, 2, 3]);
  });

  it("refuses a carrier of the wrong type", async () => {
    const agg = await make();
    await expectDomainError(
      addLeg(caller, agg.file.id, {
        segmentCode: "MAIN_CARRIAGE",
        mode: "AIR",
        contractingCarrierAddressId: addr.oca,
      }),
      "LEG_CARRIER_TYPE_MISMATCH",
      422,
    );
    await expectDomainError(
      addLeg(
        caller,
        agg.file.id,
        mainSea({ performingCarrierAddressId: addr.rca }),
      ),
      "LEG_CARRIER_TYPE_MISMATCH",
      422,
    );
    expect(await legRows(agg.file.id)).toHaveLength(0);
  });

  it("refuses an unknown address", async () => {
    const agg = await make();
    await expectDomainError(
      addLeg(
        caller,
        agg.file.id,
        mainSea({ toAddressId: `test_sfl_missing_${suffix}` }),
      ),
      "ADDRESS_NOT_FOUND",
      422,
    );
  });

  it("refuses a non-transport segment at the service guard", async () => {
    const agg = await make();
    const body = {
      ...mainSea(),
      segmentCode: "EXPORT_CLEARANCE",
    } as unknown as LegBody;
    const err = await db
      .transaction(async (tx) => {
        const file = await loadWritableFile(tx, caller, agg.file.id);
        return insertLegInTx(tx, caller, file, body, {});
      })
      .then(
        () => null,
        (e: unknown) => e,
      );
    expect(err).toBeInstanceOf(FileDomainError);
    expect((err as FileDomainError).code).toBe("LEG_SEGMENT_INVALID");
  });

  it("refuses a counterparty segment and allows a provider in scope", async () => {
    const seller = await make({
      role: "SELLER",
      incotermRule: "FOB",
      incotermNamedPlace: "Valencia",
    });
    await expectDomainError(
      addLeg(caller, seller.file.id, mainSea()),
      "FILE_SEGMENT_NOT_OWNED",
      403,
    );
    const carrier = await make({
      role: "CARRIER",
      actingFor: "BUYER",
      incotermRule: "FOB",
      incotermNamedPlace: "Valencia",
    });
    const leg = await addLeg(caller, carrier.file.id, mainSea());
    expect(leg.canEdit).toBe(true);
  });

  it("mode switch checks carriers and clears vessel fields", async () => {
    const agg = await make();
    const leg = await addLeg(
      caller,
      agg.file.id,
      mainSea({ imoNumber: "9321483", loadType: "FCL" }),
    );
    expect(leg.imoNumber).toBe("9321483");

    await expectDomainError(
      patchLeg(caller, agg.file.id, leg.id, { mode: "AIR" }),
      "LEG_CARRIER_TYPE_MISMATCH",
      422,
    );
    const [unchanged] = await db
      .select()
      .from(fileLegs)
      .where(eq(fileLegs.id, leg.id));
    expect(unchanged.mode).toBe("SEA");
    expect(unchanged.imoNumber).toBe("9321483");
    expect(unchanged.loadType).toBe("FCL");

    const air = await patchLeg(caller, agg.file.id, leg.id, {
      mode: "AIR",
      contractingCarrierAddressId: addr.aca,
    });
    expect(air.mode).toBe("AIR");
    expect(air.imoNumber).toBeNull();
    expect(air.loadType).toBeNull();
    expect(await primaryModeOf(agg.file.id)).toBe("AIR");

    await expectDomainError(
      patchLeg(caller, agg.file.id, leg.id, { loadType: "LCL" }),
      "LEG_FIELD_NOT_FOR_MODE",
      422,
    );
    await expectDomainError(
      addLeg(
        caller,
        agg.file.id,
        road("ON_CARRIAGE", { imoNumber: "9321483" }),
      ),
      "LEG_FIELD_NOT_FOR_MODE",
      422,
    );
    expect(await outbox(agg.file.id, "file.leg_changed")).toHaveLength(1);
  });

  it("a segment change moves the leg to the end and moves its milestones", async () => {
    const agg = await make();
    const pre = await addLeg(caller, agg.file.id, road("PRE_CARRIAGE"));
    const main1 = await addLeg(caller, agg.file.id, mainSea());
    const on = await addLeg(caller, agg.file.id, road("ON_CARRIAGE"));

    const moved = await patchLeg(caller, agg.file.id, pre.id, {
      segmentCode: "ON_CARRIAGE",
    });
    expect(moved.segmentCode).toBe("ON_CARRIAGE");
    const rows = await legRows(agg.file.id);
    expect(rows.map((r) => r.id)).toEqual([main1.id, on.id, pre.id]);
    expect(rows.map((r) => r.sequence)).toEqual([1, 2, 3]);

    const agg2 = await getFile(caller, agg.file.id);
    const onSegment = agg2.segments.find(
      (s) => s.segmentCode === "ON_CARRIAGE",
    );
    for (const m of await legMilestones(pre.id)) {
      expect(m.segmentId).toBe(onSegment?.id);
    }
  });

  it("reorders inside a segment and refuses invalid orders", async () => {
    const agg = await make();
    const pre = await addLeg(caller, agg.file.id, road("PRE_CARRIAGE"));
    const m1 = await addLeg(caller, agg.file.id, mainSea());
    const m2 = await addLeg(caller, agg.file.id, mainSea());
    const on = await addLeg(caller, agg.file.id, road("ON_CARRIAGE"));
    const other = await make();
    const foreign = await addLeg(caller, other.file.id, mainSea());

    const res = await reorderLegs(caller, agg.file.id, [
      pre.id,
      m2.id,
      m1.id,
      on.id,
    ]);
    expect(res.legs.map((l) => l.id)).toEqual([pre.id, m2.id, m1.id, on.id]);
    expect(res.legs.map((l) => l.sequence)).toEqual([1, 2, 3, 4]);
    const changed = await outbox(agg.file.id, "file.leg_changed");
    expect(changed).toHaveLength(1);

    const expected = [pre.id, m2.id, m1.id, on.id];
    const invalid: string[][] = [
      [pre.id, m2.id, m1.id],
      [pre.id, m2.id, m2.id, on.id],
      [pre.id, m2.id, foreign.id, on.id],
      [pre.id, on.id, m2.id, m1.id],
    ];
    for (const legIds of invalid) {
      await expectDomainError(
        reorderLegs(caller, agg.file.id, legIds),
        "LEG_ORDER_INVALID",
        422,
      );
      expect((await legRows(agg.file.id)).map((r) => r.id)).toEqual(expected);
    }
  });

  it("delete removes the leg and its milestones and compacts", async () => {
    const agg = await make();
    const a = await addLeg(caller, agg.file.id, mainSea());
    const b = await addLeg(caller, agg.file.id, mainSea());
    const c = await addLeg(caller, agg.file.id, road("ON_CARRIAGE"));
    expect(await deleteLeg(caller, agg.file.id, b.id)).toEqual({
      deleted: true,
    });
    expect(await legMilestones(b.id)).toHaveLength(0);
    const rows = await legRows(agg.file.id);
    expect(rows.map((r) => [r.id, r.sequence])).toEqual([
      [a.id, 1],
      [c.id, 2],
    ]);
    expect(await outbox(agg.file.id, "file.leg_removed")).toHaveLength(1);
    await expectDomainError(
      deleteLeg(caller, agg.file.id, b.id),
      "NOT_FOUND",
      404,
    );
  });

  it("derives the primary mode and refuses a different PATCH while legs exist", async () => {
    const agg = await make();
    const sea = await addLeg(caller, agg.file.id, mainSea());
    const onRoad = await addLeg(caller, agg.file.id, road("ON_CARRIAGE"));
    expect(await primaryModeOf(agg.file.id)).toBe("MULTIMODAL");

    await expectDomainError(
      patchFile(caller, agg.file.id, { primaryMode: "AIR" }),
      "PRIMARY_MODE_DERIVED",
      422,
    );
    const same = await patchFile(caller, agg.file.id, {
      primaryMode: "MULTIMODAL",
    });
    expect(same.file.primaryMode).toBe("MULTIMODAL");

    await deleteLeg(caller, agg.file.id, sea.id);
    expect(await primaryModeOf(agg.file.id)).toBe("ROAD");
    await deleteLeg(caller, agg.file.id, onRoad.id);
    expect(await primaryModeOf(agg.file.id)).toBe("ROAD");
    const free = await patchFile(caller, agg.file.id, { primaryMode: "AIR" });
    expect(free.file.primaryMode).toBe("AIR");
  });

  it("a derived mode change re-runs the segment template", async () => {
    const agg = await make();
    expect(agg.milestones.some((m) => m.code === "EMPTY_RETURNED")).toBe(false);
    await addLeg(caller, agg.file.id, mainSea());
    const after = await getFile(caller, agg.file.id);
    expect(after.file.primaryMode).toBe("SEA_FCL");
    expect(after.milestones.some((m) => m.code === "EMPTY_RETURNED")).toBe(
      true,
    );
  });

  it("hides another company's file from leg writes with 404", async () => {
    const agg = await make();
    const leg = await addLeg(caller, agg.file.id, road("PRE_CARRIAGE"));
    const foreign: FileCaller = {
      ...caller,
      userId: `test_sfl_foreign_${suffix}`,
      companyId: `test_sfl_co_foreign_${suffix}`,
    };
    await expectDomainError(
      addLeg(foreign, agg.file.id, road("PRE_CARRIAGE")),
      "NOT_FOUND",
      404,
    );
    await expectDomainError(
      deleteLeg(foreign, agg.file.id, leg.id),
      "NOT_FOUND",
      404,
    );
  });
});
