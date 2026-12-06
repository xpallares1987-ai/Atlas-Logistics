/**
 * @file cbam-declarations.handlers.ts
 * @description Fastify route handlers for EU CBAM CN goods catalog, verified installations, quarterly declarations, embedded emission/liability simulators, and XML/PDF exports.
 * @module @atlas/api/modules/cbam/declarations-handlers
 */

import type { FastifyReply, FastifyRequest } from "fastify";
import { and, desc, eq, type SQL } from "drizzle-orm";
import { db } from "../../db/index.js";
import {
  cbamDeclarationLines,
  cbamDeclarations,
  cbamGoodsCatalog,
  cbamInstallations,
} from "../../db/schema/index.js";
import { getErrorMessage } from "../../routes/openapi.schemas.js";
import { PDFService } from "../../services/pdf.service.js";
import {
  CbamCalculatorService,
  type CbamEmissionInput,
} from "./cbam-calculator.service.js";
import {
  CbamFinancialService,
  type CbamLiabilityInput,
} from "./cbam-financial.service.js";
import { CbamXmlService } from "./cbam-xml.service.js";

export async function handleListCbamCatalog(
  req: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const catalog = await db.select().from(cbamGoodsCatalog);
    return reply.send(catalog);
  } catch (err: unknown) {
    req.log.error(err);
    return reply.status(500).send({
      error: "Database error",
      message: getErrorMessage(err),
    });
  }
}

export async function handleListCbamInstallations(
  req: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const installations = await db.select().from(cbamInstallations);
    return reply.send(installations);
  } catch (err: unknown) {
    req.log.error(err);
    return reply.status(500).send({
      error: "Database error",
      message: getErrorMessage(err),
    });
  }
}

