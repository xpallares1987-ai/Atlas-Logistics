/**
 * @file shipment-files-trader.test.ts
 * @description Service-level tests for TRADER shipment files (ADR 0091 phase 2):
 * purchase and sale Incoterms on create and patch, party per phase, purchase
 * segmentation, role switching, the `file.incoterms_changed` event and TRADER
 * editing rights. Uses `test_sfp2_*` fixtures and deletes only its own rows.
 * @module @atlas/tests/shipment-files-trader
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 * @see docs/superpowers/specs/2026-12-19-shipment-file-phase-2-design.md section 6.3
 */
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "../src/db/index.js";
import {
  companies,
  filePhaseSegments,
  shipmentFiles,
} from "../src/db/schema/index.js";
import { outboxBus } from "../src/scm/kernel/outbox-bus.js";
import { deleteTestShipmentFiles } from "./helpers/shipment-file-cleanup.js";
import {
  createFile,
  getFile,
  patchFile,
} from "../src/modules/shipment-files/shipment-files.service.js";
import {
  addMilestone,
  patchMilestone,
} from "../src/modules/shipment-files/file-milestones.service.js";
import {
  FileDomainError,
  type CreateFileBody,
  type FileCaller,
} from "../src/modules/shipment-files/shipment-files.schemas.js";

const suffix = randomUUID().slice(0, 8);
const coA = `test_sfp2_co_${suffix}`;
const caller: FileCaller = {
  userId: `test_sfp2_user_${suffix}`,
  companyId: coA,
  role: "OPERATOR",
  isSuperAdmin: false,
};

const createdFileIds: string[] = [];
const publishSpy = vi.spyOn(outboxBus, "publish");

async function make(body: CreateFileBody) {
  const agg = await createFile(caller, body);
  createdFileIds.push(agg.file.id);
  return agg;
}

