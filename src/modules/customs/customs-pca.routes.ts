/**
 * @file customs-pca.routes.ts
 * @description Fastify REST API routes for Autonomous Customs Post-Clearance Audit (PCA), Prior Disclosure & Statutory Penalty Mitigation Engine.
 * Conforms to US CBP 19 U.S.C. § 1592 / § 1484 (Reasonable Care) and EU UCC Art. 42.
 * @module @atlas/api/modules/customs/customs-pca-routes
 * @see {@link docs/adr/0059-autonomous-customs-post-clearance-audit-and-penalty-mitigation-engine.md}
 */

import { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import {
  runPostClearanceAudit,
  generatePriorDisclosurePackage,
  type CustomsDeclarationEntry,
  type StatutoryJurisdiction,
  DEFAULT_ANNUAL_INTEREST_RATE,
} from "../../scm/engines/customs-pca-penalty-mitigation.engine.js";
import {
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  buildErrorResponses,
  getErrorMessage,
} from "../../routes/openapi.schemas.js";
import { engineEvaluationService } from "../../services/engine-evaluation.service.js";

const PCA_TAG = [
  "Customs Post-Clearance Audit (PCA) & Statutory Penalty Mitigation",
];

// ============================================================================
// 1. ZOD SCHEMAS FOR ROUTE VALIDATION
// ============================================================================

const CustomsDeclarationEntrySchema = z.object({
  entryId: z.string().min(1),
  entryDate: z.string().min(8),
  importerOfRecord: z.string().min(1),
  declarant: z.string().min(1),
  declaredHtsCode: z.string().min(4),
  auditHtsCode: z.string().min(4).optional(),
  enteredCustomsValue: z.number().nonnegative(),
  assistsOrRoyaltiesOmitted: z.number().nonnegative().optional(),
  declaredDutyRate: z.number().nonnegative(),
  auditDutyRate: z.number().nonnegative().optional(),
  declaredOriginCountry: z.string().min(2),
  auditOriginCountry: z.string().min(2).optional(),
  preferentialOriginClaimed: z.boolean(),
  preferentialOriginValid: z.boolean().optional(),
  adCvdApplicable: z.boolean().optional(),
  adCvdRate: z.number().nonnegative().optional(),
  freightInsuranceDeductionsOmitted: z.number().nonnegative().optional(),
});

const PcaAuditRequestSchema = z.object({
  shipmentId: z.string().optional(),
  dryRun: z.boolean().optional(),
  entries: z.array(CustomsDeclarationEntrySchema).min(1),
  jurisdiction: z.enum(["US_CBP", "EU_UCC"]).default("US_CBP"),
  annualInterestRate: z
    .number()
    .positive()
    .default(DEFAULT_ANNUAL_INTEREST_RATE),
});

const PriorDisclosureRequestSchema = z.object({
  shipmentId: z.string().optional(),
  dryRun: z.boolean().optional(),
  entries: z.array(CustomsDeclarationEntrySchema).min(1),
  jurisdiction: z.enum(["US_CBP", "EU_UCC"]).default("US_CBP"),
  annualInterestRate: z
    .number()
    .positive()
    .default(DEFAULT_ANNUAL_INTEREST_RATE),
  importerName: z.string().default("Atlas Logistics Global Trade Services LLC"),
});

// ============================================================================
// 2. FASTIFY PLUGIN & ROUTE HANDLERS
// ============================================================================

export const customsPcaRoutes: FastifyPluginAsync = async (fastify) => {
  // 1. Run Post-Clearance Audit across customs entries
  fastify.post(
    "/audit",
    {
      schema: {
        description:
          "Executes an autonomous post-clearance audit across customs declaration entries, detecting tariff misclassification, WTO valuation assist omissions, invalid origin claims, and AD/CVD liabilities.",
        tags: PCA_TAG,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const parsed = PcaAuditRequestSchema.safeParse(request.body);
        if (!parsed.success) {
          return reply.code(400).send({
            error: "Invalid PCA audit payload",
            details: parsed.error.issues,
          });
        }

        const {
          shipmentId,
          dryRun,
          entries,
          jurisdiction,
          annualInterestRate,
        } = parsed.data;
        const report = runPostClearanceAudit(
          entries as CustomsDeclarationEntry[],
          jurisdiction as StatutoryJurisdiction,
          annualInterestRate,
        );

        const persistence = await engineEvaluationService.tryRecordEvaluation({
          shipmentId,
          dryRun,
          engineDomain: "CUSTOMS_PCA",
          engineAction: "audit",
          referenceCode: report.auditId,
          status:
            report.entriesWithDiscrepancies > 0 ? "DISPUTED" : "EVALUATED",
          inputPayload: parsed.data as unknown as Record<string, unknown>,
          resultPayload: report as unknown as Record<string, unknown>,
        });

        return reply.code(200).send({
          success: true,
          report,
          _persistence: persistence,
        });
      } catch (err) {
        fastify.log.error(err, "Failed to run customs post-clearance audit");
        return reply.code(500).send({
          error: "Internal server error during customs post-clearance audit",
          details: getErrorMessage(err),
        });
      }
    },
  );

  // 2. Generate Prior Disclosure Filing Package & Statutory Mitigation Savings
  fastify.post(
    "/prior-disclosure",
    {
      schema: {
        description:
          "Generates a formal Prior Disclosure filing package pursuant to 19 U.S.C. § 1592(c)(4) or EU UCC Art. 42, calculating statutory penalty savings and corrective journal allocations.",
        tags: PCA_TAG,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const parsed = PriorDisclosureRequestSchema.safeParse(request.body);
        if (!parsed.success) {
          return reply.code(400).send({
            error: "Invalid prior disclosure request payload",
            details: parsed.error.issues,
          });
        }

        const {
          shipmentId,
          dryRun,
          entries,
          jurisdiction,
          annualInterestRate,
          importerName,
        } = parsed.data;
        const auditReport = runPostClearanceAudit(
          entries as CustomsDeclarationEntry[],
          jurisdiction as StatutoryJurisdiction,
          annualInterestRate,
        );

        const pdPackage = generatePriorDisclosurePackage(
          auditReport,
          importerName,
        );

        const persistence = await engineEvaluationService.tryRecordEvaluation({
          shipmentId,
          dryRun,
          engineDomain: "CUSTOMS_PCA",
          engineAction: "prior-disclosure",
          referenceCode: pdPackage.packageId,
          status: "DRAFT_DOSSIER",
          inputPayload: parsed.data as unknown as Record<string, unknown>,
          resultPayload: {
            auditReport,
            priorDisclosurePackage: pdPackage,
          } as unknown as Record<string, unknown>,
          publishOutboxEvent: true,
        });

        return reply.code(200).send({
          success: true,
          auditReport,
          priorDisclosurePackage: pdPackage,
          _persistence: persistence,
        });
      } catch (err) {
        fastify.log.error(err, "Failed to generate prior disclosure package");
        return reply.code(500).send({
          error: "Internal server error during prior disclosure generation",
          details: getErrorMessage(err),
        });
      }
    },
  );

  // 3. Get Statutory Reference Standards & Default Interest Rates
  fastify.get(
    "/rules",
    {
      schema: {
        description:
          "Retrieves active statutory customs audit rules, culpability standards (Negligence, Gross Negligence, Fraud), and IRS § 6621 interest rates.",
        tags: PCA_TAG,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([500]),
        },
      },
    },
    async (_request, reply) => {
      try {
        return reply.code(200).send({
          statutoryFrameworks: [
            {
              jurisdiction: "US_CBP",
              statutes: [
                "19 U.S.C. § 1592",
                "19 U.S.C. § 1484 (Reasonable Care)",
                "19 U.S.C. § 1592(c)(4) (Prior Disclosure)",
              ],
              penalties: {
                negligence: "Lesser of domestic value or 2x lawful duty loss",
                grossNegligence:
                  "Lesser of domestic value or 4x lawful duty loss",
                fraud: "Up to 100% of entered/domestic merchandise value",
                priorDisclosureNegligence:
                  "Statutory interest only on lawful duty shortfall",
                priorDisclosureGrossNegligence:
                  "Statutory interest only on lawful duty shortfall",
              },
              currentAnnualInterestRate: DEFAULT_ANNUAL_INTEREST_RATE,
            },
            {
              jurisdiction: "EU_UCC",
              statutes: [
                "EU UCC Art. 42",
                "EU UCC Art. 71 (Valuation Assists)",
                "EU UCC Art. 64 (Rules of Origin)",
              ],
              penalties: {
                standard:
                  "Administrative fines up to 2x customs debt plus commercial default interest",
                spontaneousDisclosure:
                  "Commercial interest plus reduced 10% administrative surcharge",
              },
              currentAnnualInterestRate: DEFAULT_ANNUAL_INTEREST_RATE,
            },
          ],
        });
      } catch (err) {
        fastify.log.error(err, "Failed to retrieve PCA statutory rules");
        return reply.code(500).send({
          error: "Internal server error retrieving PCA statutory rules",
          details: getErrorMessage(err),
        });
      }
    },
  );
};