export async function handleListCbamDeclarations(
  req: FastifyRequest,
  reply: FastifyReply,
  tenantScope?: SQL,
) {
  const { period, status, q } = req.query as {
    period?: string;
    status?: string;
    q?: string;
  };

  try {
    const declarationsList = await db
      .select()
      .from(cbamDeclarations)
      .where(tenantScope)
      .orderBy(desc(cbamDeclarations.createdAt));

    let filtered = declarationsList;
    if (period && period !== "ALL") {
      filtered = filtered.filter((d) => d.reportingPeriod === period);
    }
    if (status && status !== "ALL") {
      filtered = filtered.filter((d) => d.status === status);
    }
    if (q) {
      const query = q.toLowerCase();
      filtered = filtered.filter(
        (d) =>
          d.declarationNumber.toLowerCase().includes(query) ||
          d.importerName.toLowerCase().includes(query) ||
          d.importerVat.toLowerCase().includes(query) ||
          d.declarantName.toLowerCase().includes(query),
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
}

export async function handleGetCbamDeclaration(
  req: FastifyRequest,
  reply: FastifyReply,
  tenantScope?: SQL,
) {
  const { id } = req.params as { id: string };

  try {
    const declaration = await db
      .select()
      .from(cbamDeclarations)
      .where(and(eq(cbamDeclarations.id, id), tenantScope))
      .get();

    if (!declaration) {
      return reply.status(404).send({ error: "CBAM Declaration not found" });
    }

    const lines = await db
      .select()
      .from(cbamDeclarationLines)
      .where(eq(cbamDeclarationLines.declarationId, id));

    return reply.send({
      ...declaration,
      lines,
    });
  } catch (err: unknown) {
    req.log.error(err);
    return reply.status(500).send({
      error: "Database error",
      message: getErrorMessage(err),
    });
  }
}

export async function handleCalculateCbamEmissions(
  req: FastifyRequest,
  reply: FastifyReply,
) {
  const input = req.body as CbamEmissionInput;

  if (!input || input.netWeightTonnes === undefined) {
    return reply
      .status(400)
      .send({ error: "netWeightTonnes and factors are required" });
  }

  const result = CbamCalculatorService.calculateEmbeddedEmissions(input);
  return reply.send({
    success: true,
    result,
  });
}

export async function handleCalculateCbamLiability(
  req: FastifyRequest,
  reply: FastifyReply,
) {
  const input = req.body as CbamLiabilityInput;

  if (!input || input.totalEmbeddedEmissionsTco2e === undefined) {
    return reply
      .status(400)
      .send({ error: "totalEmbeddedEmissionsTco2e is required" });
  }

  const result = CbamFinancialService.calculateCarbonLiability(input);
  return reply.send({
    success: true,
    result,
  });
}

export async function handleUpdateCbamDeclarationStatus(
  req: FastifyRequest,
  reply: FastifyReply,
  tenantScope?: SQL,
) {
  const { id } = req.params as { id: string };
  const { status, remarks } = req.body as {
    status: "DRAFT" | "VALIDATED" | "SUBMITTED_REGISTRY" | "AMENDED";
    remarks?: string;
  };

  if (!status) {
    return reply.status(400).send({ error: "status is required" });
  }

  try {
    const declaration = await db
      .select()
      .from(cbamDeclarations)
      .where(and(eq(cbamDeclarations.id, id), tenantScope))
      .get();

    if (!declaration) {
      return reply.status(404).send({ error: "Declaration not found" });
    }

    await db
      .update(cbamDeclarations)
      .set({
        status,
        remarks: remarks || declaration.remarks,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(cbamDeclarations.id, id));

    return reply.send({
      success: true,
      message: `Declaration ${declaration.declarationNumber} updated to ${status}`,
    });
  } catch (err: unknown) {
    req.log.error(err);
    return reply.status(500).send({
      error: "Database error",
      message: getErrorMessage(err),
    });
  }
}

export async function handleExportCbamDeclarationXml(
  req: FastifyRequest,
  reply: FastifyReply,
  tenantScope?: SQL,
) {
  const { id } = req.params as { id: string };

  try {
    const declaration = await db
      .select()
      .from(cbamDeclarations)
      .where(and(eq(cbamDeclarations.id, id), tenantScope))
      .get();

    if (!declaration) {
      return reply.status(404).send({ error: "Declaration not found" });
    }

    const lines = await db
      .select()
      .from(cbamDeclarationLines)
      .where(eq(cbamDeclarationLines.declarationId, id));

    const xmlString = CbamXmlService.generateTransitionalRegistryXml(
      declaration,
      lines,
    );

    return reply
      .header("Content-Type", "application/xml")
      .header(
        "Content-Disposition",
        `attachment; filename="CBAM_Transitional_Report_${declaration.declarationNumber}.xml"`,
      )
      .send(xmlString);
  } catch (err: unknown) {
    req.log.error(err);
    return reply.status(500).send({
      error: "XML Generation Error",
      message: getErrorMessage(err),
    });
  }
}

export async function handleExportCbamDeclarationPdf(
  req: FastifyRequest,
  reply: FastifyReply,
  tenantScope?: SQL,
) {
  const { id } = req.params as { id: string };

  try {
    const declaration = await db
      .select()
      .from(cbamDeclarations)
      .where(and(eq(cbamDeclarations.id, id), tenantScope))
      .get();

    if (!declaration) {
      return reply.status(404).send({ error: "Declaration not found" });
    }

    const lines = await db
      .select()
      .from(cbamDeclarationLines)
      .where(eq(cbamDeclarationLines.declarationId, id));

    const pdfBuffer = await PDFService.generateCbamDeclarationCertificate(
      declaration,
      lines,
    );

    return reply
      .header("Content-Type", "application/pdf")
      .header(
        "Content-Disposition",
        `inline; filename="CBAM_Declaration_${declaration.declarationNumber}.pdf"`,
      )
      .send(pdfBuffer);
  } catch (err: unknown) {
    req.log.error(err);
    return reply.status(500).send({
      error: "PDF Generation Error",
      message: getErrorMessage(err),
    });
  }
}
