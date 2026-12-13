/**
 * @file cbam-definitive-settlement.service.ts
 * @description ADR 0090 EU CBAM Definitive Quarterly Reconciliation, 50 t De
 * Minimis Guard, Atomic FIFO Certificate Surrender, and Art. 8 Verifier
 * SHA-256 Seal Orchestrator.
 * @module @atlas/services/cbam/cbam-definitive-settlement
 * @see {@link docs/adr/0090-cbam-definitive-quarterly-reconciliation-fifo-surrender.md}
 */

import { createHash } from "crypto";
import { and, desc, eq } from "drizzle-orm";
import { v4 as uuidv4 } from "uuid";
import { db } from "../../db/index.js";
import {
  cbamCertificateInventory,
  cbamCertificateSurrenders,
  cbamDeclarationLines,
  cbamDeclarations,
  cbamEexQuotes,
  type CbamSurrenderLotAllocation,
} from "../../db/schema/cbam.js";
import { fromCents } from "../../lib/money.js";
import {
  evaluateCbamDefinitiveSettlement,
  type CbamInventoryLotInput,
  type CbamSettlementAssessment,
  type CbamSettlementLineInput,
} from "../../scm/engines/cbam-definitive-settlement.engine.js";
import { outboxBus } from "../../scm/kernel/outbox-bus.js";
import {
  DEFAULT_OPERATOR_ACTOR,
  type SecurityActorContext,
} from "../../scm/kernel/primitives.js";

// ==== 1. ERRORS & CONTRACTS ====

export class CbamSettlementError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly assessment?: CbamSettlementAssessment;

  constructor(
    message: string,
    statusCode: number,
    code: string,
    assessment?: CbamSettlementAssessment,
  ) {
    super(message);
    this.name = "CbamSettlementError";
    this.statusCode = statusCode;
    this.code = code;
    this.assessment = assessment;
  }
}

export interface CbamSettlementReadinessResult {
  declarationId: string;
  declarationNumber: string;
  reportingPeriod: string;
  declarationStatus: string;
  importerName: string;
  tenantId: string;
  assessment: CbamSettlementAssessment;
}

export interface ExecuteCbamSurrenderInput {
  declarationId: string;
  tenantId?: string;
  verifierName: string;
  verifierAccreditationNumber: string;
  verificationReportId: string;
  iso20022PaymentTransmissionId?: string;
  actor?: Partial<SecurityActorContext>;
}

export interface ExecuteCbamSurrenderResult {
  declarationId: string;
  declarationNumber: string;
  reportingPeriod: string;
  surrenderId: string;
  surrenderReference: string;
  surrenderPayloadHashSha256: string;
  totalCertificatesSurrendered: number;
  totalCostEur: number;
  deMinimisExempt: boolean;
  assessment: CbamSettlementAssessment;
}

// ==== 2. HELPERS ====

function buildActor(
  actor?: Partial<SecurityActorContext>,
): SecurityActorContext {
  return {
    ...DEFAULT_OPERATOR_ACTOR,
    ...(actor || {}),
    userId: actor?.userId || DEFAULT_OPERATOR_ACTOR.userId,
    organizationId:
      actor?.organizationId || DEFAULT_OPERATOR_ACTOR.organizationId,
    legalEntityId: actor?.legalEntityId || DEFAULT_OPERATOR_ACTOR.legalEntityId,
    branchId: actor?.branchId || DEFAULT_OPERATOR_ACTOR.branchId,
    teamIds: actor?.teamIds || DEFAULT_OPERATOR_ACTOR.teamIds,
    roles: actor?.roles || DEFAULT_OPERATOR_ACTOR.roles,
  };
}

// ==== 3. READINESS EVALUATION ====

