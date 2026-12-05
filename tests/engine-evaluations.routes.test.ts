/**
 * @file engine-evaluations.routes.test.ts
 * @description Integration tests for the unified `engine_evaluations` SQLite WAL persistence ledger,
 * EngineEvaluationService, sh_demo_01 deterministic seeder, and `/api/engine-evaluations` REST API (ADR 0077).
 * @module @atlas/tests/engine-evaluations
 * @see {@link docs/adr/0077-unified-engine-evaluation-persistence-and-live-entity-binding.md}
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { inArray, like } from "drizzle-orm";
import { db } from "../src/db/index.js";
import { engineEvaluations } from "../src/db/schema/engine_evaluations.js";
import { demurrageDisputes } from "../src/db/schema/demurrage_dispute.js";
import { intermodalDispatchOrders } from "../src/db/schema/intermodal_barge.js";
import { railConsignments, railTerminalSlots } from "../src/db/schema/rail.js";
import { carbonCalculations } from "../src/db/schema/carbon_emissions.js";
import { ediCarrierInvoices } from "../src/db/schema/edi_reconciliation.js";
import { seedEngineEvaluations } from "../src/db/seeds/engine-evaluations.seed.js";
import { engineEvaluationsRoutes } from "../src/routes/engine-evaluations.routes.js";
import { ftzOptimizerRoutes } from "../src/modules/customs/ftz-optimizer.routes.js";
import { customsValuationRoutes } from "../src/modules/customs/customs-valuation.routes.js";
import { transitGuaranteeRoutes } from "../src/modules/customs/transit-guarantee.routes.js";
import { fmcDemurrageRoutes } from "../src/modules/demurrage-dispute/fmc-demurrage.routes.js";
import { dryPortAllocatorRoutes } from "../src/modules/intermodal/dry-port-allocator.routes.js";
import { inlandBargeRoutes } from "../src/modules/intermodal/inland-barge.routes.js";
import { cimSmgsRoutes } from "../src/modules/rail/cim-smgs.routes.js";
import { crossDockCfsRoutes } from "../src/routes/operations/crossdock-cfs.routes.js";
import { carbonInsettingGlecRoutes } from "../src/modules/carbon/carbon-insetting-glec.routes.js";
import { liquidUllageRoutes } from "../src/modules/bulk-operations/liquid-ullage.routes.js";
import { uldDispatchRoutes } from "../src/modules/air-freight/uld-dispatch.routes.js";
import { dualUseControlRoutes } from "../src/modules/customs/dual-use-control.routes.js";
import { spotMarketplaceRoutes } from "../src/routes/commercial/spot-marketplace.routes.js";
import { ediReconciliationRoutes } from "../src/routes/edi-reconciliation.routes.js";
import { dangerousGoodsRoutes } from "../src/modules/dangerous-goods/dangerous-goods.routes.js";
import { engineEvaluationService } from "../src/services/engine-evaluation.service.js";

describe("Unified Engine Evaluations Persistence & REST API (ADR 0077)", () => {
  let app: FastifyInstance;
  const createdIds: string[] = [];
  const createdDisputeIds: string[] = [];
  const createdSlotIds: string[] = [];
  const createdConsignmentIds: string[] = [];
  const createdDispatchIds: string[] = [];
  const createdCarbonCalcIds: string[] = [];
  const createdEdiInvoiceIds: string[] = [];

  beforeAll(async () => {
    await seedEngineEvaluations();
    app = Fastify({ logger: false });
    await app.register(engineEvaluationsRoutes, {
      prefix: "/api/engine-evaluations",
    });
    await app.register(ftzOptimizerRoutes, {
      prefix: "/api/customs/ftz",
    });
    await app.register(customsValuationRoutes, {
      prefix: "/api/customs/valuation",
    });
    await app.register(transitGuaranteeRoutes, {
      prefix: "/api/customs/transit-guarantee",
    });
    await app.register(fmcDemurrageRoutes, {
      prefix: "/api/demurrage/fmc",
    });
    await app.register(dryPortAllocatorRoutes, {
      prefix: "/api/intermodal/dry-port",
    });
    await app.register(inlandBargeRoutes, {
      prefix: "/api/intermodal/barge",
    });
    await app.register(cimSmgsRoutes, {
      prefix: "/api/rail/cim-smgs",
    });
    await app.register(crossDockCfsRoutes, {
      prefix: "/api/operations/crossdock-cfs",
    });
    await app.register(carbonInsettingGlecRoutes, {
      prefix: "/api/carbon/insetting",
    });
    await app.register(liquidUllageRoutes, {
      prefix: "/api/bulk-operations/liquid-ullage",
    });
    await app.register(uldDispatchRoutes, {
      prefix: "/api/air-freight/uld",
    });
    await app.register(dualUseControlRoutes, {
      prefix: "/api/customs/dual-use",
    });
    await app.register(spotMarketplaceRoutes, {
      prefix: "/api/spot-marketplace",
    });
    await app.register(ediReconciliationRoutes, {
      prefix: "/api/edi/reconciliation",
    });
    await app.register(dangerousGoodsRoutes, {
      prefix: "/api/dangerous-goods",
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    // Scoped test teardown preserving canonical sh_demo_01 seed fixtures
    if (createdIds.length > 0) {
      await db
        .delete(engineEvaluations)
        .where(inArray(engineEvaluations.id, createdIds));
    }
    if (createdDisputeIds.length > 0) {
      await db
        .delete(demurrageDisputes)
        .where(inArray(demurrageDisputes.id, createdDisputeIds));
    }
    if (createdSlotIds.length > 0) {
      await db
        .delete(railTerminalSlots)
        .where(inArray(railTerminalSlots.id, createdSlotIds));
    }
    if (createdConsignmentIds.length > 0) {
      await db
        .delete(railConsignments)
        .where(inArray(railConsignments.id, createdConsignmentIds));
    }
    if (createdDispatchIds.length > 0) {
      await db
        .delete(intermodalDispatchOrders)
        .where(inArray(intermodalDispatchOrders.id, createdDispatchIds));
    }
    if (createdCarbonCalcIds.length > 0) {
      await db
        .delete(carbonCalculations)
        .where(inArray(carbonCalculations.id, createdCarbonCalcIds));
    }
    if (createdEdiInvoiceIds.length > 0) {
      await db
        .delete(ediCarrierInvoices)
        .where(inArray(ediCarrierInvoices.id, createdEdiInvoiceIds));
    }
    await db
      .delete(engineEvaluations)
      .where(like(engineEvaluations.referenceCode, "TEST-ADR0073-%"));
  });

  it("seeds deterministic sh_demo_01 records and lists them via GET /api/engine-evaluations", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/engine-evaluations?shipmentId=sh_demo_01&engineDomain=FTZ_OPTIMIZER",
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.count).toBeGreaterThanOrEqual(1);
    expect(
      body.items.some(
        (i: { id: string }) => i.id === "eval_seed_ftz_sh_demo_01",
      ),
    ).toBe(true);
  });

  it("persists an evaluation to SQLite WAL, retrieves it by ID, updates status, and soft-deletes it", async () => {
    const recorded = await engineEvaluationService.recordEvaluation({
      shipmentId: "sh_demo_01",
      engineDomain: "CUSTOMS_PCA",
      engineAction: "audit",
      referenceCode: "TEST-ADR0073-001",
      status: "DRAFT_DOSSIER",
      inputPayload: { entriesCount: 1 },
      resultPayload: { totalShortfall: 450 },
      xmlEnvelope: "<TestEnvelope />",
      publishOutboxEvent: true,
    });

    expect(recorded.evaluationId).toBeTruthy();
    expect(recorded.shipmentId).toBe("sh_demo_01");
    expect(recorded.auditSealSha256).toMatch(/^[0-9a-f]{64}$/);
    const evalId = recorded.evaluationId!;
    createdIds.push(evalId);

    const getRes = await app.inject({
      method: "GET",
      url: `/api/engine-evaluations/${evalId}`,
    });
    expect(getRes.statusCode).toBe(200);
    expect(getRes.json().referenceCode).toBe("TEST-ADR0073-001");

    const patchRes = await app.inject({
      method: "PATCH",
      url: `/api/engine-evaluations/${evalId}/status`,
      payload: { status: "APPROVED" },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json().status).toBe("APPROVED");

    const delRes = await app.inject({
      method: "DELETE",
      url: `/api/engine-evaluations/${evalId}`,
    });
    expect(delRes.statusCode).toBe(200);
    expect(delRes.json().success).toBe(true);

    const afterDelRes = await app.inject({
      method: "GET",
      url: `/api/engine-evaluations/${evalId}`,
    });
    expect(afterDelRes.statusCode).toBe(404);
  });

  it("skips SQLite write when dryRun is true", async () => {
    const dry = await engineEvaluationService.recordEvaluation({
      shipmentId: "sh_demo_01",
      engineDomain: "FTZ_OPTIMIZER",
      engineAction: "evaluate-bom",
      referenceCode: "TEST-ADR0073-DRYRUN",
      inputPayload: { dry: true },
      resultPayload: { savings: 100 },
      dryRun: true,
    });

    expect(dry.dryRun).toBe(true);
    expect(dry.evaluationId).toBeNull();
    expect(dry.persistedAt).toBeNull();
    expect(dry.auditSealSha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("handles non-existent shipmentId safely without foreign key crashes", async () => {
    const rec = await engineEvaluationService.recordEvaluation({
      shipmentId: "non_existent_shipment_xyz",
      engineDomain: "FTZ_OPTIMIZER",
      engineAction: "evaluate-bom",
      referenceCode: "TEST-ADR0073-NULLFK",
      inputPayload: { test: 1 },
      resultPayload: { ok: true },
    });

    expect(rec.evaluationId).toBeTruthy();
    expect(rec.shipmentId).toBeNull();
  });

  it("auto-persists Wave 1 FTZ dossier, Transit Guarantee reservation, and FMC complaint with normalized table sync", async () => {
    const ftzRes = await app.inject({
      method: "POST",
      url: "/api/customs/ftz/dossier",
      payload: {
        shipmentId: "sh_demo_01",
        companyName: "Atlas Test Importers",
        ftzZoneNumber: "FTZ-049",
        customsAuthorityCode: "US_CBP",
        authorizedOfficer: "Atlas Customs Director",
        dossierReference: "TEST-ADR0073-FTZ-01",
      },
    });
    expect(ftzRes.statusCode).toBe(200);
    const ftzBody = ftzRes.json();
    expect(ftzBody._persistence?.evaluationId).toBeTruthy();
    expect(ftzBody._persistence?.shipmentId).toBe("sh_demo_01");
    createdIds.push(ftzBody._persistence.evaluationId);

    const grnRes = await app.inject({
      method: "POST",
      url: "/api/customs/transit-guarantee/reserve",
      payload: {
        shipmentId: "sh_demo_01",
        grn: "26ES0000012345678",
        mrn: "TEST-ADR0073-MRN-01",
        potentialDebtEur: 12000,
      },
    });
    expect(grnRes.statusCode).toBe(200);
    const grnBody = grnRes.json();
    expect(grnBody._persistence?.evaluationId).toBeTruthy();
    createdIds.push(grnBody._persistence.evaluationId);

    const fmcRes = await app.inject({
      method: "POST",
      url: "/api/demurrage/fmc/generate-charge-complaint",
      payload: {
        shipmentId: "sh_demo_01",
        complainantName: "Atlas Operator LLC",
        invoice: {
          invoiceNumber: "INV-DEM-2026-9921",
          invoiceDate: "2026-11-20",
          carrierName: "Maersk Line A/S",
          carrierScac: "MAEU",
          hasFmcComplianceCertification: false,
          totalAmountInvoiced: 1400,
          currency: "USD",
        },
      },
    });
    expect(fmcRes.statusCode).toBe(200);
    const fmcBody = fmcRes.json();
    expect(fmcBody._persistence?.evaluationId).toBeTruthy();
    createdIds.push(fmcBody._persistence.evaluationId);

    const stored = await engineEvaluationService.getEvaluationById(
      fmcBody._persistence.evaluationId,
    );
    expect(stored).not.toBeNull();
    expect(stored?.linkedEntityTable).toBe("demurrage_disputes");
    if (stored?.linkedEntityId) {
      createdDisputeIds.push(stored.linkedEntityId);
    }
  });

  it("auto-persists Wave 2 Dry Port, CIM/SMGS, Inland Barge, and Cross-Dock CFS runs with normalized sync", async () => {
    const dpSeed = await engineEvaluationService.listEvaluations({
      shipmentId: "sh_demo_01",
      engineDomain: "DRY_PORT_ALLOCATOR",
    });
    expect(dpSeed.some((r) => r.id === "eval_seed_dry_port_sh_demo_01")).toBe(
      true,
    );

    const dpRes = await app.inject({
      method: "POST",
      url: "/api/intermodal/dry-port/allocate-slots",
      payload: {
        shipmentId: "sh_demo_01",
        shuttleService: {
          serviceId: "TEST-ADR0077-DP-01",
          dryPortOrigin: "COSLADA_MADRID",
          seaportDestination: "ESVLC",
          scheduledDepartureTime: "2026-06-01T20:00:00Z",
          railTransitHours: 6.0,
          maxTeuCapacity: 60,
          maxGrossWeightTonnes: 1200,
          railwayUndertaking: "RENFE Mercancias",
        },
        candidates: [
          {
            containerNumber: "MSKU9284712",
            sizeTeu: 2,
            grossWeightKg: 26500,
            vesselName: "Maersk Mc-Kinney Moller",
            vesselClosingTime: "2026-06-02T12:00:00Z",
            destinationPort: "ESVLC",
            customsStatus: "ADT_CLEARED",
            bookingRef: "BK-2026-67116",
          },
        ],
      },
    });
    expect(dpRes.statusCode).toBe(200);
    const dpBody = dpRes.json();
    expect(dpBody._persistence?.evaluationId).toBeTruthy();
    createdIds.push(dpBody._persistence.evaluationId);
    const dpStored = await engineEvaluationService.getEvaluationById(
      dpBody._persistence.evaluationId,
    );
    expect(dpStored?.linkedEntityTable).toBe("rail_terminal_slots");
    if (dpStored?.linkedEntityId) {
      createdSlotIds.push(dpStored.linkedEntityId);
    }

    const cimRes = await app.inject({
      method: "POST",
      url: "/api/rail/cim-smgs/generate-consignment",
      payload: {
        shipmentId: "sh_demo_01",
        consignmentId: "TEST-ADR0077-CIM-01",
        departureStationName: "Duisburg DIT",
        departureStationCode: "8012345",
        destinationStationName: "Almaty 1",
        destinationStationCode: "2700012",
        interchangeCode: "MALASZEWICZE_BREST",
        shipper: {
          name: "Atlas Test Shipper",
          address: "Duisburg",
          countryIso: "DE",
        },
        consignee: {
          name: "Atlas Test Consignee",
          address: "Almaty",
          countryIso: "KZ",
        },
        wagons: [
          {
            wagonNumber: "31 80 4552 001-1",
            axleCount: 4,
            tareWeightKg: 21000,
            netCargoWeightKg: 40000,
            sealNumber: "DE-SEAL-1001",
            nhmCode: "84713000",
            hsCode: "847130",
            cargoDescriptionEn: "Computer equipment",
          },
        ],
      },
    });
    expect(cimRes.statusCode).toBe(200);
    const cimBody = cimRes.json();
    expect(cimBody._persistence?.evaluationId).toBeTruthy();
    createdIds.push(cimBody._persistence.evaluationId);
    const cimStored = await engineEvaluationService.getEvaluationById(
      cimBody._persistence.evaluationId,
    );
    expect(cimStored?.linkedEntityTable).toBe("rail_consignments");
    if (cimStored?.linkedEntityId) {
      createdConsignmentIds.push(cimStored.linkedEntityId);
    }

    const bargeRes = await app.inject({
      method: "POST",
      url: "/api/intermodal/barge/evaluate-voyage",
      payload: {
        shipmentId: "sh_demo_01",
        controllingGaugeCode: "KAUB",
        customGaugeReadingCm: 145,
        vessel: {
          vesselId: "TEST-BARGE-01",
          vesselName: "M/V Rhine Test",
          vesselType: "JOWI_CLASS",
          lengthMeters: 135,
          beamMeters: 17.1,
          emptyDraughtMeters: 0.9,
          maxDesignDraughtMeters: 3.2,
          maxCapacityTeu: 268,
          deadweightTonsAtMaxDraught: 3500,
          tonsPerCentimeterImmersion: 15.2,
        },
        manifest: [
          {
            bookingId: "BK-2026-67116",
            containerNumber: "MSKU9284712",
            sizeType: "40GP",
            grossWeightTons: 24,
            originTerminal: "Rotterdam ECT",
            destinationTerminal: "Duisburg DeCeTe",
            isPriority: true,
          },
        ],
      },
    });
    expect(bargeRes.statusCode).toBe(200);
    const bargeBody = bargeRes.json();
    expect(bargeBody._persistence?.evaluationId).toBeTruthy();
    createdIds.push(bargeBody._persistence.evaluationId);
    const bargeStored = await engineEvaluationService.getEvaluationById(
      bargeBody._persistence.evaluationId,
    );
    expect(bargeStored?.linkedEntityTable).toBe("intermodal_dispatch_orders");
    if (bargeStored?.linkedEntityId) {
      createdDispatchIds.push(bargeStored.linkedEntityId);
    }

    const cfsRes = await app.inject({
      method: "POST",
      url: "/api/operations/crossdock-cfs/generate-stripping-tally",
      payload: {
        shipmentId: "sh_demo_01",
        containerNumber: "MSKU9284712",
        mblNumber: "MSK-2026-67116",
        vesselName: "Atlas Test Vessel",
        inboundDockDoor: "DOCK-IN-01",
        manifestItems: [
          {
            hblNumber: "HBL-TEST-01",
            shipperName: "Shipper A",
            consigneeName: "Consignee A",
            destinationPostalCode: "90001",
            destinationCity: "Los Angeles",
            destinationCountry: "US",
            manifestedPieceCount: 20,
            manifestedGrossWeightKg: 1200,
            manifestedVolumeCbm: 4,
            commodityDescription: "Test Cargo",
            customsHold: "NONE",
          },
        ],
        actualsList: [
          {
            hblNumber: "HBL-TEST-01",
            actualPieceCount: 20,
            actualGrossWeightKg: 1200,
            actualVolumeCbm: 4,
            damagedPieceCount: 0,
            sealNumberVerified: true,
          },
        ],
      },
    });
    expect(cfsRes.statusCode).toBe(200);
    const cfsBody = cfsRes.json();
    expect(cfsBody._persistence?.evaluationId).toBeTruthy();
    createdIds.push(cfsBody._persistence.evaluationId);
  });

  it("auto-persists Wave 3 Carbon GLEC, Liquid Ullage overlay, Air ULD, Dual-Use, Spot, EDI 310, and DG Segregation", async () => {
    const carbonSeed = await engineEvaluationService.listEvaluations({
      shipmentId: "sh_demo_01",
      engineDomain: "CARBON_INSETTING_GLEC",
    });
    expect(
      carbonSeed.some((r) => r.id === "eval_seed_carbon_glec_sh_demo_01"),
    ).toBe(true);

    const certRes = await app.inject({
      method: "POST",
      url: "/api/carbon/insetting/retire-certificate",
      payload: {
        shipmentId: "sh_demo_01",
        beneficiaryCompany: "Atlas Test Carbon Corp",
        shipmentOrHblReference: "HBL-TEST-W3-01",
        journeyReference: "TEST-ADR0077-JRN-01",
        legs: [
          {
            legId: "L1",
            originName: "Hamburg",
            destinationName: "Rotterdam",
            mode: "ROAD_HEAVY_DUTY",
            distanceKm: 500,
            cargoWeightTonnes: 20,
          },
        ],
        alternativeFuel: "HVO100_BIODIESEL",
        insettingBlendPercentage: 100,
      },
    });
    expect(certRes.statusCode).toBe(200);
    const certBody = certRes.json();
    expect(certBody._persistence?.evaluationId).toBeTruthy();
    createdIds.push(certBody._persistence.evaluationId);
    const certStored = await engineEvaluationService.getEvaluationById(
      certBody._persistence.evaluationId,
    );
    expect(certStored?.linkedEntityTable).toBe("carbon_calculations");
    if (certStored?.linkedEntityId) {
      createdCarbonCalcIds.push(certStored.linkedEntityId);
    }

    const gsvRes = await app.inject({
      method: "POST",
      url: "/api/bulk-operations/liquid-ullage/calculate-gsv",
      payload: {
        shipmentId: "sh_demo_01",
        reading: {
          tankId: "TK-101",
          soundingDepthMm: 10888,
          referenceHeightMm: 15000,
          freeWaterMm: 42,
          observedTempC: 21.5,
          densityAt15CKgM3: 840.0,
        },
        commodityGroup: "DIESEL_GASOIL",
      },
    });
    expect(gsvRes.statusCode).toBe(200);
    const gsvBody = gsvRes.json();
    expect(gsvBody._persistence?.evaluationId).toBeTruthy();
    createdIds.push(gsvBody._persistence.evaluationId);

    const tanksRes = await app.inject({
      method: "GET",
      url: "/api/bulk-operations/liquid-ullage/tanks",
    });
    expect(tanksRes.statusCode).toBe(200);
    const tk101 = tanksRes
      .json()
      .tanks.find((t: { tankId: string }) => t.tankId === "TK-101");
    expect(tk101?.currentObservedDepthMm).toBe(10888);

    const uldRes = await app.inject({
      method: "POST",
      url: "/api/air-freight/uld/validate-fit",
      payload: {
        shipmentId: "sh_demo_01",
        aircraftModel: "B777F",
        positionCode: "MD-01",
        uld: {
          uldNumber: "PMC90214LH",
          uldType: "PMC",
          cargoNetWeightKg: 4200,
          destinationAirport: "FRA",
        },
      },
    });
    expect(uldRes.statusCode).toBe(200);
    const uldBody = uldRes.json();
    expect(uldBody._persistence?.evaluationId).toBeTruthy();
    createdIds.push(uldBody._persistence.evaluationId);

    const dualUseRes = await app.inject({
      method: "POST",
      url: "/api/customs/dual-use/audit-consignment",
      payload: {
        shipmentId: "sh_demo_01",
        consignmentId: "TEST-ADR0077-DU-01",
        items: [
          {
            itemSku: "SEC-VPN-9000",
            description: "Enterprise Router",
            hsCode: "8542.31.00",
            eccnCode: "5A002",
            hasCryptoMassMarketExemption: true,
            valueEur: 5000,
            quantity: 1,
          },
        ],
        endUser: {
          consigneeName: "Atlas EU Partner GmbH",
          destinationCountryIso: "DE",
          isMilitaryOrDefenseEndUser: false,
          statedEndUse: "Civilian logistics network",
        },
      },
    });
    expect(dualUseRes.statusCode).toBe(200);
    const dualUseBody = dualUseRes.json();
    expect(dualUseBody._persistence?.evaluationId).toBeTruthy();
    createdIds.push(dualUseBody._persistence.evaluationId);

    const spotRes = await app.inject({
      method: "POST",
      url: "/api/spot-marketplace/calculate-instant",
      payload: {
        shipmentId: "sh_demo_01",
        baseFreightRate: 1850,
        equipmentUnits: 1,
        cargoWeightKg: 18000,
        cargoVolumeCbm: 33,
        currency: "USD",
        targetMarginPct: 18,
      },
    });
    expect(spotRes.statusCode).toBe(200);
    const spotBody = spotRes.json();
    expect(spotBody._persistence?.evaluationId).toBeTruthy();
    createdIds.push(spotBody._persistence.evaluationId);

    const ediInvRes = await app.inject({
      method: "POST",
      url: "/api/edi/reconciliation/invoice-310",
      payload: {
        shipmentId: "sh_demo_01",
        carrierScac: "MAEU",
        invoiceNumber: `INV-TEST-W3-${Date.now()}`,
        invoiceDate: "2026-12-05",
        bookingReference: "BK-2026-67116",
        currency: "USD",
        lines: [
          {
            lineNumber: 1,
            chargeCode: "400",
            description: "Ocean Freight",
            billedAmount: 2200,
            expectedAmount: 2200,
          },
        ],
      },
    });
    expect(ediInvRes.statusCode).toBe(200);
    const ediBody = ediInvRes.json();
    expect(ediBody._persistence?.evaluationId).toBeTruthy();
    createdIds.push(ediBody._persistence.evaluationId);
    if (ediBody.invoice?.id) {
      createdEdiInvoiceIds.push(ediBody.invoice.id);
    }

    const dgRes = await app.inject({
      method: "POST",
      url: "/api/dangerous-goods/audit-stowage-segregation",
      payload: {
        shipmentId: "sh_demo_01",
        items: [
          {
            id: "item-1",
            unNumber: "UN 1203",
            properShippingName: "MOTOR SPIRIT",
            primaryHazardClass: "3",
            packingGroup: "PG_II",
            netQuantity: 200,
            unitOfMeasure: "LITERS",
          },
        ],
      },
    });
    expect(dgRes.statusCode).toBe(200);
    const dgBody = dgRes.json();
    expect(dgBody._persistence?.evaluationId).toBeTruthy();
    createdIds.push(dgBody._persistence.evaluationId);
  });
});