function events(fileId: string, type: string) {
  return publishSpy.mock.calls.filter(
    ([e]) => e.aggregateId === fileId && e.eventType === type,
  );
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

const traderBody: CreateFileBody = {
  role: "TRADER",
  incotermRule: "DAP",
  incotermNamedPlace: "Madrid",
  purchaseIncotermRule: "FOB",
  purchaseIncotermNamedPlace: "Shanghai",
};

function partyOf(agg: Awaited<ReturnType<typeof getFile>>, code: string) {
  const seg = agg.segments.find((s) => s.segmentCode === code);
  if (!seg) throw new Error(`segment ${code} missing`);
  return seg;
}

describe("trader shipment files", () => {
  beforeAll(async () => {
    await db
      .insert(companies)
      .values({ id: coA, name: `Test SFP2 Co ${suffix}` });
  });

  afterEach(() => {
    publishSpy.mockClear();
  });

  afterAll(async () => {
    publishSpy.mockRestore();
    await deleteTestShipmentFiles(createdFileIds);
    await db.delete(companies).where(eq(companies.id, coA));
  });

  it("creates a trader file with both Incoterms", async () => {
    const agg = await make(traderBody);
    expect(agg.file.purchaseIncotermRule).toBe("FOB");
    expect(agg.file.purchaseIncotermVersion).toBe("2020");
    expect(agg.file.purchaseIncotermNamedPlace).toBe("Shanghai");
    expect(agg.purchaseRiskTransferPoint).toBe("MAIN_CARRIAGE");
    expect(partyOf(agg, "COMMERCIAL_ORDER").party).toBe("TRADER");
    expect(partyOf(agg, "PRODUCTION").party).toBe("SUPPLIER");
    expect(partyOf(agg, "ORIGIN_LOADING").party).toBe("SUPPLIER");
    expect(partyOf(agg, "MAIN_CARRIAGE").party).toBe("TRADER");
    expect(partyOf(agg, "MAIN_CARRIAGE").ownership).toBe("OWN");
    expect(partyOf(agg, "ORIGIN_LOADING").ownership).toBe("COUNTERPARTY");
    expect(partyOf(agg, "MAIN_CARRIAGE").inTraderRiskWindow).toBe(true);
    const created = events(agg.file.id, "file.created");
    expect(created).toHaveLength(1);
    expect(created[0]![0].payload).toMatchObject({
      purchaseIncotermRule: "FOB",
    });
  });

  it("leaves every phase but COMMERCIAL_ORDER without a party when the purchase rule is null", async () => {
    const agg = await make({ role: "TRADER", incotermRule: "DAP" });
    expect(agg.purchaseRiskTransferPoint).toBeNull();
    expect(partyOf(agg, "PRODUCTION").party).toBeNull();
    expect(partyOf(agg, "PRODUCTION").purchaseArranges).toBeNull();
    expect(partyOf(agg, "MAIN_CARRIAGE").party).toBeNull();
    expect(partyOf(agg, "COMMERCIAL_ORDER").party).toBe("TRADER");
    expect(agg.segments.every((s) => s.purchaseArranges === null)).toBe(true);
  });

  it("refuses a purchase Incoterm on a seller file", async () => {
    await expectDomainError(
      createFile(caller, {
        role: "SELLER",
        incotermRule: "FOB",
        purchaseIncotermRule: "FOB",
      }),
      "PURCHASE_INCOTERM_TRADER_ONLY",
      422,
    );
  });

  it("refuses a purchase named place or premises flag on a non-TRADER file", async () => {
    for (const extra of [
      { purchaseIncotermNamedPlace: "Ningbo" },
      { purchaseNamedPlaceIsSellerPremises: true },
      { purchaseNamedPlaceIsSellerPremises: false },
    ] satisfies Partial<CreateFileBody>[]) {
      await expectDomainError(
        createFile(caller, { role: "SELLER", incotermRule: "FOB", ...extra }),
        "PURCHASE_INCOTERM_TRADER_ONLY",
        422,
      );
    }
    const agg = await make({ role: "BUYER", incotermRule: "FOB" });
    await expectDomainError(
      patchFile(caller, agg.file.id, { purchaseIncotermNamedPlace: "Ningbo" }),
      "PURCHASE_INCOTERM_TRADER_ONLY",
      422,
    );
    await expectDomainError(
      patchFile(caller, agg.file.id, {
        purchaseNamedPlaceIsSellerPremises: false,
      }),
      "PURCHASE_INCOTERM_TRADER_ONLY",
      422,
    );
  });

  it("accepts explicit null purchase fields on a seller file", async () => {
    const agg = await make({
      role: "SELLER",
      incotermRule: "FOB",
      purchaseIncotermRule: null,
      purchaseIncotermNamedPlace: null,
      purchaseNamedPlaceIsSellerPremises: null,
    });
    expect(agg.file.purchaseIncotermRule).toBeNull();
  });

  it("clears purchase data on SELLER -> TRADER -> FORWARDER", async () => {
    const agg = await make({ role: "SELLER", incotermRule: "DAP" });
    await patchFile(caller, agg.file.id, {
      role: "TRADER",
      purchaseIncotermRule: "FOB",
      purchaseIncotermNamedPlace: "Shanghai",
    });
    const traded = await getFile(caller, agg.file.id);
    expect(traded.file.purchaseIncotermRule).toBe("FOB");
    expect(traded.segments.some((s) => s.purchaseArranges !== null)).toBe(true);

    // No purchase fields sent: the server clears them so the CHECK holds.
    await patchFile(caller, agg.file.id, {
      role: "FORWARDER",
      actingFor: "BUYER",
    });
    const after = await getFile(caller, agg.file.id);
    expect(after.file.userRole).toBe("FORWARDER");
    expect(after.file.actingFor).toBe("BUYER");
    expect(after.file.purchaseIncotermRule).toBeNull();
    expect(after.file.purchaseIncotermVersion).toBeNull();
    expect(after.file.purchaseIncotermNamedPlace).toBeNull();
    expect(after.file.purchaseNamedPlaceIsSellerPremises).toBeNull();
    expect(after.segments.every((s) => s.purchaseArranges === null)).toBe(true);
    expect(after.segments.every((s) => s.party === null)).toBe(true);
  });

  it("rejects non-null purchase values when leaving TRADER and changes nothing (review focus 1)", async () => {
    const agg = await make(traderBody);
    await expectDomainError(
      patchFile(caller, agg.file.id, {
        role: "SELLER",
        purchaseIncotermRule: "FOB",
      }),
      "PURCHASE_INCOTERM_TRADER_ONLY",
      422,
    );
    const [row] = await db
      .select()
      .from(shipmentFiles)
      .where(eq(shipmentFiles.id, agg.file.id));
    expect(row!.userRole).toBe("TRADER");
    expect(row!.purchaseIncotermRule).toBe("FOB");

    await patchFile(caller, agg.file.id, {
      role: "SELLER",
      purchaseIncotermRule: null,
    });
    const after = await getFile(caller, agg.file.id);
    expect(after.file.userRole).toBe("SELLER");
    expect(after.file.purchaseIncotermRule).toBeNull();
    expect(after.file.purchaseIncotermVersion).toBeNull();
    expect(after.file.purchaseIncotermNamedPlace).toBeNull();
  });

  it("refuses a purchase value patched onto a non-trader file", async () => {
    const agg = await make({ role: "SELLER", incotermRule: "DAP" });
    await expectDomainError(
      patchFile(caller, agg.file.id, { purchaseIncotermRule: "EXW" }),
      "PURCHASE_INCOTERM_TRADER_ONLY",
      422,
    );
  });

  it("emits file.incoterms_changed on a purchase change", async () => {
    const agg = await make(traderBody);
    publishSpy.mockClear();
    await patchFile(caller, agg.file.id, { purchaseIncotermRule: "EXW" });
    const evs = events(agg.file.id, "file.incoterms_changed");
    expect(evs).toHaveLength(1);
    const payload = evs[0]![0].payload as {
      previous: { purchase: { rule: string }; sale: { rule: string } };
      next: { purchase: { rule: string }; sale: { rule: string } };
    };
    expect(payload.previous.purchase.rule).toBe("FOB");
    expect(payload.next.purchase.rule).toBe("EXW");
    expect(payload.next.sale.rule).toBe("DAP");
  });

  it("emits nothing when the same Incoterm values are resent (review focus 2)", async () => {
    const agg = await make(traderBody);
    publishSpy.mockClear();
    const [before] = await db
      .select({ at: filePhaseSegments.updatedAt })
      .from(filePhaseSegments)
      .where(eq(filePhaseSegments.fileId, agg.file.id))
      .limit(1);
    await patchFile(caller, agg.file.id, {
      incotermRule: "DAP",
      incotermNamedPlace: "Madrid",
      purchaseIncotermRule: "FOB",
      purchaseIncotermNamedPlace: "Shanghai",
    });
    expect(events(agg.file.id, "file.incoterms_changed")).toHaveLength(0);
    const [after] = await db
      .select({ at: filePhaseSegments.updatedAt })
      .from(filePhaseSegments)
      .where(eq(filePhaseSegments.fileId, agg.file.id))
      .limit(1);
    expect(after!.at?.getTime()).toBe(before!.at?.getTime());
  });

  it("stores a null actingFor on a trader file", async () => {
    const agg = await make({ ...traderBody, actingFor: "BUYER" });
    expect(agg.file.actingFor).toBeNull();
  });

  it("lets the trader edit its own phase, not a supplier phase", async () => {
    const agg = await make(traderBody);
    const planned = new Date("2026-06-01T10:00:00Z");
    await addMilestone(caller, agg.file.id, {
      segmentCode: "MAIN_CARRIAGE",
      code: "TRANSHIPPED",
      occurrence: 1,
      plannedAt: planned,
    });
    const loading = agg.milestones.find(
      (m) => m.segmentId === partyOf(agg, "ORIGIN_LOADING").id,
    )!;
    expect(loading.editable).toBe(false);
    expect(loading.reportable).toBe(true);
    await expectDomainError(
      patchMilestone(caller, agg.file.id, loading.id, { plannedAt: planned }),
      "FILE_SEGMENT_NOT_OWNED",
      403,
    );
    await patchMilestone(caller, agg.file.id, loading.id, {
      actualAt: new Date("2026-06-02T10:00:00Z"),
    });
    const fresh = await getFile(caller, agg.file.id);
    expect(
      fresh.milestones.find((m) => m.id === loading.id)!.sourceTrustRank,
    ).toBe(10);
    const own = fresh.milestones.find(
      (m) => m.segmentId === partyOf(agg, "MAIN_CARRIAGE").id,
    )!;
    expect(own.editable).toBe(true);
  });
  it("treats a null purchase premises flag as the seller's premises (review fix)", async () => {
    const base: CreateFileBody = {
      role: "TRADER",
      incotermRule: "DAP",
      incotermNamedPlace: "Madrid",
      purchaseIncotermRule: "FCA",
      purchaseIncotermNamedPlace: "Ningbo",
    };
    const nullFlag = await make({ ...base });
    const sellerPremises = await make({
      ...base,
      purchaseNamedPlaceIsSellerPremises: true,
    });
    const elsewhere = await make({
      ...base,
      purchaseNamedPlaceIsSellerPremises: false,
    });
    expect(nullFlag.file.purchaseNamedPlaceIsSellerPremises).toBeNull();
    const view = (agg: Awaited<ReturnType<typeof getFile>>) => ({
      loading: partyOf(agg, "ORIGIN_LOADING").party,
      preCarriage: partyOf(agg, "PRE_CARRIAGE").party,
      risk: agg.purchaseRiskTransferPoint,
      window: agg.segments.map((s) => s.inTraderRiskWindow),
    });
    expect(view(nullFlag)).toEqual(view(sellerPremises));
    expect(view(nullFlag)).not.toEqual(view(elsewhere));
    // Seller's premises (SSBBBBBBB): the supplier loads, the buyer (trader)
    // arranges the pre-carriage; the elsewhere split (BSSBBBBBB) swaps both.
    expect(view(nullFlag).loading).toBe("SUPPLIER");
    expect(view(nullFlag).preCarriage).toBe("TRADER");
    expect(view(elsewhere).loading).toBe("TRADER");
    expect(view(elsewhere).preCarriage).toBe("SUPPLIER");
  });
});