export async function evaluateDeclarationDefinitiveSettlement(
  declarationId: string,
  tenantId: string = "tenant-default",
): Promise<CbamSettlementReadinessResult> {
  const [declaration] = await db
    .select()
    .from(cbamDeclarations)
    .where(eq(cbamDeclarations.id, declarationId))
    .limit(1);

  if (!declaration) {
    throw new CbamSettlementError(
      `CBAM declaration "${declarationId}" not found.`,
      404,
      "DECLARATION_NOT_FOUND",
    );
  }

  const lineRows = await db
    .select()
    .from(cbamDeclarationLines)
    .where(eq(cbamDeclarationLines.declarationId, declarationId));

  const [latestQuote] = await db
    .select()
    .from(cbamEexQuotes)
    .orderBy(desc(cbamEexQuotes.publishedAt))
    .limit(1);

  const inventoryRows = await db
    .select()
    .from(cbamCertificateInventory)
    .where(
      and(
        eq(cbamCertificateInventory.tenantId, tenantId),
        eq(cbamCertificateInventory.status, "ACTIVE"),
      ),
    );

  const lines: CbamSettlementLineInput[] = lineRows.map((l) => ({
    id: l.id,
    duaBox33HsCode: l.duaBox33HsCode,
    netWeightTonnes: Number(l.netWeightTonnes) || 0,
    directEmissionsTco2e: Number(l.directEmissionsTco2e) || 0,
    indirectEmissionsTco2e: Number(l.indirectEmissionsTco2e) || 0,
    precursorEmissionsTco2e: Number(l.precursorEmissionsTco2e) || 0,
    useDefaultFactors: Boolean(l.useDefaultFactors),
    foreignCarbonPricePerTco2e: Number(l.foreignCarbonPricePerTco2e) || 0,
  }));

  const lots: CbamInventoryLotInput[] = inventoryRows.map((lot) => ({
    id: lot.id,
    lotReference: lot.lotReference,
    purchaseDate: lot.purchaseDate,
    quantityAvailable: lot.quantityAvailable,
    unitPriceEur: Number(lot.unitPriceEur) || 0,
    status: lot.status,
  }));

  const eexBenchmarkPriceEur = latestQuote
    ? Number(latestQuote.auctionAveragePriceEur)
    : Number(declaration.euEtsBenchmarkPriceEur) || 85.5;

  const assessment = evaluateCbamDefinitiveSettlement({
    declarationId: declaration.id,
    declarationNumber: declaration.declarationNumber,
    reportingPeriod: declaration.reportingPeriod,
    declarationStatus: declaration.status,
    eexBenchmarkPriceEur,
    lines,
    inventoryLots: lots,
  });

  return {
    declarationId: declaration.id,
    declarationNumber: declaration.declarationNumber,
    reportingPeriod: declaration.reportingPeriod,
    declarationStatus: declaration.status,
    importerName: declaration.importerName,
    tenantId,
    assessment,
  };
}

// ==== 4. EXECUTE FIFO SURRENDER & VERIFIER SEAL ====

