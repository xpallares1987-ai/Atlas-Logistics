/**
 * @file capacity.routes.test.ts
 * @description Route tests for consolidation capacity (ADR 0092, delivery 5):
 * loading units and their rules, the warning and the block on joins, forcing
 * with a reason and clearing the override, unit removal and the member cargo
 * patch. The default caller is operator staff (ADMIN, c-1). Deletes only what
 * it created.
 * @module @atlas/modules/consolidations/capacity-routes.test
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("../../middleware/auth.js", () => ({
  authMiddleware: vi.fn(
    async (req: { user?: unknown; headers: Record<string, unknown> }) => {
      req.user = req.headers["x-test-foreign"]
        ? {
            id: "test-ccap-foreign",
            role: "OPERATOR",
            companyId: "test_ccap_foreign_co",
          }
        : { id: "test-ccap-admin", role: "ADMIN", companyId: "c-1" };
    },
  ),
  requireRole: vi.fn(() => async () => {}),
}));

import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import app from "../../app.js";
import { db } from "../../db/index.js";
import {
  companies,
  consolidationMembers,
  consolidations,
  containerIsoTypes,
  fileLegs,
  shipmentContainers,
  shipments,
  transportDocuments,
} from "../../db/schema/index.js";
import {
  deleteTestConsolidations,
  deleteTestShipmentFiles,
} from "../../../tests/helpers/shipment-file-cleanup.js";

// ==== 1. FIXTURES ====

const suffix = randomUUID().slice(0, 8);
const FOREIGN_CO = "test_ccap_foreign_co";
const SHIPMENT_IDS = [`test_ccap_sh_a_${suffix}`, `test_ccap_sh_b_${suffix}`];
const CONTAINER_IDS = [`test_ccap_cn_a_${suffix}`, `test_ccap_cn_b_${suffix}`];
const createdFileIds: string[] = [];
const createdConsolidationIds: string[] = [];
let iso = { isoCode: "", maxPayloadKg: 0, cubicCapacityCbm: 0 };

async function createFile(): Promise<string> {
  const res = await app.inject({
    method: "POST",
    url: "/api/files",
    payload: {
      title: "test_ccap_file",
      role: "FORWARDER",
      actingFor: "BUYER",
      incotermRule: "EXW",
      incotermNamedPlace: "Valencia",
    },
  });
  expect(res.statusCode).toBe(201);
  const id = res.json().file.id as string;
  createdFileIds.push(id);
  return id;
}

async function createConsolidation(): Promise<string> {
  const res = await app.inject({
    method: "POST",
    url: "/api/consolidations",
    payload: { type: "LCL_CONSOLE", mode: "SEA" },
  });
  expect(res.statusCode).toBe(201);
  const id = res.json().id as string;
  createdConsolidationIds.push(id);
  return id;
}

const call = (
  method: "GET" | "POST" | "PATCH" | "DELETE",
  url: string,
  payload?: object,
  headers: Record<string, string> = {},
) => app.inject({ method, url, headers, ...(payload ? { payload } : {}) });

const base = (id: string) => `/api/consolidations/${id}`;

/** A ULD of 1,000 kg and 10 m3, so 950 kg is 95%. */
const addUnit = (id: string, extra: object = {}) =>
  call("POST", `${base(id)}/capacity-units`, {
    unitKind: "ULD",
    maxPayloadKg: 1000,
    maxVolumeCbm: 10,
    ...extra,
  });

const join = (id: string, fileId: string, kg: number, extra: object = {}) =>
  call("POST", `${base(id)}/members`, {
    fileId,
    cargo: { grossWeightKg: kg, volumeCbm: 1 },
    ...extra,
  });

async function capacityOf(id: string) {
  const res = await call("GET", base(id));
  expect(res.statusCode).toBe(200);
  return res.json().capacity as {
    units: { id: string }[];
    utilisation: { percent: number; level: string } | null;
    override: { reason: string; userId: string; at: string } | null;
  };
}

// ==== 2. TESTS ====

