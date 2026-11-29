/**
 * @file ncts-p5.engine.ts
 * @description Pure domain calculation and XML envelope synthesis engine for EU NCTS Phase 5 Transit Operations (T1/T2/TIR).
 * Implements deterministic synthesis of CC015C (Transit Declaration), CC007A (Arrival Notification),
 * and robust parsing of CUSRES response envelopes (CC029C Release for Transit, CC025A Discharge, CC056C Rejection).
 * @module @atlas/scm/engines/ncts-p5
 * @see {@link docs/adr/0044-ncts-phase-5-transit-gateway-and-guarantee-ledger.md}
 */

import { createHash } from "node:crypto";

// ============================================================================
// 1. TYPES & CONTRACTS
// ============================================================================

export type NctsDeclarationType = "T1" | "T2" | "T2F" | "TIR";

export type NctsTransitStatus =
  | "DRAFT"
  | "SUBMITTED"
  | "RELEASED_FOR_TRANSIT"
  | "ARRIVED_AT_DESTINATION"
  | "UNDER_INSPECTION"
  | "DISCHARGED_COMPLETED"
  | "REJECTED";

export interface NctsDepartureInput {
  lrn: string;
  declarationType: NctsDeclarationType;
  customsOfficeOfDeparture: string;
  customsOfficeOfDestination: string;
  holderOfTransitEori: string;
  holderOfTransitName: string;
  consigneeEori?: string;
  consigneeName?: string;
  carrierEori?: string;
  carrierName?: string;
  guaranteeReferenceNumber?: string;
  guaranteeAmountEur: number;
  totalGrossMassKg: number;
  totalNetMassKg: number;
  numberOfPackages: number;
  containerNumber?: string;
  sealNumber?: string;
  securityLevel?: "NO_SECURITY" | "SAFETY_SECURITY_ENS" | "COMBINED";
}

export interface NctsArrivalInput {
  mrn: string;
  lrn: string;
  customsOfficeOfDestination: string;
  consigneeEori?: string;
  arrivalTimestamp: string;
  incidentFlag?: boolean;
  incidentDetails?: string;
  sealsIntact?: boolean;
}

export interface GeneratedNctsMessage {
  messageType: "CC015C" | "CC007A";
  lrn: string;
  mrn?: string;
  rawXml: string;
  canonicalXml: string;
  payloadSha256: string;
  timestamp: string;
}

export interface ParsedNctsResponse {
  messageType: "CC029C" | "CC025A" | "CC056C" | "CC060C" | "UNKNOWN";
  mrn?: string;
  lrn?: string;
  statusCode: string;
  statusDescription: string;
  releaseDate?: string;
  dischargeDate?: string;
  controlType?: string;
  errorCode?: string;
  errorMessage?: string;
  rawResponseSha256: string;
}

// ============================================================================
// 2. CRYPTO & XML CANONICALIZATION HELPERS
// ============================================================================

export function canonicalizeNctsXml(rawXml: string): string {
  return rawXml.replace(/\r\n/g, "\n").replace(/>\s+</g, "><").trim();
}

