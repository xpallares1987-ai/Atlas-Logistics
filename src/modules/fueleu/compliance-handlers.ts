/**
 * @file compliance-handlers.ts
 * @description Handlers for FuelEU vessels, voyages, GHG/ETS calculators, THETIS-MRV XML, and BDN/certificate PDFs.
 * @module @atlas/api/modules/fueleu/compliance-handlers
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

import { FastifyRequest, FastifyReply } from "fastify";
import { refuseTenantBoundCaller } from "../../lib/tenancy/operator-only.js";
import { db } from "../../db/index.js";
import * as schema from "../../db/schema/index.js";
import { and, eq, desc, type SQL } from "drizzle-orm";
import {
  FuelEuCalculatorService,
  FuelConsumptionItem,
} from "./fueleu-calculator.service.js";
import { EtsMaritimeService, MaritimeScope } from "./ets-maritime.service.js";
import { ThetisMrvXmlService } from "./thetis-mrv-xml.service.js";
import { PDFService } from "../../services/pdf.service.js";
import { CarbonInsettingLedgerService } from "../carbon-insetting/carbon-insetting-ledger.service.js";
import { EtsGreenBafSettlementService } from "./ets-green-baf-settlement.service.js";
import { FuelEuPoolService } from "./fueleu-pool.service.js";
import { FuelEuFlexibilityService } from "./fueleu-flexibility.service.js";
import { UnionRegistrySurrenderService } from "./union-registry-surrender.service.js";
import {
  OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  OPENAPI_ID_PARAMS_SCHEMA,
  buildErrorResponses,
  getErrorMessage,
  openApiObject,
} from "../../routes/openapi.schemas.js";

export const handleCalculateFuelEu = async (
  request: FastifyRequest,
  reply: FastifyReply,
) => {
  const body = request.body as {
    reportingYear?: number;
    fuelConsumptions?: FuelConsumptionItem[];
    fuelCode?: string;
    consumedTonnes?: number;
    opsElectricityKwh?: number;
  };

  const reportingYear = body.reportingYear || new Date().getFullYear();
  let consumptions: FuelConsumptionItem[] = body.fuelConsumptions || [];

  if (
    consumptions.length === 0 &&
    body.fuelCode &&
    body.consumedTonnes !== undefined
  ) {
    consumptions = [
      {
        fuelCode: body.fuelCode,
        consumedTonnes: Number(body.consumedTonnes),
        lowerCalorificValueMjPerGram: 0.0199,
        wtwFactorGco2eqPerMj: 15.0,
      },
    ];
  }

  if (consumptions.length === 0) {
    return reply.status(400).send({ error: "Invalid calculation parameters" });
  }

  const ghgResult = FuelEuCalculatorService.calculateGhgIntensity(
    consumptions,
    body.opsElectricityKwh || 0,
  );

  const cbResult = FuelEuCalculatorService.calculateComplianceBalance(
    reportingYear,
    ghgResult.calculatedGhgIntensityGco2eqPerMj,
    ghgResult.totalEnergyConsumedMj,
  );

  return reply.send({
    success: true,
    ghgMetrics: ghgResult,
    complianceMetrics: cbResult,
  });
};

export const handleCalculateEts = async (
  request: FastifyRequest,
  reply: FastifyReply,
) => {
  const body = request.body as {
    co2EmissionsTonnes?: number;
    co2Tonnes?: number;
    ch4EmissionsTonnes?: number;
    ch4Tonnes?: number;
    n2oEmissionsTonnes?: number;
    n2oTonnes?: number;
    scope?: MaritimeScope;
    geographicScope?: MaritimeScope;
    euaPriceEurPerTonne?: number;
    euaPriceEur?: number;
    carriedTeus?: number;
    fueleuPenaltyEur?: number;
  };

  const co2 = body.co2EmissionsTonnes ?? body.co2Tonnes;
  const scope = body.scope ?? body.geographicScope;

  if (co2 === undefined || !scope) {
    return reply
      .status(400)
      .send({ error: "Invalid ETS calculation parameters" });
  }

  const etsResult = EtsMaritimeService.calculateEtsLiability({
    co2EmissionsTonnes: Number(co2),
    ch4EmissionsTonnes: Number(body.ch4EmissionsTonnes ?? body.ch4Tonnes ?? 0),
    n2oEmissionsTonnes: Number(body.n2oEmissionsTonnes ?? body.n2oTonnes ?? 0),
    scope: scope,
    euaPriceEurPerTonne: body.euaPriceEurPerTonne ?? body.euaPriceEur,
  });

  const greenBafResult = EtsMaritimeService.calculateGreenBaf({
    carriedTeus: Number(body.carriedTeus || 1),
    fueleuPenaltyOrFuelPremiumEur: Number(body.fueleuPenaltyEur || 0),
    etsFinancialLiabilityEur: etsResult.totalEtsFinancialLiabilityEur,
  });

  return reply.send({
    success: true,
    etsLiability: etsResult,
    greenBaf: greenBafResult,
  });
};

export const handleUpdateVoyageStatus = async (
  request: FastifyRequest,
  reply: FastifyReply,
) => {
  const { id } = request.params as { id: string };
  const body = request.body as {
    status: "PLANNED" | "UNDERWAY" | "COMPLETED_VERIFIED" | "AUDITED_THETIS";
    leadAuditorVerifier?: string;
  };

  await db
    .update(schema.marineVoyages)
    .set({
      status: body.status,
      leadAuditorVerifier:
        body.leadAuditorVerifier || "DNV Marine Lead Auditor",
      updatedAt: new Date().toISOString(),
    })
    .where(eq(schema.marineVoyages.id, id));

  return reply.send({ success: true, status: body.status });
};

export async function handleListFuels(
  _request: FastifyRequest,
  reply: FastifyReply,
) {
  const fuels = await db
    .select()
    .from(schema.marineFuels)
    .orderBy(schema.marineFuels.fuelCategory);
  return reply.send(fuels);
}

export async function handleListVessels(
  _request: FastifyRequest,
  reply: FastifyReply,
) {
  const vessels = await db
    .select()
    .from(schema.marineVessels)
    .orderBy(schema.marineVessels.vesselName);
  return reply.send(vessels);
}

export async function handleListVoyages(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const { vesselId, scope, limit, offset } = request.query as {
    vesselId?: string;
    scope?: string;
    limit?: string;
    offset?: string;
  };

  const conditions: SQL[] = [];
  if (vesselId && vesselId !== "ALL") {
    conditions.push(eq(schema.marineVoyages.vesselId, vesselId));
  }
  if (scope && scope !== "ALL") {
    const matchedScope = schema.marineVoyages.geographicScope.enumValues.find(
      (value) => value === scope,
    );
    if (!matchedScope) {
      return reply.send([]);
    }
    conditions.push(eq(schema.marineVoyages.geographicScope, matchedScope));
  }

  const safeLimit = Math.min(Math.max(Number(limit) || 200, 1), 500);
  const safeOffset = Math.max(Number(offset) || 0, 0);

  const voyages = await db
    .select()
    .from(schema.marineVoyages)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(schema.marineVoyages.departureDate))
    .limit(safeLimit)
    .offset(safeOffset);

  return reply.send(voyages);
}

export async function handleGetVoyageById(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const { id } = request.params as { id: string };

  const [voyage] = await db
    .select()
    .from(schema.marineVoyages)
    .where(eq(schema.marineVoyages.id, id));

  if (!voyage) {
    return reply.status(404).send({ error: "Voyage not found" });
  }

  const [vessel] = await db
    .select()
    .from(schema.marineVessels)
    .where(eq(schema.marineVessels.id, voyage.vesselId));

  const [fuel] = await db
    .select()
    .from(schema.marineFuels)
    .where(eq(schema.marineFuels.id, voyage.fuelId));

  return reply.send({
    ...voyage,
    vessel,
    fuel,
  });
}

export async function handleListAccounts(
  _request: FastifyRequest,
  reply: FastifyReply,
) {
  const accounts = await db
    .select()
    .from(schema.fuelEuComplianceAccounts)
    .orderBy(desc(schema.fuelEuComplianceAccounts.reportingYear));
  return reply.send(accounts);
}

export async function handleListPools(
  _request: FastifyRequest,
  reply: FastifyReply,
) {
  const pools = await db
    .select()
    .from(schema.fuelEuPools)
    .orderBy(desc(schema.fuelEuPools.reportingYear));
  return reply.send(pools);
}

export async function handleSimulatePool(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const body = request.body as {
    poolCode: string;
    vessels: {
      vesselId: string;
      vesselName: string;
      complianceBalanceGco2eq: number;
    }[];
  };

  if (!body.poolCode || !Array.isArray(body.vessels)) {
    return reply.status(400).send({ error: "Invalid pool simulation input" });
  }

  const poolResult = FuelEuCalculatorService.evaluatePoolBalance(
    body.poolCode,
    body.vessels,
  );

  return reply.send({
    success: true,
    poolResult,
  });
}

export async function handleGetVoyageThetisXml(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const { id } = request.params as { id: string };

  const [voyage] = await db
    .select()
    .from(schema.marineVoyages)
    .where(eq(schema.marineVoyages.id, id));

  if (!voyage) {
    return reply.status(404).send({ error: "Voyage not found" });
  }

  const [vessel] = await db
    .select()
    .from(schema.marineVessels)
    .where(eq(schema.marineVessels.id, voyage.vesselId));

  const [fuel] = await db
    .select()
    .from(schema.marineFuels)
    .where(eq(schema.marineFuels.id, voyage.fuelId));

  const xml = ThetisMrvXmlService.generateThetisVoyageXml({
    voyageReferenceNumber: voyage.voyageReferenceNumber,
    vesselImoNumber: vessel?.imoNumber || "0000000",
    vesselName: vessel?.vesselName || "Unknown Vessel",
    flagState: vessel?.flagState || "ES",
    grossTonnageGt: vessel?.grossTonnageGt || 5000,
    departurePortLocode: voyage.departurePortLocode,
    departurePortName: voyage.departurePortName,
    arrivalPortLocode: voyage.arrivalPortLocode,
    arrivalPortName: voyage.arrivalPortName,
    geographicScope: voyage.geographicScope,
    distanceNauticalMiles: voyage.distanceNauticalMiles,
    departureDate: voyage.departureDate,
    arrivalDate: voyage.arrivalDate,
    navigationHours: voyage.navigationHours,
    berthHours: voyage.berthHours,
    fuelCode: fuel?.fuelCode || "FOSSIL_VLSFO",
    fuelName: fuel?.fuelName || "VLSFO",
    fuelConsumedTonnes: voyage.fuelConsumedTonnes,
    opsElectricityConsumedKwh: voyage.opsElectricityConsumedKwh,
    totalEnergyConsumedMj: voyage.totalEnergyConsumedMj,
    calculatedGhgIntensityGco2eqPerMj: voyage.calculatedGhgIntensityGco2eqPerMj,
    co2EmissionsTonnes: voyage.co2EmissionsTonnes,
    ch4EmissionsTonnes: voyage.ch4EmissionsTonnes,
    n2oEmissionsTonnes: voyage.n2oEmissionsTonnes,
    totalGhgEmissionsScopeTco2eq: voyage.totalGhgEmissionsScopeTco2eq,
    etsApplicableScopeEmissionsTco2eq: voyage.etsApplicableScopeEmissionsTco2eq,
    carriedTeuCount: voyage.carriedTeuCount,
    leadAuditorVerifier: voyage.leadAuditorVerifier,
  });

  reply.header("Content-Type", "application/xml; charset=utf-8");
  reply.header(
    "Content-Disposition",
    `attachment; filename="THETIS-MRV-${voyage.voyageReferenceNumber}.xml"`,
  );
  return reply.send(xml);
}

export async function handleGetAccountCertificatePdf(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const { id } = request.params as { id: string };

  const [account] = await db
    .select()
    .from(schema.fuelEuComplianceAccounts)
    .where(eq(schema.fuelEuComplianceAccounts.id, id));

  if (!account) {
    return reply.status(404).send({ error: "Compliance account not found" });
  }

  const [vessel] = await db
    .select()
    .from(schema.marineVessels)
    .where(eq(schema.marineVessels.id, account.vesselId));

  let pool = null;
  if (account.poolId) {
    const [p] = await db
      .select()
      .from(schema.fuelEuPools)
      .where(eq(schema.fuelEuPools.id, account.poolId));
    pool = p;
  }

  const pdfBuffer = await PDFService.generateFuelEuComplianceCertificatePdf(
    account,
    vessel || {
      vesselName: "Unknown Vessel",
      imoNumber: "9811012",
      flagState: "ES",
      grossTonnageGt: 100000,
      mainEngineType: "TWO_STROKE_SLOW_SPEED_DIESEL",
      operatingShippingLine: "Atlas Mediterranean Line",
      docHolderCompany: "Atlas Maritime Shipmanagement",
      classificationSociety: "DNV",
      hasOpsConnectionInstalled: true,
    },
    pool,
  );

  reply.header("Content-Type", "application/pdf");
  reply.header(
    "Content-Disposition",
    `inline; filename="FuelEU-Compliance-Certificate-${account.reportingYear}.pdf"`,
  );
  return reply.send(pdfBuffer);
}

export async function handleGetVoyageBdnPdf(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const { id } = request.params as { id: string };

  const [voyage] = await db
    .select()
    .from(schema.marineVoyages)
    .where(eq(schema.marineVoyages.id, id));

  if (!voyage) {
    return reply.status(404).send({ error: "Voyage not found" });
  }

  const [vessel] = await db
    .select()
    .from(schema.marineVessels)
    .where(eq(schema.marineVessels.id, voyage.vesselId));

  const [fuel] = await db
    .select()
    .from(schema.marineFuels)
    .where(eq(schema.marineFuels.id, voyage.fuelId));

  const pdfBuffer = await PDFService.generateBunkerDeliveryNoteAuditPdf(
    voyage,
    vessel || {
      vesselName: "Atlas Mediterranean",
      imoNumber: "9811012",
    },
    fuel || {
      fuelName: "VLSFO",
      fuelCode: "FOSSIL_VLSFO",
      fuelCategory: "FOSSIL_LIQUID",
      lowerCalorificValueMjPerGram: 0.041,
      totalWtwFactorGco2eqPerMj: 91.16,
    },
  );

  reply.header("Content-Type", "application/pdf");
  reply.header(
    "Content-Disposition",
    `inline; filename="BDN-Audit-Report-${voyage.voyageReferenceNumber}.pdf"`,
  );
  return reply.send(pdfBuffer);
}
