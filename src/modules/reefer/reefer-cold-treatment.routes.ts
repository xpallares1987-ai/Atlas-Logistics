/**
 * @file reefer-cold-treatment.routes.ts
 * @description Fastify routes for Autonomous Reefer Container Telemetry & Cold Treatment (CT / USDA APHIS) Compliance.
 * Endpoints for multi-probe telemetry auditing, statutory schedule lookup, and phytosanitary certificate export.
 * @module @atlas/modules/reefer/reefer-cold-treatment
 * @see {@link docs/adr/0063-autonomous-reefer-container-telemetry-and-cold-treatment-engine.md}
 */

import { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import {
  auditColdTreatmentCompliance,
  generatePhytosanitaryCertificate,
  ColdTreatmentAuditRequest,
  COLD_TREATMENT_SCHEDULES,
} from "../../scm/engines/reefer-cold-treatment.engine.js";
import {
  OPENAPI_RESULT_ENVELOPE_SCHEMA,
  buildErrorResponses,
} from "../../routes/openapi.schemas.js";
import { engineEvaluationService } from "../../services/engine-evaluation.service.js";

type PersistedColdTreatmentBody = ColdTreatmentAuditRequest & {
  shipmentId?: string;
  dryRun?: boolean;
};

export default async function reeferColdTreatmentRoutes(
  fastify: FastifyInstance,
): Promise<void> {
  /**
   * GET /api/reefer/cold-treatment/schedules
   * Returns statutory cold treatment schedules and temperature thresholds (USDA, EU, GACC).
   */
  fastify.get(
    "/schedules",
    {
      schema: {
        summary: "List statutory cold treatment schedules",
        description:
          "Returns statutory phytosanitary cold treatment schedules and temperature/duration parameters.",
        tags: ["Reefer", "Cold Chain", "Phytosanitary", "USDA"],
        response: {
          200: OPENAPI_RESULT_ENVELOPE_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    async (_request: FastifyRequest, reply: FastifyReply) => {
      return reply.code(200).send({
        success: true,
        schedules: COLD_TREATMENT_SCHEDULES,
      });
    },
  );

  /**
   * POST /api/reefer/cold-treatment/audit
   * Evaluates continuous reefer telemetry logs against statutory cold treatment protocol.
   */
  fastify.post(
    "/audit",
    {
      schema: {
        summary: "Audit reefer telemetry against a cold treatment protocol",
        description:
          "Audits reefer telemetry against USDA/EU statutory cold treatment protocol.",
        tags: ["Reefer", "Cold Chain", "Audit"],
        response: {
          200: OPENAPI_RESULT_ENVELOPE_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    async (
      request: FastifyRequest<{ Body: PersistedColdTreatmentBody }>,
      reply: FastifyReply,
    ) => {
      const {
        shipmentId,
        dryRun,
        containerNo,
        scheduleCode,
        treatmentStartDateIso,
        calibrations,
        telemetryLogs,
      } = request.body;

      if (
        !containerNo ||
        !scheduleCode ||
        !treatmentStartDateIso ||
        !calibrations ||
        !telemetryLogs
      ) {
        return reply.code(400).send({
          success: false,
          error:
            "Missing mandatory fields: containerNo, scheduleCode, treatmentStartDateIso, calibrations, or telemetryLogs.",
        });
      }

      const result = auditColdTreatmentCompliance(request.body);
      const persistence = await engineEvaluationService.tryRecordEvaluation({
        shipmentId,
        dryRun,
        engineDomain: "REEFER_COLD_TREATMENT",
        engineAction: "audit",
        referenceCode: `${containerNo}:${scheduleCode}`,
        status: "EVALUATED",
        inputPayload: request.body as unknown as Record<string, unknown>,
        resultPayload: result as unknown as Record<string, unknown>,
      });
      return reply.code(200).send({
        success: true,
        data: result,
        _persistence: persistence,
      });
    },
  );

  /**
   * POST /api/reefer/cold-treatment/certificate
   * Generates a verifiable phytosanitary cold treatment completion certificate.
   */
  fastify.post(
    "/certificate",
    {
      schema: {
        summary: "Issue a phytosanitary cold treatment certificate",
        description:
          "Generates an immutable phytosanitary cold treatment completion certificate packet.",
        tags: ["Reefer", "Phytosanitary", "Certificate"],
        response: {
          200: OPENAPI_RESULT_ENVELOPE_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 422, 500]),
        },
      },
    },
    async (
      request: FastifyRequest<{ Body: PersistedColdTreatmentBody }>,
      reply: FastifyReply,
    ) => {
      const {
        shipmentId,
        dryRun,
        containerNo,
        scheduleCode,
        treatmentStartDateIso,
        calibrations,
        telemetryLogs,
      } = request.body;

      if (
        !containerNo ||
        !scheduleCode ||
        !treatmentStartDateIso ||
        !calibrations ||
        !telemetryLogs
      ) {
        return reply.code(400).send({
          success: false,
          error: "Missing mandatory fields for certificate issuance.",
        });
      }

      const audit = auditColdTreatmentCompliance(request.body);
      if (audit.status !== "SUCCESSFUL" || !audit.certificateEligible) {
        return reply.code(422).send({
          success: false,
          error: `Cannot issue certificate: Cold Treatment status is '${audit.status}'. ${audit.complianceNarrative}`,
          auditSummary: audit,
        });
      }

      const certificate = generatePhytosanitaryCertificate(audit);
      const persistence = await engineEvaluationService.tryRecordEvaluation({
        shipmentId,
        dryRun,
        engineDomain: "REEFER_COLD_TREATMENT",
        engineAction: "certificate",
        referenceCode: certificate.certificateId,
        status: "APPROVED",
        publishOutboxEvent: true,
        inputPayload: request.body as unknown as Record<string, unknown>,
        resultPayload: {
          certificate,
          auditSummary: audit,
        } as unknown as Record<string, unknown>,
      });
      return reply.code(200).send({
        success: true,
        certificate,
        auditSummary: audit,
        _persistence: persistence,
      });
    },
  );
}