export function computeSha256(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

// ============================================================================
// 3. CC015C TRANSIT DECLARATION SYNTHESIZER
// ============================================================================

export function buildCc015cXml(
  input: NctsDepartureInput,
): GeneratedNctsMessage {
  const timestamp = new Date().toISOString();
  const rawXml = `<?xml version="1.0" encoding="UTF-8"?>
<ncts:CC015C xmlns:ncts="http://ncts.dgtaxud.ec/ncts5/v1" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <ncts:Header>
    <ncts:MessageSender>${input.holderOfTransitEori}</ncts:MessageSender>
    <ncts:MessageRecipient>${input.customsOfficeOfDeparture}</ncts:MessageRecipient>
    <ncts:PreparationDateAndTime>${timestamp}</ncts:PreparationDateAndTime>
    <ncts:MessageIdentification>${input.lrn}</ncts:MessageIdentification>
    <ncts:MessageType>CC015C</ncts:MessageType>
    <ncts:CorrelationIdentifier>${input.lrn}</ncts:CorrelationIdentifier>
  </ncts:Header>
  <ncts:TransitOperation>
    <ncts:LRN>${input.lrn}</ncts:LRN>
    <ncts:DeclarationType>${input.declarationType}</ncts:DeclarationType>
    <ncts:Security>${input.securityLevel === "SAFETY_SECURITY_ENS" ? "1" : "0"}</ncts:Security>
    <ncts:SpecificCircumstanceIndicator>XXX</ncts:SpecificCircumstanceIndicator>
    <ncts:BindingItinerary>0</ncts:BindingItinerary>
  </ncts:TransitOperation>
  <ncts:CustomsOfficeOfDeparture>
    <ncts:ReferenceNumber>${input.customsOfficeOfDeparture}</ncts:ReferenceNumber>
  </ncts:CustomsOfficeOfDeparture>
  <ncts:CustomsOfficeOfDestinationDeclared>
    <ncts:ReferenceNumber>${input.customsOfficeOfDestination}</ncts:ReferenceNumber>
  </ncts:CustomsOfficeOfDestinationDeclared>
  <ncts:HolderOfTheTransitProcedure>
    <ncts:IdentificationNumber>${input.holderOfTransitEori}</ncts:IdentificationNumber>
    <ncts:Name>${input.holderOfTransitName}</ncts:Name>
  </ncts:HolderOfTheTransitProcedure>
  ${
    input.consigneeEori
      ? `<ncts:Consignee>
    <ncts:IdentificationNumber>${input.consigneeEori}</ncts:IdentificationNumber>
    <ncts:Name>${input.consigneeName ?? "CONSIGNEE"}</ncts:Name>
  </ncts:Consignee>`
      : ""
  }
  ${
    input.carrierEori
      ? `<ncts:Carrier>
    <ncts:IdentificationNumber>${input.carrierEori}</ncts:IdentificationNumber>
    <ncts:Name>${input.carrierName ?? "CARRIER"}</ncts:Name>
  </ncts:Carrier>`
      : ""
  }
  <ncts:Guarantee>
    <ncts:SequenceNumber>1</ncts:SequenceNumber>
    <ncts:GuaranteeType>1</ncts:GuaranteeType>
    <ncts:GuaranteeReference>
      <ncts:GRN>${input.guaranteeReferenceNumber ?? "GRN-COMPREHENSIVE-DEFAULT"}</ncts:GRN>
      <ncts:AmountToBeCovered>${input.guaranteeAmountEur.toFixed(2)}</ncts:AmountToBeCovered>
      <ncts:Currency>EUR</ncts:Currency>
    </ncts:GuaranteeReference>
  </ncts:Guarantee>
  <ncts:Consignment>
    <ncts:GrossMass>${input.totalGrossMassKg.toFixed(2)}</ncts:GrossMass>
    <ncts:NetMass>${input.totalNetMassKg.toFixed(2)}</ncts:NetMass>
    <ncts:NumberOfPackages>${input.numberOfPackages}</ncts:NumberOfPackages>
    ${
      input.containerNumber
        ? `<ncts:TransportEquipment>
      <ncts:SequenceNumber>1</ncts:SequenceNumber>
      <ncts:ContainerIdentificationNumber>${input.containerNumber}</ncts:ContainerIdentificationNumber>
      <ncts:NumberOfSeals>${input.sealNumber ? "1" : "0"}</ncts:NumberOfSeals>
      ${input.sealNumber ? `<ncts:Seal><ncts:SequenceNumber>1</ncts:SequenceNumber><ncts:Identifier>${input.sealNumber}</ncts:Identifier></ncts:Seal>` : ""}
    </ncts:TransportEquipment>`
        : ""
    }
  </ncts:Consignment>
</ncts:CC015C>`;

  const canonicalXml = canonicalizeNctsXml(rawXml);
  const payloadSha256 = computeSha256(canonicalXml);

  return {
    messageType: "CC015C",
    lrn: input.lrn,
    rawXml,
    canonicalXml,
    payloadSha256,
    timestamp,
  };
}

// ============================================================================
// 4. CC007A ARRIVAL ADVICE NOTIFICATION SYNTHESIZER
// ============================================================================

export function buildCc007aXml(input: NctsArrivalInput): GeneratedNctsMessage {
  const timestamp = new Date().toISOString();
  const rawXml = `<?xml version="1.0" encoding="UTF-8"?>
<ncts:CC007A xmlns:ncts="http://ncts.dgtaxud.ec/ncts5/v1" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <ncts:Header>
    <ncts:MessageSender>${input.consigneeEori ?? "AUTHORIZED_CONSIGNEE"}</ncts:MessageSender>
    <ncts:MessageRecipient>${input.customsOfficeOfDestination}</ncts:MessageRecipient>
    <ncts:PreparationDateAndTime>${timestamp}</ncts:PreparationDateAndTime>
    <ncts:MessageIdentification>ARR-${input.lrn}</ncts:MessageIdentification>
    <ncts:MessageType>CC007A</ncts:MessageType>
    <ncts:CorrelationIdentifier>${input.mrn}</ncts:CorrelationIdentifier>
  </ncts:Header>
  <ncts:TransitOperation>
    <ncts:MRN>${input.mrn}</ncts:MRN>
    <ncts:ArrivalNotificationDateAndTime>${input.arrivalTimestamp}</ncts:ArrivalNotificationDateAndTime>
    <ncts:SimplifiedProcedureFlag>1</ncts:SimplifiedProcedureFlag>
    <ncts:IncidentFlag>${input.incidentFlag ? "1" : "0"}</ncts:IncidentFlag>
  </ncts:TransitOperation>
  <ncts:CustomsOfficeOfDestinationActual>
    <ncts:ReferenceNumber>${input.customsOfficeOfDestination}</ncts:ReferenceNumber>
  </ncts:CustomsOfficeOfDestinationActual>
  <ncts:AuthorisedConsignee>
    <ncts:IdentificationNumber>${input.consigneeEori ?? "ESB88492019"}</ncts:IdentificationNumber>
  </ncts:AuthorisedConsignee>
  <ncts:Consignment>
    <ncts:SealsIntactFlag>${input.sealsIntact !== false ? "1" : "0"}</ncts:SealsIntactFlag>
    ${
      input.incidentDetails
        ? `<ncts:Incident><ncts:Description>${input.incidentDetails}</ncts:Description></ncts:Incident>`
        : ""
    }
  </ncts:Consignment>
</ncts:CC007A>`;

  const canonicalXml = canonicalizeNctsXml(rawXml);
  const payloadSha256 = computeSha256(canonicalXml);

  return {
    messageType: "CC007A",
    lrn: input.lrn,
    mrn: input.mrn,
    rawXml,
    canonicalXml,
    payloadSha256,
    timestamp,
  };
}

// ============================================================================
// 5. NCTS CUSRES INBOUND RESPONSE PARSER
// ============================================================================

export function parseNctsResponseXml(rawResponse: string): ParsedNctsResponse {
  const rawResponseSha256 = computeSha256(rawResponse);

  // Extract MRN (<MRN>, <mrn>)
  const mrnMatch = rawResponse.match(
    /<(?:[a-zA-Z0-9_-]+:)?(?:MRN|mrn)>([^<]+)<\//i,
  );
  const mrn = mrnMatch ? mrnMatch[1].trim() : undefined;

  // Extract LRN
  const lrnMatch = rawResponse.match(
    /<(?:[a-zA-Z0-9_-]+:)?(?:LRN|lrn)>([^<]+)<\//i,
  );
  const lrn = lrnMatch ? lrnMatch[1].trim() : undefined;

  // Check for CC029C (Release for Transit)
  if (
    rawResponse.includes("CC029C") ||
    rawResponse.includes("ReleaseForTransit")
  ) {
    const releaseMatch = rawResponse.match(
      /<(?:[a-zA-Z0-9_-]+:)?(?:ReleaseDate|ReleaseDateAndTime)>([^<]+)<\//i,
    );
    return {
      messageType: "CC029C",
      mrn,
      lrn,
      statusCode: "RELEASED_FOR_TRANSIT",
      statusDescription: "Movement released for transit (TAD authorized)",
      releaseDate: releaseMatch
        ? releaseMatch[1].trim()
        : new Date().toISOString(),
      rawResponseSha256,
    };
  }

  // Check for CC025A (Goods Release / Discharge at destination)
  if (
    rawResponse.includes("CC025A") ||
    rawResponse.includes("DischargeNotification") ||
    rawResponse.includes("RELEASED_DISCHARGED")
  ) {
    const dischargeMatch = rawResponse.match(
      /<(?:[a-zA-Z0-9_-]+:)?(?:DischargeDate|DischargeDateAndTime|NotificationDate)>([^<]+)<\//i,
    );
    return {
      messageType: "CC025A",
      mrn,
      lrn,
      statusCode: "DISCHARGED_COMPLETED",
      statusDescription: "Transit operation discharged and guarantee liberated",
      dischargeDate: dischargeMatch
        ? dischargeMatch[1].trim()
        : new Date().toISOString(),
      rawResponseSha256,
    };
  }

  // Check for CC060C (Control Decision / Inspection)
  if (
    rawResponse.includes("CC060C") ||
    rawResponse.includes("ControlDecisionNotification")
  ) {
    const controlMatch = rawResponse.match(
      /<(?:[a-zA-Z0-9_-]+:)?(?:ControlCode|ControlType)>([^<]+)<\//i,
    );
    return {
      messageType: "CC060C",
      mrn,
      lrn,
      statusCode: "UNDER_INSPECTION",
      statusDescription: "Customs control required at office",
      controlType: controlMatch
        ? controlMatch[1].trim()
        : "DOCUMENT_INSPECTION",
      rawResponseSha256,
    };
  }

  // Check for CC056C (Rejection / Error)
  if (
    rawResponse.includes("CC056C") ||
    rawResponse.includes("RejectionNotification") ||
    rawResponse.includes("REJECTED")
  ) {
    const errCodeMatch = rawResponse.match(
      /<(?:[a-zA-Z0-9_-]+:)?(?:ErrorCode|ErrorPointer)>([^<]+)<\//i,
    );
    const errMsgMatch = rawResponse.match(
      /<(?:[a-zA-Z0-9_-]+:)?(?:ErrorReason|ErrorMessage)>([^<]+)<\//i,
    );
    return {
      messageType: "CC056C",
      mrn,
      lrn,
      statusCode: "REJECTED",
      statusDescription: "Customs transit declaration rejected by authority",
      errorCode: errCodeMatch ? errCodeMatch[1].trim() : "ERR_TRANSIT_REJECTED",
      errorMessage: errMsgMatch
        ? errMsgMatch[1].trim()
        : "NCTS Phase 5 validation error",
      rawResponseSha256,
    };
  }

  return {
    messageType: "UNKNOWN",
    mrn,
    lrn,
    statusCode: "SUBMITTED",
    statusDescription: "Customs response received",
    rawResponseSha256,
  };
}