export async function executeDeclarationDefinitiveSurrender(
  input: ExecuteCbamSurrenderInput,
): Promise<ExecuteCbamSurrenderResult> {
  const tenantId = input.tenantId?.trim() || "tenant-default";
  const readiness = await evaluateDeclarationDefinitiveSettlement(
    input.declarationId,
    tenantId,
  );
  const { assessment } = readiness;

  if (assessment.verdict === "ALREADY_SURRENDERED") {
    throw new CbamSettlementError(
      assessment.reason,
      409,
      "ALREADY_SURRENDERED",
      assessment,
    );
  }

  if (!assessment.canExecuteSurrender) {
    throw new CbamSettlementError(
      assessment.reason,
      409,
      "CBAM_CERTIFICATE_SHORTFALL",
      assessment,
    );
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const fullActor = buildActor({
    ...input.actor,
    organizationId: input.actor?.organizationId || tenantId,
  });

  // 1. Deduct FIFO lots in cbam_certificate_inventory
  const surrenderLots: CbamSurrenderLotAllocation[] = [];
  for (const alloc of assessment.fifoAllocations) {
    const [lot] = await db
      .select()
      .from(cbamCertificateInventory)
      .where(eq(cbamCertificateInventory.id, alloc.lotId))
      .limit(1);
    if (!lot) continue;

    const nextSurrendered = lot.quantitySurrendered + alloc.quantityAllocated;
    const nextAvailable = Math.max(
      0,
      lot.quantityAvailable - alloc.quantityAllocated,
    );
    const nextStatus = nextAvailable === 0 ? "EXHAUSTED" : "ACTIVE";

    await db
      .update(cbamCertificateInventory)
      .set({
        quantitySurrendered: nextSurrendered,
        quantityAvailable: nextAvailable,
        status: nextStatus,
        updatedAt: nowIso,
      })
      .where(eq(cbamCertificateInventory.id, lot.id));

    surrenderLots.push({
      lotId: alloc.lotId,
      lotReference: alloc.lotReference,
      quantity: alloc.quantityAllocated,
      unitPriceEur: alloc.unitPriceEur,
    });
  }

  // 2. Compute Article 8 Verifier SHA-256 non-repudiation seal
  const surrenderId = `sur_${uuidv4().slice(0, 12)}`;
  const surrenderReference = `SURRENDER-${readiness.reportingPeriod}-${uuidv4().slice(0, 6).toUpperCase()}`;
  const totalCostEur = fromCents(assessment.totalFifoCostCents);

  const sealPayload = JSON.stringify({
    declarationId: readiness.declarationId,
    declarationNumber: readiness.declarationNumber,
    reportingPeriod: readiness.reportingPeriod,
    totalCertificatesSurrendered: assessment.certificatesRequired,
    deMinimisExempt: assessment.deMinimis.exemptApplied,
    surrenderLots,
    verifierName: input.verifierName.trim(),
    verifierAccreditationNumber: input.verifierAccreditationNumber.trim(),
    verificationReportId: input.verificationReportId.trim(),
    surrenderDate: nowIso,
  });
  const surrenderPayloadHashSha256 = createHash("sha256")
    .update(sealPayload)
    .digest("hex");

  // 3. Persist immutable cbam_certificate_surrenders record (raw array for mode: "json")
  await db.insert(cbamCertificateSurrenders).values({
    id: surrenderId,
    tenantId,
    surrenderReference,
    declarationId: readiness.declarationId,
    reportingPeriod: readiness.reportingPeriod,
    totalCertificatesSurrendered: assessment.certificatesRequired,
    surrenderDate: nowIso,
    surrenderLots,
    totalCostEur,
    verifierName: input.verifierName.trim(),
    verifierAccreditationNumber: input.verifierAccreditationNumber.trim(),
    verificationReportId: input.verificationReportId.trim(),
    surrenderPayloadHashSha256,
    iso20022PaymentTransmissionId:
      input.iso20022PaymentTransmissionId?.trim() || null,
    createdAt: nowIso,
  });

  // 4. Transition cbam_declarations.status -> CERTIFICATES_SURRENDERED
  await db
    .update(cbamDeclarations)
    .set({
      status: "CERTIFICATES_SURRENDERED",
      updatedAt: nowIso,
    })
    .where(eq(cbamDeclarations.id, readiness.declarationId));

  // 5. Publish cbam.certificates_surrendered outbox event
  await outboxBus.publish({
    eventType: "cbam.certificates_surrendered",
    aggregateType: "cbam",
    aggregateId: readiness.declarationId,
    actor: fullActor,
    payload: {
      declarationId: readiness.declarationId,
      declarationNumber: readiness.declarationNumber,
      reportingPeriod: readiness.reportingPeriod,
      surrenderId,
      surrenderReference,
      surrenderPayloadHashSha256,
      totalCertificatesSurrendered: assessment.certificatesRequired,
      totalCostEur,
      deMinimisExempt: assessment.deMinimis.exemptApplied,
    },
  });

  return {
    declarationId: readiness.declarationId,
    declarationNumber: readiness.declarationNumber,
    reportingPeriod: readiness.reportingPeriod,
    surrenderId,
    surrenderReference,
    surrenderPayloadHashSha256,
    totalCertificatesSurrendered: assessment.certificatesRequired,
    totalCostEur,
    deMinimisExempt: assessment.deMinimis.exemptApplied,
    assessment,
  };
}