describe("Consolidation capacity routes", () => {
  beforeAll(async () => {
    await app.ready();
    await db
      .insert(companies)
      .values({ id: FOREIGN_CO, name: "Test CCAP Foreign Co" })
      .onConflictDoNothing();
    const [type] = await db.select().from(containerIsoTypes).limit(1);
    iso = type!;
    for (const [i, id] of SHIPMENT_IDS.entries()) {
      await db.insert(shipments).values({
        id,
        companyId: "c-1",
        trackingNumber: `TRK-${id}`,
        status: "BOOKED",
        origin: "ESVLC",
        destination: "NLRTM",
      });
      await db.insert(shipmentContainers).values({
        id: CONTAINER_IDS[i]!,
        shipmentId: id,
        containerNumber: "MSKU9284712",
        containerType: "40HQ",
      });
    }
  }, 60_000);

  afterAll(async () => {
    await deleteTestConsolidations(createdConsolidationIds);
    await deleteTestShipmentFiles(createdFileIds);
    await db
      .delete(shipmentContainers)
      .where(inArray(shipmentContainers.id, CONTAINER_IDS));
    await db.delete(shipments).where(inArray(shipments.id, SHIPMENT_IDS));
    await db.delete(companies).where(eq(companies.id, FOREIGN_CO));
    await app.close();
  });

  it("lists the container types of the catalogue", async () => {
    const res = await call("GET", "/api/consolidations/container-types");
    expect(res.statusCode).toBe(200);
    expect(
      res.json().find((t: { isoCode: string }) => t.isoCode === iso.isoCode),
    ).toMatchObject({
      maxPayloadKg: iso.maxPayloadKg,
      volumeCbm: iso.cubicCapacityCbm,
    });
  });

  it("copies a container's limits from the catalogue and checks the body", async () => {
    const id = await createConsolidation();
    const url = `${base(id)}/capacity-units`;
    const ok = await call("POST", url, {
      unitKind: "CONTAINER",
      containerIsoCode: iso.isoCode,
      unitRef: "CSQU3054383",
    });
    expect(ok.statusCode).toBe(201);
    expect(ok.json().capacity.units[0]).toMatchObject({
      maxPayloadKg: iso.maxPayloadKg,
      maxVolumeCbm: iso.cubicCapacityCbm,
    });

    const bad: [object, string][] = [
      [{ unitKind: "CONTAINER", containerIsoCode: "ZZZZ" }, "containerIsoCode"],
      [{ unitKind: "CONTAINER" }, "containerIsoCode"],
      [
        {
          unitKind: "CONTAINER",
          containerIsoCode: iso.isoCode,
          unitRef: "CSQU3054384",
        },
        "unitRef",
      ],
      [
        {
          unitKind: "CONTAINER",
          containerIsoCode: iso.isoCode,
          maxPayloadKg: 1,
        },
        "maxPayloadKg",
      ],
      [{ unitKind: "TRUCK", maxVolumeCbm: 1 }, "maxPayloadKg"],
      [
        {
          unitKind: "ULD",
          maxPayloadKg: 1,
          maxVolumeCbm: 1,
          containerIsoCode: iso.isoCode,
        },
        "containerIsoCode",
      ],
      [
        {
          unitKind: "TRUCK",
          maxPayloadKg: 1,
          maxVolumeCbm: 1,
          shipmentContainerId: CONTAINER_IDS[0],
        },
        "shipmentContainerId",
      ],
    ];
    for (const [payload, field] of bad) {
      const res = await call("POST", url, payload);
      expect(res.statusCode, JSON.stringify(payload)).toBe(422);
      expect(res.json()).toMatchObject({
        error: "CAPACITY_UNIT_INVALID",
        details: field,
      });
    }
  });

  it("links the container of a member's primary shipment only", async () => {
    const id = await createConsolidation();
    const fileId = await createFile();
    const link = await call("POST", `/api/files/${fileId}/links`, {
      linkRole: "PRIMARY_SHIPMENT",
      shipmentId: SHIPMENT_IDS[0],
    });
    expect(link.statusCode).toBe(201);
    expect((await join(id, fileId, 10)).statusCode).toBe(201);
    const foreign = await addUnit(id, {
      shipmentContainerId: CONTAINER_IDS[1],
    });
    expect(foreign.statusCode).toBe(422);
    const own = await addUnit(id, { shipmentContainerId: CONTAINER_IDS[0] });
    expect(own.statusCode).toBe(201);
    expect(own.json().capacity.shipmentContainers).toEqual([
      expect.objectContaining({ id: CONTAINER_IDS[0] }),
    ]);

    // The same box twice would double its limits; editing its own unit is fine.
    const again = await addUnit(id, { shipmentContainerId: CONTAINER_IDS[0] });
    expect(again.statusCode).toBe(422);
    expect(again.json()).toMatchObject({
      error: "CAPACITY_UNIT_INVALID",
      details: "shipmentContainerId",
    });
    const unitId = own.json().capacity.units[0].id as string;
    const url = `/api/consolidations/${id}/capacity-units`;
    const same = await call("PATCH", `${url}/${unitId}`, {
      shipmentContainerId: CONTAINER_IDS[0],
    });
    expect(same.statusCode).toBe(200);
    const other = (await addUnit(id)).json().capacity.units as {
      id: string;
      shipmentContainerId: string | null;
    }[];
    const free = other.find((u) => u.shipmentContainerId === null)!;
    const moved = await call("PATCH", `${url}/${free.id}`, {
      shipmentContainerId: CONTAINER_IDS[0],
    });
    expect(moved.statusCode).toBe(422);
  });

  it("warns above 90%, blocks above 100% and accepts a forced join", async () => {
    const id = await createConsolidation();
    expect((await addUnit(id)).statusCode).toBe(201);
    const first = await createFile();
    expect((await join(id, first, 950)).statusCode).toBe(201);
    expect((await capacityOf(id)).utilisation).toMatchObject({
      percent: 95,
      level: "warning",
    });

    const second = await createFile();
    const blocked = await join(id, second, 100);
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json()).toMatchObject({
      error: "CAPACITY_EXCEEDED",
      details: { weightPercent: 105, percent: 105 },
    });
    const members = await db
      .select()
      .from(consolidationMembers)
      .where(eq(consolidationMembers.fileId, second));
    expect(members).toEqual([]);
    const legs = await db
      .select()
      .from(fileLegs)
      .where(eq(fileLegs.fileId, second));
    expect(legs).toEqual([]);

    const noReason = await join(id, second, 100, {
      forceCapacity: true,
      capacityReason: "  ",
    });
    expect(noReason.statusCode).toBe(422);
    expect(noReason.json().error).toBe("CAPACITY_REASON_REQUIRED");

    const forced = await join(id, second, 100, {
      forceCapacity: true,
      capacityReason: "Stacked on pallets",
    });
    expect(forced.statusCode).toBe(201);
    const capacity = await capacityOf(id);
    expect(capacity.override).toMatchObject({
      reason: "Stacked on pallets",
      userId: "test-ccap-admin",
    });
    expect(capacity.override?.at).toBeTruthy();

    // Leaving back to 100% or less clears the override.
    const left = await call(
      "DELETE",
      `${base(id)}/members/${forced.json().id}`,
    );
    expect(left.statusCode).toBe(200);
    expect((await capacityOf(id)).override).toBeNull();
  });

  it("stores nothing for a force that was not needed", async () => {
    const id = await createConsolidation();
    await addUnit(id);
    const res = await join(id, await createFile(), 100, {
      forceCapacity: true,
      capacityReason: "not needed",
    });
    expect(res.statusCode).toBe(201);
    const [row] = await db
      .select()
      .from(consolidations)
      .where(eq(consolidations.id, id));
    expect(row?.capacityOverrideReason).toBeNull();
  });

  it("refuses removing a unit that overloads the rest, but not the last one", async () => {
    const id = await createConsolidation();
    const a = (await addUnit(id)).json().capacity.units[0].id as string;
    await addUnit(id);
    expect((await join(id, await createFile(), 1500)).statusCode).toBe(201);
    const refused = await call("DELETE", `${base(id)}/capacity-units/${a}`);
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error).toBe("CAPACITY_EXCEEDED");
    const forced = await call("DELETE", `${base(id)}/capacity-units/${a}`, {
      forceCapacity: true,
      capacityReason: "unit swapped",
    });
    expect(forced.statusCode).toBe(200);
    expect(forced.json().capacity.override.reason).toBe("unit swapped");
    const last = forced.json().capacity.units[0].id as string;
    const removed = await call("DELETE", `${base(id)}/capacity-units/${last}`);
    expect(removed.statusCode).toBe(200);
    expect(removed.json().capacity).toMatchObject({
      utilisation: null,
      override: null,
    });
  });

  it("checks a unit edit that lowers its limits", async () => {
    const id = await createConsolidation();
    const unit = (await addUnit(id)).json().capacity.units[0].id as string;
    expect((await join(id, await createFile(), 800)).statusCode).toBe(201);
    const url = `${base(id)}/capacity-units/${unit}`;
    const lowered = await call("PATCH", url, { maxPayloadKg: 500 });
    expect(lowered.statusCode).toBe(409);
    const renamed = await call("PATCH", url, { unitRef: "AKE-1" });
    expect(renamed.statusCode).toBe(200);
  });

  it("patches a member's cargo, checking capacity, unless a document supplies it", async () => {
    const id = await createConsolidation();
    await addUnit(id);
    const fileId = await createFile();
    const member = await join(id, fileId, 100);
    const url = `${base(id)}/members/${member.json().id}`;
    const patched = await call("PATCH", url, {
      cargo: { grossWeightKg: 400 },
    });
    expect(patched.statusCode).toBe(200);
    expect(patched.json().members[0]).toMatchObject({
      grossWeightKg: 400,
      volumeCbm: 1,
      cargoSource: "MEMBER",
      cargoIncomplete: false,
    });
    const over = await call("PATCH", url, { cargo: { grossWeightKg: 1100 } });
    expect(over.statusCode).toBe(409);
    expect((await capacityOf(id)).utilisation?.percent).toBe(40);

    const house = await call("POST", `/api/files/${fileId}/documents`, {
      level: "HOUSE",
      documentType: "HBL",
      issuedByAtlas: true,
      grossWeightKg: 200,
    });
    expect(house.statusCode).toBe(201);
    await db
      .update(consolidationMembers)
      .set({ houseDocumentId: house.json().id })
      .where(eq(consolidationMembers.id, member.json().id));
    const refused = await call("PATCH", url, { cargo: { grossWeightKg: 1 } });
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error).toBe("MEMBER_CARGO_FROM_DOCUMENT");
    // The document has no volume, so the member still supplies it.
    const volume = await call("PATCH", url, { cargo: { volumeCbm: 2 } });
    expect(volume.statusCode).toBe(200);
    expect(volume.json().members[0]).toMatchObject({
      grossWeightKg: 200,
      volumeCbm: 2,
      cargoSource: "HOUSE_DOCUMENT",
    });

    // A VOID house document supplies nothing to a file that joins with it.
    const otherFile = await createFile();
    const draft = await call("POST", `/api/files/${otherFile}/documents`, {
      level: "HOUSE",
      documentType: "HBL",
      issuedByAtlas: true,
      grossWeightKg: 5,
      volumeCbm: 1,
    });
    expect(draft.statusCode).toBe(201);
    const houseDocumentId = draft.json().id as string;
    await db
      .update(transportDocuments)
      .set({
        status: "VOID",
        number: `TEST-HBL-${suffix}`,
        issuedAt: new Date(),
        voidedAt: new Date(),
        voidReason: "test",
      })
      .where(eq(transportDocuments.id, houseDocumentId));
    const joinVoid = await call("POST", `/api/consolidations/${id}/members`, {
      fileId: otherFile,
      houseDocumentId,
    });
    expect(joinVoid.statusCode).toBe(422);
    expect(joinVoid.json().error).toBe("MEMBER_CARGO_REQUIRED");

    for (const status of ["CLOSED", "COMPLETED"]) {
      expect((await call("PATCH", base(id), { status })).statusCode).toBe(200);
    }
    const frozen = await call("PATCH", url, { cargo: { volumeCbm: 3 } });
    expect(frozen.statusCode).toBe(409);
    expect(frozen.json().error).toBe("CONSOLIDATION_READ_ONLY");
  });

  it("answers 403 to another company (tenant guard)", async () => {
    const id = await createConsolidation();
    const res = await call(
      "POST",
      `${base(id)}/capacity-units`,
      { unitKind: "ULD", maxPayloadKg: 1, maxVolumeCbm: 1 },
      { "x-test-foreign": "1" },
    );
    expect(res.statusCode).toBe(403);
  });
});
