/**
 * @file document-signer.render.ts
 * @description Binary PDF rendering for the 12 official multimodal document types,
 * extracted from document-signer.service.ts (ADR 0020 size guardrail). The class
 * method DocumentSignerService.renderPdf delegates here, so its public contract is unchanged.
 * @module @atlas/services/documents/render
 */
import {
  PDFService,
  type HBLData,
  type CustomsData,
  type EcmrWaybillPdfInput,
  type AirWaybillPdfInput,
  type CommercialContractPdfInput,
  type PdfDomainRecord,
  type PdfOptionalDomainRecord,
} from "../pdf.service.js";

import type { OfficialDocumentType } from "./document-signer.service.js";

export async function renderDocumentPdf(
  type: OfficialDocumentType,
  data: Record<string, unknown> | null | undefined,
): Promise<Buffer> {
  const d: Record<string, unknown> = { ...(data || {}) };
  const asStr = (val: unknown, fallback: string): string =>
    typeof val === "string" && val.length > 0 ? val : fallback;
  const asNum = (val: unknown, fallback: number): number =>
    typeof val === "number" && !Number.isNaN(val) ? val : fallback;
  const asText = (val: unknown): string | undefined =>
    typeof val === "string" && val.length > 0 ? val : undefined;
  // "—" marks a value a transport document does not know (ADR 0092); it is
  // printed as is, never replaced by a sample value.
  const asNumOrDash = (val: unknown, fallback: number): number | "—" =>
    val === "—" ? val : asNum(val, fallback);
  const asIsoDate = (val: unknown, fallback?: string): string => {
    if (typeof val === "string" || val instanceof Date) {
      const parsed = new Date(val);
      if (!Number.isNaN(parsed.getTime())) {
        return parsed.toISOString();
      }
    }
    return fallback ?? new Date().toISOString();
  };
  const asOptionalIsoDate = (val: unknown): string | undefined => {
    if (typeof val === "string" || val instanceof Date) {
      const parsed = new Date(val);
      if (!Number.isNaN(parsed.getTime())) {
        return parsed.toISOString();
      }
    }
    return undefined;
  };
  const asRecord = (val: unknown): PdfDomainRecord =>
    val && typeof val === "object" ? (val as PdfDomainRecord) : d;
  const asOptionalRecord = (val: unknown): PdfOptionalDomainRecord =>
    val && typeof val === "object" ? (val as PdfDomainRecord) : undefined;
  const asRecordList = (val: unknown): PdfDomainRecord[] =>
    Array.isArray(val) ? (val as PdfDomainRecord[]) : [];

  switch (type) {
    case "HBL": {
      const hblData: HBLData = {
        shipmentId: asStr(d.shipmentId, "SH-DEFAULT"),
        shipper: asStr(d.shipper, "Global Shipper S.L."),
        consignee: asStr(d.consignee, "Atlas Client Corp"),
        portOfLoading: asStr(d.portOfLoading, "Port of Loading"),
        portOfDischarge: asStr(d.portOfDischarge, "Port of Discharge"),
        vessel: asStr(d.vessel, "MSC Vessel"),
        voyage: asStr(d.voyage, "001A"),
        containers: Array.isArray(d.containers)
          ? (d.containers as HBLData["containers"])
          : [],
        commodities:
          Array.isArray(d.commodities) && d.commodities.length > 0
            ? (d.commodities as HBLData["commodities"])
            : [
                {
                  description: "General Multimodal Cargo",
                  pieces: 10,
                  grossWeightKg: 5000,
                  volumeCbm: 15,
                },
              ],
        notifyParty: asText(d.notifyParty),
        issueDate: asText(d.issueDate),
        title: asText(d.title),
        blNumber: asText(d.blNumber),
        placeOfReceipt: asText(d.placeOfReceipt),
        placeOfDelivery: asText(d.placeOfDelivery),
        routing: Array.isArray(d.routing) ? (d.routing as string[]) : undefined,
        freightTerms: asText(d.freightTerms),
        numberOfOriginals:
          typeof d.numberOfOriginals === "number"
            ? d.numberOfOriginals
            : undefined,
        placeOfIssue: asText(d.placeOfIssue),
        releaseType: asText(d.releaseType),
        amendment: typeof d.amendment === "number" ? d.amendment : undefined,
      };
      return PDFService.generateHBL(hblData);
    }
    case "DUA": {
      const customsData = {
        ...d,
        shipmentId: asStr(d.shipmentId, "SH-CUSTOMS-01"),
        declarationId: asStr(d.declarationId ?? d.duaNumber, "DUA-DEFAULT"),
        duaNumber: asStr(d.duaNumber, "26ES0000000000000"),
        regime: asStr(d.regime, "4000 - Libre Práctica"),
        channel: asStr(d.channel, "GREEN"),
        customsOffice: asStr(d.customsOffice, "ES004611 - Aduana de Valencia"),
        declarant: asStr(d.declarant, "Atlas Logistics Customs Brokerage SL"),
        importer: asStr(d.importer, "Iberia Global Exports S.L."),
        totalInvoiceEur: asNum(d.totalInvoiceEur, 50000),
        customsValueEur: asNum(d.customsValueEur, 52000),
        dutiesPayableEur: asNum(d.dutiesPayableEur, 1200),
        vatPayableEur: asNum(d.vatPayableEur, 10920),
      };
      return PDFService.generateCustomsDeclaration(
        customsData as unknown as CustomsData,
      );
    }
    case "ECMR": {
      const ecmrData = {
        ...d,
        consignmentNumber: asStr(d.consignmentNumber, "CMR-DEFAULT"),
        pickupDate: d.pickupDate === "—" ? "—" : asIsoDate(d.pickupDate),
        deliveryDate: d.deliveryDate === "—" ? "—" : asIsoDate(d.deliveryDate),
        originCity: asStr(d.originCity, "Madrid"),
        destinationCity: asStr(d.destinationCity, "Paris"),
        carrier: asStr(d.carrier, "Knight-Swift Road Logistics"),
        vehicleReg: asStr(d.vehicleReg, "8812-LZB"),
        adrGoods: asStr(d.adrGoods, "NON_HAZARDOUS"),
        grossWeightKg: asNumOrDash(d.grossWeightKg, 5000),
        totalGrossWeightKg: asNumOrDash(
          d.totalGrossWeightKg ?? d.grossWeightKg,
          5000,
        ),
      };
      return PDFService.generateEcmrWaybill(
        ecmrData as unknown as EcmrWaybillPdfInput,
      );
    }
    case "AWB": {
      const awbData = {
        ...d,
        awbNumber: asStr(d.awbNumber, "075-88192031"),
        airline: asStr(d.airline, "Iberia Cargo"),
        airportOfDeparture: asStr(d.airportOfDeparture, "MAD - Madrid"),
        airportOfDestination: asStr(d.airportOfDestination, "MIA - Miami"),
        totalPieces: asNumOrDash(d.totalPieces, 5),
        grossWeightKg: asNumOrDash(d.grossWeightKg, 1200),
        chargeableWeightKg: asNumOrDash(d.chargeableWeightKg, 1400),
        natureOfGoods: asStr(d.natureOfGoods, "General Cargo"),
      };
      return PDFService.generateAirWaybill(
        awbData as unknown as AirWaybillPdfInput,
      );
    }
    case "CIM":
      return PDFService.generateCimConsignmentNote(
        d,
        asRecordList(d.allocations),
        asOptionalRecord(d.company),
      );
    case "INSURANCE_CERT":
      return PDFService.generateCargoInsuranceCertificatePdf(
        d,
        asOptionalRecord(d.openPolicy),
      );
    case "CONTRACT": {
      const contractData: CommercialContractPdfInput = {
        contractNumber: asStr(d.contractNumber, "CTR-DEFAULT"),
        title: asStr(
          d.title,
          "International Multimodal Freight & Sales Contract",
        ),
        incotermCode: asStr(d.incotermCode, "CIF"),
        namedPlace: asStr(d.namedPlace, "Valencia, Spain"),
        transportMode: asStr(d.transportMode, "MULTIMODAL"),
        currency: asStr(d.currency, "EUR"),
        goodsValue: asNum(d.goodsValue, 0),
        freightEstimatedCost: asNum(d.freightEstimatedCost, 0),
        insuranceEstimatedCost: asNum(d.insuranceEstimatedCost, 0),
        customsEstimatedDuty: asNum(d.customsEstimatedDuty, 0),
        effectiveDate: asIsoDate(d.effectiveDate),
        expiryDate: asOptionalIsoDate(d.expiryDate),
        governingLaw: asStr(d.governingLaw, "Spanish Commercial Code / CISG"),
        disputeJurisdiction: asStr(
          d.disputeJurisdiction,
          "ICC International Court of Arbitration (Madrid)",
        ),
        sellerData: asOptionalRecord(d.sellerData),
        buyerData: asOptionalRecord(d.buyerData),
        forwarderData: asOptionalRecord(d.forwarderData),
        milestonesData: asRecordList(d.milestonesData),
      };
      return PDFService.generateCommercialContract(contractData);
    }
    case "GDP_CERT":
      return PDFService.generateGdpReleaseCertificate(
        asRecord(d.shipment),
        asRecordList(d.readings),
        asOptionalRecord(d.profile),
        asOptionalRecord(d.company),
      );
    case "CBAM_DECLARATION":
      return PDFService.generateCbamDeclarationCertificate(
        asRecord(d.declaration),
        asRecordList(d.lines),
        asOptionalRecord(d.company),
      );
    case "DGR_DECLARATION":
      return PDFService.generateMultimodalDangerousGoodsDeclarationPdf(
        asRecord(d.shipment),
        asRecordList(d.items),
      );
    case "AEO_7POINT":
      return PDFService.generateSevenPointInspectionCertificatePdf({
        inspection: asRecord(d.inspection),
      });
    case "LAYTIME_SHEET":
      return PDFService.generateLaytimeCalculationSheetPdf(
        asRecord(d.calc),
        asRecord(d.charterOrPeriods),
        asRecordList(d.breakdowns),
      );
    default:
      throw new Error(`Unsupported document type: ${type}`);
  }
}
