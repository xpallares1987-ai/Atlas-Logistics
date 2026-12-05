/**
 * @file shipment-documents.routes.ts
 * @description SCM v1 kernel: Bills of lading and green-compliance documents (carbon certificate, CBAM, DUA) per shipment.
 * Registered only by the scm-v1 plugin (../scm-v1.routes.ts), whose preHandler
 * refuses tenant-bound callers; do not register this module on its own.
 * @module @atlas/routes/scm-v1/shipment-documents
 */

import type { FastifyInstance } from "fastify";
import { getShipment360View } from "../../scm/contexts/operational-intelligence/operations-cockpit-bff.context.js";
import { PDFService, HBLData } from "../../services/pdf.service.js";
import {
  computeShipmentGreenCompliance,
  generateShipmentCarbonCertificatePdf,
  generateShipmentCbamReportPdf,
  generateShipmentCbamXml,
  generateShipmentDuaPdf,
  generateShipmentDuaXml,
} from "../../scm/contexts/operational-intelligence/green-compliance.projector.js";
import {
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  buildParamSchema,
} from "../openapi.schemas.js";
import { SCM_ERROR_RESPONSES, SCM_TAG, handleDomainError } from "./shared.js";

export function registerScmV1ShipmentDocumentRoutes(
  fastify: FastifyInstance,
): void {
  fastify.get(
    "/operational/shipments/:shipmentId/bol",
    {
      schema: {
        tags: [...SCM_TAG],
        summary:
          "Generate and stream House Bill of Lading PDF for operational shipment",
        params: buildParamSchema(
          "shipmentId",
          "Operational shipment identifier.",
        ),
        response: {
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const { shipmentId } = request.params as { shipmentId: string };
        const view = await getShipment360View(shipmentId);

        const shipperRole = view.shipment?.partyRoles?.find(
          (p) => p.role.toUpperCase() === "SHIPPER",
        );
        const consigneeRole = view.shipment?.partyRoles?.find(
          (p) => p.role.toUpperCase() === "CONSIGNEE",
        );
        const notifyRole = view.shipment?.partyRoles?.find(
          (p) => p.role.toUpperCase() === "NOTIFY_PARTY",
        );

        const stops = view.routePlan?.stops || [];
        const portOfLoading = stops[0]?.locationId || "ESVLC (Valencia Port)";
        const portOfDischarge =
          stops[stops.length - 1]?.locationId || "USNYC (New York Harbor)";

        const hblData: HBLData = {
          shipmentId: view.shipmentReference || shipmentId,
          shipper:
            shipperRole?.partyId ||
            "Global Freight Solutions S.A. - Valencia Logistic Hub",
          consignee:
            consigneeRole?.partyId ||
            "Atlantic Logistics Distribution LLC - New York",
          notifyParty:
            notifyRole?.partyId || "Atlantic Logistics Customs Brokerage Inc.",
          portOfLoading,
          portOfDischarge,
          vessel: "MSC OSCAR",
          voyage: "V.2409W",
          containers: [
            {
              containerNumber: "MSCU9284710",
              type: "40' High Cube",
              sealNumber: "SL-994821",
              grossWeightKg: 24500,
              tareWeightKg: 3900,
              netWeightKg: 20600,
              cbm: 68.2,
              packages: 480,
            },
          ],
          commodities: [
            {
              description:
                "Industrial Components & Assembly Machinery (Harmonized Code 8479.89)",
              hsCode: "8479.89.97",
              packageType: "Pallets / Wooden Crates",
              pieces: 480,
              grossWeightKg: 20600,
              volumeCbm: 68.2,
            },
          ],
          issueDate: new Date().toISOString().split("T")[0],
        };

        const pdfBuffer = await PDFService.generateHBL(hblData);
        reply.header("Content-Type", "application/pdf");
        reply.header(
          "Content-Disposition",
          `attachment; filename="HBL-${view.shipmentReference || shipmentId}.pdf"`,
        );
        return reply.send(pdfBuffer);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.get(
    "/operational/shipments/:shipmentId/green-compliance",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Compute GLEC v3, EU ETS, and CBAM green compliance telemetry",
        params: buildParamSchema(
          "shipmentId",
          "Operational shipment identifier.",
        ),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const { shipmentId } = request.params as { shipmentId: string };
        const result = await computeShipmentGreenCompliance(shipmentId);
        return reply.code(200).send(result);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.get(
    "/operational/shipments/:shipmentId/carbon-certificate",
    {
      schema: {
        tags: [...SCM_TAG],
        summary:
          "Stream Scope 3 Carbon Emissions Certificate PDF for a shipment",
        params: buildParamSchema(
          "shipmentId",
          "Operational shipment identifier.",
        ),
        response: {
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const { shipmentId } = request.params as { shipmentId: string };
        const pdfBuffer =
          await generateShipmentCarbonCertificatePdf(shipmentId);
        reply.header("Content-Type", "application/pdf");
        reply.header(
          "Content-Disposition",
          `attachment; filename="Scope3_Carbon_Certificate_${shipmentId}.pdf"`,
        );
        return reply.send(pdfBuffer);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.get(
    "/operational/shipments/:shipmentId/cbam-report",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Stream EU CBAM embedded emissions compliance report PDF",
        params: buildParamSchema(
          "shipmentId",
          "Operational shipment identifier.",
        ),
        response: {
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const { shipmentId } = request.params as { shipmentId: string };
        const pdfBuffer = await generateShipmentCbamReportPdf(shipmentId);
        reply.header("Content-Type", "application/pdf");
        reply.header(
          "Content-Disposition",
          `attachment; filename="CBAM_Declaration_Report_${shipmentId}.pdf"`,
        );
        return reply.send(pdfBuffer);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.get(
    "/operational/shipments/:shipmentId/cbam-xml",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Export EU CBAM Quarterly Transitional Registry XML report",
        params: buildParamSchema(
          "shipmentId",
          "Operational shipment identifier.",
        ),
        response: {
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const { shipmentId } = request.params as { shipmentId: string };
        const xml = await generateShipmentCbamXml(shipmentId);
        reply.header("Content-Type", "application/xml");
        reply.header(
          "Content-Disposition",
          `attachment; filename="CBAM_Registry_${shipmentId}.xml"`,
        );
        return reply.send(xml);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.get(
    "/operational/shipments/:shipmentId/dua-pdf",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Stream Spanish AEAT DUA customs declaration PDF",
        params: buildParamSchema(
          "shipmentId",
          "Operational shipment identifier.",
        ),
        response: {
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const { shipmentId } = request.params as { shipmentId: string };
        const pdfBuffer = await generateShipmentDuaPdf(shipmentId);
        reply.header("Content-Type", "application/pdf");
        reply.header(
          "Content-Disposition",
          `attachment; filename="DUA_Customs_Declaration_${shipmentId}.pdf"`,
        );
        return reply.send(pdfBuffer);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.get(
    "/operational/shipments/:shipmentId/dua-xml",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Export Spanish AEAT DUA customs declaration XML",
        params: buildParamSchema(
          "shipmentId",
          "Operational shipment identifier.",
        ),
        response: {
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const { shipmentId } = request.params as { shipmentId: string };
        const xml = await generateShipmentDuaXml(shipmentId);
        reply.header("Content-Type", "application/xml");
        reply.header(
          "Content-Disposition",
          `attachment; filename="DUA_AEAT_${shipmentId}.xml"`,
        );
        return reply.send(xml);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.get(
    "/shipments/:shipmentId/bol",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Generate and stream Bill of Lading PDF for an SCM shipment",
        params: buildParamSchema("shipmentId", "Shipment identifier."),
        response: {
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const { shipmentId } = request.params as { shipmentId: string };
        const view = await getShipment360View(shipmentId);

        const shipperRole = view.shipment?.partyRoles?.find(
          (p) => p.role.toUpperCase() === "SHIPPER",
        );
        const consigneeRole = view.shipment?.partyRoles?.find(
          (p) => p.role.toUpperCase() === "CONSIGNEE",
        );
        const notifyRole = view.shipment?.partyRoles?.find(
          (p) => p.role.toUpperCase() === "NOTIFY_PARTY",
        );

        const stops = view.routePlan?.stops || [];
        const portOfLoading = stops[0]?.locationId || "ESVLC (Valencia Port)";
        const portOfDischarge =
          stops[stops.length - 1]?.locationId || "USNYC (New York Harbor)";

        const hblData: HBLData = {
          shipmentId: view.shipmentReference || shipmentId,
          shipper:
            shipperRole?.partyId ||
            "Global Freight Solutions S.A. - Valencia Logistic Hub",
          consignee:
            consigneeRole?.partyId ||
            "Atlantic Logistics Distribution LLC - New York",
          notifyParty:
            notifyRole?.partyId || "Atlantic Logistics Customs Brokerage Inc.",
          portOfLoading,
          portOfDischarge,
          vessel: "MSC OSCAR",
          voyage: "V.2409W",
          containers: [
            {
              containerNumber: "MSCU9284710",
              type: "40' High Cube",
              sealNumber: "SL-994821",
              grossWeightKg: 24500,
              tareWeightKg: 3900,
              netWeightKg: 20600,
              cbm: 68.2,
              packages: 480,
            },
          ],
          commodities: [
            {
              description:
                "Industrial Components & Assembly Machinery (Harmonized Code 8479.89)",
              hsCode: "8479.89.97",
              packageType: "Pallets / Wooden Crates",
              pieces: 480,
              grossWeightKg: 20600,
              volumeCbm: 68.2,
            },
          ],
          issueDate: new Date().toISOString().split("T")[0],
        };

        const pdfBuffer = await PDFService.generateHBL(hblData);
        reply.header("Content-Type", "application/pdf");
        reply.header(
          "Content-Disposition",
          `attachment; filename="HBL-${view.shipmentReference || shipmentId}.pdf"`,
        );
        return reply.send(pdfBuffer);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );
}
