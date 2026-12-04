/**
 * @file cold-chain.routes.ts
 * @description Fastify routes for Pharmaceutical Cold Chain GDP compliance, Mean Kinetic Temperature (MKT) Arrhenius evaluation, dry-ice sublimation and reefer power physics simulators, Responsible Person release sign-off, and GDP certificate PDFs.
 * @module @atlas/api/modules/cold-chain/routes
 */

import { domainEventBus } from "../../lib/events/domain-event-bus.js";
import { FastifyPluginAsync } from "fastify";
import { db } from "../../db/index.js";
import {
  coldChainProfiles,
  coldChainShipments,
  temperatureReadings,
  cargoClaims,
} from "../../db/schema/index.js";
import { and, eq, desc } from "drizzle-orm";
import { scopeToTenantShipments } from "../../lib/tenancy/tenant-guard.js";
import {
  MktCalculatorService,
  MktEvaluationInput,
} from "./mkt-calculator.service.js";
import {
  ThermalPhysicsService,
  DryIceSimulationInput,
  ReeferPowerSimulationInput,
} from "./thermal-physics.service.js";
import {
  ColdChainExcursionEngine,
  ColdChainProfileCode,
  DataloggerReading,
} from "../../scm/engines/cold-chain-excursion.engine.js";
import { PDFService } from "../../services/pdf.service.js";
import {
  OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  OPENAPI_ID_PARAMS_SCHEMA,
  buildErrorResponses,
  getErrorMessage,
  openApiObject,
} from "../../routes/openapi.schemas.js";

// ============================================================================
// 1. FASTIFY ROUTE PLUGIN REGISTRATION
// ============================================================================

const COLD_CHAIN_TAG = ["Cold Chain & Pharma GDP"] as const;

