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
import { seedEngineEvaluations } from "../src/db/seeds/engine-evaluations.seed.js";
import { engineEvaluationsRoutes } from "../src/routes/engine-evaluations.routes.js";
import { ftzOptimizerRoutes } from "../src/modules/customs/ftz-optimizer.routes.js";
import { customsValuationRoutes } from "../src/modules/customs/customs-valuation.routes.js";
import { transitGuaranteeRoutes } from "../src/modules/customs/transit-guarantee.routes.js";
import { fmcDemurrageRoutes } from "../src/modules/demurrage-dispute/fmc-demurrage.routes.js";
import { engineEvaluationService } from "../src/services/engine-evaluation.service.js";

describe("Unified Engine Evaluations Persistence & REST API (ADR 0073)", () => {
  let app: FastifyInstance;
  const createdIds: string[] = [];
  const createdDisputeIds: string[] = [];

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
});
