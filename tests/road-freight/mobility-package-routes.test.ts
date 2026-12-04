/**
 * @file mobility-package-routes.test.ts
 * @description Fastify integration test suite for Road Freight EU Mobility Package I routes (ADR 0078),
 * covering Zod payload validation, ADR 0077 hybrid `engine_evaluations` persistence (`_persistence` metadata),
 * and Regulation (EC) 561/2006 & 1072/2009 cabotage enforcement.
 * @module @atlas/tests/road-freight/mobility-package-routes.test
 * @see {@link docs/adr/0078-autonomous-road-mobility-package-tachograph-cabotage-engine.md}
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { inArray } from "drizzle-orm";
import { db } from "../../src/db/index.js";
import { engineEvaluations } from "../../src/db/schema/engine_evaluations.js";
import { mobilityPackageRoutes } from "../../src/modules/road-freight/mobility-package.routes.js";
import { MOBILITY_PRESET_SCENARIOS } from "../../src/scm/engines/mobility-package-compliance.engine.js";

describe("Road Freight EU Mobility Package I Routes (ADR 0078)", () => {
  let app: FastifyInstance;
  const createdEvaluationIds: string[] = [];

  beforeAll(async () => {
    app = Fastify();
    await app.register(mobilityPackageRoutes, {
      prefix: "/api/road-freight/mobility",
    });
    await app.ready();
  });

  afterAll(async () => {
    if (createdEvaluationIds.length > 0) {
      await db
        .delete(engineEvaluations)
        .where(inArray(engineEvaluations.id, createdEvaluationIds))
        .catch(() => {});
    }
    await app.close();
  });

  it("GET /presets returns EC 561/2006 limits, ERRU weights, and preset audit scenarios", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/road-freight/mobility/presets",
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.limits.MAX_WEEKLY_DRIVE_MIN).toBe(3360);
    expect(body.limits.CABOTAGE_COOLING_OFF_HOURS).toBe(96);
    expect(body.erruPoints.MSI).toBe(27);
    expect(Array.isArray(body.presets)).toBe(true);
    expect(body.presets).toHaveLength(3);
  });

  it("POST /audit evaluates full Mobility Package I scenario, persists to engine_evaluations, and returns structured findings", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/road-freight/mobility/audit",
      payload: {
        shipmentId: "sh_demo_01",
        ...MOBILITY_PRESET_SCENARIOS[1].payload,
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.verdict).toBe("CABOTAGE_PROHIBITED");
    expect(body.cabotageSummary.coolingOffActive).toBe(true);
    expect(body.erruRiskScore).toBeGreaterThanOrEqual(27);
    expect(body._persistence).toBeDefined();
    expect(typeof body._persistence.auditSealSha256).toBe("string");
    if (body._persistence.evaluationId) {
      createdEvaluationIds.push(body._persistence.evaluationId);
    }
  });

  it("POST /cabotage-check enforces Zod validation (400) and evaluates valid cabotage check (200) with _persistence", async () => {
    const invalidRes = await app.inject({
      method: "POST",
      url: "/api/road-freight/mobility/cabotage-check",
      payload: {},
    });
    expect(invalidRes.statusCode).toBe(400);

    const validRes = await app.inject({
      method: "POST",
      url: "/api/road-freight/mobility/cabotage-check",
      payload: {
        dryRun: true,
        vehiclePlate: "4821-MLG",
        hostMemberState: "FR",
        imiPostingDeclarationId: "IMI-ES-2026-100",
        incomingInternational: {
          incomingCmrRef: "ECMR-2026-100",
          originMemberState: "ES",
          hostMemberState: "FR",
          unloadedAtIso: "2026-06-01T12:00:00Z",
          hasEcmrProof: true,
        },
        plannedCabotageOperations: [
          {
            operationId: "CAB-OK-1",
            hostMemberState: "FR",
            loadingTimeIso: "2026-06-02T08:00:00Z",
            unloadingTimeIso: "2026-06-02T14:00:00Z",
            consignmentRef: "FR-TEST-01",
          },
        ],
      },
    });
    expect(validRes.statusCode).toBe(200);
    const body = JSON.parse(validRes.payload);
    expect(body.cabotageSummary.cabotageAllowed).toBe(true);
    expect(body.erruRiskScore).toBe(0);
    expect(body._persistence?.dryRun).toBe(true);
    expect(body._persistence?.evaluationId).toBeNull();
  });
});