export const coldChainRoutes: FastifyPluginAsync = async (fastify) => {
  // Authentication hook (parent app.ts authMiddleware already enforces authentication)
  fastify.addHook("onRequest", async (req) => {
    try {
      if (req.headers.authorization) {
        await req.jwtVerify();
      }
    } catch {
      // Allow gracefully if parent authMiddleware validated or for dev/test
    }
  });

  // 1. GET /api/cold-chain/profiles
  fastify.get(
    "/profiles",
    {
      schema: {
        tags: [...COLD_CHAIN_TAG],
        summary:
          "List GDP temperature stability profiles and excursion thresholds",
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (req, reply) => {
      try {
        const profiles = await db.select().from(coldChainProfiles);
        return reply.send(profiles);
      } catch (err: unknown) {
        req.log.error(err);
        return reply.status(500).send({
          error: "Database error",
          message: getErrorMessage(err),
        });
      }
    },
  );

  // 2. GET /api/cold-chain/shipments
  fastify.get(
    "/shipments",
    {
      schema: {
        tags: [...COLD_CHAIN_TAG],
        summary:
          "List cold-chain shipments with profile, GDP verdict, and text filters",
        querystring: openApiObject({
          profileId: { type: "string" },
          verdict: { type: "string" },
          q: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (req, reply) => {
      const { profileId, verdict, q } = req.query as {
        profileId?: string;
        verdict?: string;
        q?: string;
      };

      try {
        const shipmentsList = await db
          .select()
          .from(coldChainShipments)
          // Cold-chain records inherit their tenant from their shipment.
          .where(scopeToTenantShipments(coldChainShipments.shipmentId))
          .orderBy(desc(coldChainShipments.createdAt));

        let filtered = shipmentsList;
        if (profileId && profileId !== "ALL") {
          filtered = filtered.filter((s) => s.profileId === profileId);
        }
        if (verdict && verdict !== "ALL") {
          filtered = filtered.filter((s) => s.gdpReleaseVerdict === verdict);
        }
        if (q) {
          const query = q.toLowerCase();
          filtered = filtered.filter(
            (s) =>
              s.trackingNumber.toLowerCase().includes(query) ||
              s.batchNumber.toLowerCase().includes(query) ||
              s.productDescription.toLowerCase().includes(query) ||
              s.loggerSerialNumber.toLowerCase().includes(query),
          );
        }

        return reply.send(filtered);
      } catch (err: unknown) {
        req.log.error(err);
        return reply.status(500).send({
          error: "Database error",
          message: getErrorMessage(err),
        });
      }
    },
  );

  // 3. GET /api/cold-chain/shipments/:id
  fastify.get(
    "/shipments/:id",
    {
      schema: {
        tags: [...COLD_CHAIN_TAG],
        summary:
          "Retrieve cold-chain shipment details with thermal profile and IoT logger readings",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    async (req, reply) => {
      const { id } = req.params as { id: string };

      try {
        const shipment = await db
          .select()
          .from(coldChainShipments)
          .where(
            and(
              eq(coldChainShipments.id, id),
              scopeToTenantShipments(coldChainShipments.shipmentId),
            ),
          )
          .get();

        if (!shipment) {
          return reply
            .status(404)
            .send({ error: "Cold chain shipment not found" });
        }

        const profile = await db
          .select()
          .from(coldChainProfiles)
          .where(eq(coldChainProfiles.id, shipment.profileId))
          .get();

        const readings = await db
          .select()
          .from(temperatureReadings)
          .where(eq(temperatureReadings.coldChainShipmentId, id))
          .orderBy(desc(temperatureReadings.recordedAt));

        return reply.send({
          ...shipment,
          profile,
          readings,
        });
      } catch (err: unknown) {
        req.log.error(err);
        return reply.status(500).send({
          error: "Database error",
          message: getErrorMessage(err),
        });
      }
    },
  );

  // 4. POST /api/cold-chain/calculate-mkt
  fastify.post(
    "/calculate-mkt",
    {
      schema: {
        tags: [...COLD_CHAIN_TAG],
        summary:
          "Calculate Mean Kinetic Temperature (MKT) and detect GDP thermal excursions",
        body: openApiObject({
          readings: { type: "array", items: OPENAPI_FLEXIBLE_OBJECT_SCHEMA },
          minAllowedCelsius: { type: "number" },
          maxAllowedCelsius: { type: "number" },
          maxAllowedMktCelsius: { type: "number" },
          activationEnergyKjPerMol: { type: "number" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (req, reply) => {
      const input = req.body as MktEvaluationInput;

      if (!input || !Array.isArray(input.readings)) {
        return reply.status(400).send({ error: "Readings array is required" });
      }

      const evaluation = MktCalculatorService.evaluateShipment(input);
      if (!evaluation.isCompliant || evaluation.excursionCount > 0) {
        void domainEventBus.publish(
          "cold-chain:excursion-detected",
          "cold_chain_eval",
          {
            shipmentId: "direct_evaluation",
            sensorId: "temp_probe_eval",
            temperatureCelsius: evaluation.maxRecordedCelsius,
            thresholdMaxCelsius: input.maxAllowedCelsius,
            durationMinutes: evaluation.totalExcursionMinutes || 0,
            meanKineticTempCelsius: evaluation.mktCelsius,
          },
        );
      }
      return reply.send({
        success: true,
        evaluation,
      });
    },
  );

  // 5. POST /api/cold-chain/simulate-dry-ice
  fastify.post(
    "/simulate-dry-ice",
    {
      schema: {
        tags: [...COLD_CHAIN_TAG],
        summary:
          "Simulate CO2 dry-ice sublimation holdover time for cryogenic cargo",
        body: openApiObject({
          currentWeightKg: { type: "number" },
          sublimationRateKgPerHour: { type: "number" },
          ambientTempCelsius: { type: "number" },
          minimumSafetyWeightKg: { type: "number" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (req, reply) => {
      const input = req.body as DryIceSimulationInput;

      if (!input || input.currentWeightKg === undefined) {
        return reply.status(400).send({ error: "currentWeightKg is required" });
      }

      const result = ThermalPhysicsService.calculateDryIceHoldover(input);
      return reply.send({
        success: true,
        result,
      });
    },
  );

  // 6. POST /api/cold-chain/simulate-reefer-power
  fastify.post(
    "/simulate-reefer-power",
    {
      schema: {
        tags: [...COLD_CHAIN_TAG],
        summary:
          "Simulate reefer container electrical power draw and genset fuel consumption",
        body: openApiObject({
          ambientTempCelsius: { type: "number" },
          setpointCelsius: { type: "number" },
          transitHours: { type: "number" },
          containerSize: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (req, reply) => {
      const input = req.body as ReeferPowerSimulationInput;

      if (
        !input ||
        input.ambientTempCelsius === undefined ||
        input.setpointCelsius === undefined ||
        input.transitHours === undefined
      ) {
        return reply.status(400).send({ error: "Missing required parameters" });
      }

      const result = ThermalPhysicsService.calculateReeferPowerAndFuel(input);
      return reply.send({
        success: true,
        result,
      });
    },
  );

  // 7. POST /api/cold-chain/shipments/:id/release
  fastify.post(
    "/shipments/:id/release",
    {
      schema: {
        tags: [...COLD_CHAIN_TAG],
        summary:
          "Record GDP Responsible Person quality release sign-off verdict",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        body: openApiObject({
          gdpReleaseVerdict: {
            type: "string",
            enum: [
              "RELEASED_FOR_DISTRIBUTION",
              "QUARANTINE_INVESTIGATION",
              "REJECTED_DISPOSAL",
            ],
          },
          responsiblePersonName: { type: "string" },
          qualityAuditNotes: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const { gdpReleaseVerdict, responsiblePersonName, qualityAuditNotes } =
        (req.body ?? {}) as {
          gdpReleaseVerdict?:
            | "RELEASED_FOR_DISTRIBUTION"
            | "QUARANTINE_INVESTIGATION"
            | "REJECTED_DISPOSAL";
          responsiblePersonName?: string;
          qualityAuditNotes?: string;
        };

      if (!gdpReleaseVerdict || !responsiblePersonName) {
        return reply
          .status(400)
          .send({ error: "Verdict and Responsible Person name are required" });
      }

      try {
        const shipment = await db
          .select()
          .from(coldChainShipments)
          .where(
            and(
              eq(coldChainShipments.id, id),
              scopeToTenantShipments(coldChainShipments.shipmentId),
            ),
          )
          .get();

        if (!shipment) {
          return reply.status(404).send({ error: "Shipment not found" });
        }

        await db
          .update(coldChainShipments)
          .set({
            gdpReleaseVerdict,
            responsiblePersonName,
            qualityAuditNotes: qualityAuditNotes || shipment.qualityAuditNotes,
            updatedAt: new Date().toISOString(),
          })
          .where(eq(coldChainShipments.id, id));

        return reply.send({
          success: true,
          message: `Shipment ${shipment.trackingNumber} successfully updated to verdict: ${gdpReleaseVerdict}`,
        });
      } catch (err: unknown) {
        req.log.error(err);
        return reply.status(500).send({
          error: "Database error",
          message: getErrorMessage(err),
        });
      }
    },
  );

  // 8. GET /api/cold-chain/shipments/:id/certificate-pdf
  fastify.get(
    "/shipments/:id/certificate-pdf",
    {
      schema: {
        tags: [...COLD_CHAIN_TAG],
        summary:
          "Generate and stream Pharma GDP Thermal Release Certificate PDF",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    async (req, reply) => {
      const { id } = req.params as { id: string };

      try {
        const shipment = await db
          .select()
          .from(coldChainShipments)
          .where(
            and(
              eq(coldChainShipments.id, id),
              scopeToTenantShipments(coldChainShipments.shipmentId),
            ),
          )
          .get();

        if (!shipment) {
          return reply.status(404).send({ error: "Shipment not found" });
        }

        const profile = await db
          .select()
          .from(coldChainProfiles)
          .where(eq(coldChainProfiles.id, shipment.profileId))
          .get();

        const readings = await db
          .select()
          .from(temperatureReadings)
          .where(eq(temperatureReadings.coldChainShipmentId, id))
          .orderBy(desc(temperatureReadings.recordedAt));

        const pdfBuffer = await PDFService.generateGdpReleaseCertificate(
          shipment,
          readings,
          profile,
        );

        return reply
          .header("Content-Type", "application/pdf")
          .header(
            "Content-Disposition",
            `inline; filename="Pharma_GDP_Certificate_${shipment.trackingNumber}.pdf"`,
          )
          .send(pdfBuffer);
      } catch (err: unknown) {
        req.log.error(err);
        return reply.status(500).send({
          error: "PDF Generation Error",
          message: getErrorMessage(err),
        });
      }
    },
  );

  // 9. POST /api/cold-chain/telemetry/ingest
  // Sovereign batch ingestion of IoT datalogger readings (EN 12830 / Sensitech / Elpro)
  fastify.post(
    "/telemetry/ingest",
    {
      schema: {
        tags: [...COLD_CHAIN_TAG],
        summary:
          "Ingest batch datalogger telemetry probe readings and recompute MKT / excursion",
        body: openApiObject({
          coldChainShipmentId: { type: "string" },
          readings: {
            type: "array",
            items: {
              type: "object",
              properties: {
                recordedAt: { type: "string" },
                celsius: { type: "number" },
                ambientCelsius: { type: "number" },
                relativeHumidityPct: { type: "number" },
                powerSupplyMode: { type: "string" },
              },
              required: ["recordedAt", "celsius"],
            },
          },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 404, 500]),
        },
      },
    },
    async (req, reply) => {
      const { coldChainShipmentId, readings } = req.body as {
        coldChainShipmentId: string;
        readings: Array<{
          recordedAt: string;
          celsius: number;
          ambientCelsius?: number;
          relativeHumidityPct?: number;
          powerSupplyMode?:
            "GENSET_DIESEL" | "MAINS_ELECTRIC" | "BATTERY_PASSIVE";
        }>;
      };

      if (
        !coldChainShipmentId ||
        !Array.isArray(readings) ||
        readings.length === 0
      ) {
        return reply
          .status(400)
          .send({ error: "Missing coldChainShipmentId or readings array" });
      }

      try {
        const shipment = await db
          .select()
          .from(coldChainShipments)
          .where(
            and(
              eq(coldChainShipments.id, coldChainShipmentId),
              scopeToTenantShipments(coldChainShipments.shipmentId),
            ),
          )
          .get();

        if (!shipment) {
          return reply
            .status(404)
            .send({ error: "Cold chain shipment not found" });
        }

        const profile = await db
          .select()
          .from(coldChainProfiles)
          .where(eq(coldChainProfiles.id, shipment.profileId))
          .get();

        // 1. Persist telemetry readings
        const rowsToInsert = readings.map((r) => {
          const isExcursion = profile
            ? r.celsius < profile.minTempCelsius ||
              r.celsius > profile.maxTempCelsius
            : false;
          return {
            id: `temp_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
            coldChainShipmentId,
            recordedAt: r.recordedAt,
            probeTemperatureCelsius: r.celsius,
            ambientTemperatureCelsius: r.ambientCelsius ?? null,
            relativeHumidityPct: r.relativeHumidityPct ?? null,
            isExcursion,
            powerSupplyMode: r.powerSupplyMode ?? "BATTERY_PASSIVE",
          };
        });

        await db.insert(temperatureReadings).values(rowsToInsert);

        // 2. Fetch all historical readings for comprehensive Arrhenius analysis
        const allReadings = await db
          .select()
          .from(temperatureReadings)
          .where(
            eq(temperatureReadings.coldChainShipmentId, coldChainShipmentId),
          )
          .orderBy(desc(temperatureReadings.recordedAt));

        const seriesForEngine: DataloggerReading[] = allReadings.map((r) => ({
          celsius: r.probeTemperatureCelsius,
          recordedAt: r.recordedAt,
          ambientCelsius: r.ambientTemperatureCelsius ?? undefined,
          relativeHumidityPct: r.relativeHumidityPct ?? undefined,
        }));

        const profileCode = (profile?.code ||
          "PHARMA_COLD_2_8") as ColdChainProfileCode;
        const analysis = ColdChainExcursionEngine.evaluateDataloggerSeries(
          profileCode,
          seriesForEngine,
        );

        // 3. Update shipment metrics
        await db
          .update(coldChainShipments)
          .set({
            mktCalculatedCelsius: analysis.mktCelsius,
            excursionDurationMinutes: analysis.cumulativeExcursionMinutes,
            excursionStatus: analysis.excursionStatus,
            gdpReleaseVerdict: analysis.gdpVerdict,
            qualityAuditNotes: analysis.auditNotes,
            updatedAt: new Date().toISOString(),
          })
          .where(eq(coldChainShipments.id, coldChainShipmentId));

        return reply.send({
          success: true,
          ingestedCount: readings.length,
          totalReadings: allReadings.length,
          analysis,
        });
      } catch (err: unknown) {
        req.log.error(err);
        return reply.status(500).send({
          error: "Ingestion error",
          message: getErrorMessage(err),
        });
      }
    },
  );

  // 10. POST /api/cold-chain/shipments/:id/auto-claim
  // Synthesizes and files a sovereign cargo insurance claim on thermal rupture
  fastify.post(
    "/shipments/:id/auto-claim",
    {
      schema: {
        tags: [...COLD_CHAIN_TAG],
        summary:
          "Evaluate thermal breach and automatically file cargo damage insurance claim",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        body: openApiObject({
          commercialValueEur: { type: "number" },
          grossWeightKg: { type: "number" },
          transportMode: { type: "string" },
          transportDocNumber: { type: "string" },
          carrierName: { type: "string" },
          deductibleEur: { type: "number" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 404, 500]),
        },
      },
    },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const body = (req.body || {}) as {
        commercialValueEur?: number;
        grossWeightKg?: number;
        transportMode?: "OCEAN" | "AIR" | "ROAD" | "RAIL" | "MULTIMODAL";
        transportDocNumber?: string;
        carrierName?: string;
        deductibleEur?: number;
      };

      try {
        const shipment = await db
          .select()
          .from(coldChainShipments)
          .where(
            and(
              eq(coldChainShipments.id, id),
              scopeToTenantShipments(coldChainShipments.shipmentId),
            ),
          )
          .get();

        if (!shipment) {
          return reply
            .status(404)
            .send({ error: "Cold chain shipment not found" });
        }

        const profile = await db
          .select()
          .from(coldChainProfiles)
          .where(eq(coldChainProfiles.id, shipment.profileId))
          .get();

        const readings = await db
          .select()
          .from(temperatureReadings)
          .where(eq(temperatureReadings.coldChainShipmentId, id));

        const seriesForEngine: DataloggerReading[] = readings.map((r) => ({
          celsius: r.probeTemperatureCelsius,
          recordedAt: r.recordedAt,
        }));

        const profileCode = (profile?.code ||
          "PHARMA_COLD_2_8") as ColdChainProfileCode;
        const analysis = ColdChainExcursionEngine.evaluateDataloggerSeries(
          profileCode,
          seriesForEngine,
        );

        const claimDossier = ColdChainExcursionEngine.evaluateCargoClaim({
          shipmentId: shipment.id,
          trackingNumber: shipment.trackingNumber,
          batchNumber: shipment.batchNumber,
          productDescription: shipment.productDescription,
          carrierName: body.carrierName || "Atlas Designated Carrier",
          transportMode: body.transportMode || "AIR",
          transportDocNumber:
            body.transportDocNumber || shipment.trackingNumber,
          grossWeightKg: body.grossWeightKg ?? 500,
          commercialValueEur: body.commercialValueEur ?? 150000,
          deductibleEur: body.deductibleEur ?? 500,
          excursion: analysis,
        });

        if (!claimDossier.shouldFileClaim) {
          return reply.send({
            claimFiled: false,
            message:
              "No critical excursion detected. Shipment does not meet insurance loss threshold.",
            analysis,
          });
        }

        // Persist into cargo_claims table
        const claimId = `clm_cc_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
        await db.insert(cargoClaims).values({
          id: claimId,
          claimNumber: claimDossier.claimNumber,
          shipmentId: shipment.shipmentId || shipment.id,
          transportDocNumber:
            body.transportDocNumber || shipment.trackingNumber,
          transportMode: body.transportMode || "AIR",
          governingConvention: claimDossier.governingConvention,
          incidentType: "TEMPERATURE_EXCURSION",
          incidentDate: new Date(),
          noticeDate: new Date(),
          claimantName:
            shipment.responsiblePersonName || "Atlas GDP Operations",
          carrierName: body.carrierName || "Atlas Logistics Partner",
          packagesDamaged: 1,
          damagedWeightKg: body.grossWeightKg ?? 500,
          claimedAmount: claimDossier.claimedAmountEur,
          claimedCurrency: "EUR",
          statutorySdrRate: claimDossier.statutorySdrPerKg,
          statutoryLimitEur: claimDossier.statutoryLimitEur,
          insuranceInsuredValue: body.commercialValueEur ?? 150000,
          insurancePolicyDeductible: body.deductibleEur ?? 500,
          insurancePayoutAmount: claimDossier.insurancePayoutAmountEur,
          status: "OPEN",
          protestIssued: true,
          incidentDescription: claimDossier.incidentDescription,
          surveyorData: claimDossier.surveyorDossier,
          recoveryNotes: `Automated claim triggered by Sovereign Cold Chain Telemetry Engine. MKT: ${analysis.mktCelsius}°C, cumulative excursion: ${analysis.cumulativeExcursionMinutes} min.`,
        });

        // Publish outbox event
        void domainEventBus.publish("cold-chain:excursion-detected", claimId, {
          shipmentId: shipment.id,
          sensorId: shipment.loggerSerialNumber || "datalogger_iot",
          temperatureCelsius: analysis.maxTempCelsius,
          thresholdMaxCelsius: profile?.maxTempCelsius ?? 8.0,
          durationMinutes: analysis.cumulativeExcursionMinutes,
          meanKineticTempCelsius: analysis.mktCelsius,
        });

        return reply.send({
          claimFiled: true,
          claimId,
          claimNumber: claimDossier.claimNumber,
          dossier: claimDossier,
          analysis,
        });
      } catch (err: unknown) {
        req.log.error(err);
        return reply.status(500).send({
          error: "Auto-claim filing error",
          message: getErrorMessage(err),
        });
      }
    },
  );
};
