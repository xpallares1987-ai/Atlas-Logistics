/**
 * @file status-message.ubl.ts
 * @description Decoupled UBL Annex II status/payment message scaffold (Orden HAC/1028/2026). Uses safe XML parsing (processEntities: false, DTD rejection, 2 MB cap) pending final AEAT SPFE namespaces (#292, ADR 0093).
 * @module @atlas/modules/einvoicing/status/status-message-ubl
 * @see docs/superpowers/specs/2026-12-26-b2b-einvoicing-phase-4-status-design.md
 */
import { XMLParser } from "fast-xml-parser";
import {
  isValidIsoDate,
  STATUS_EVENT_TYPES,
  type EinvoicingStatusEventType,
} from "./state-machine.js";

export const STATUS_MESSAGE_SCHEMA_VERSION = "ANNEX-II-UBL-DRAFT-v1";
export const MAX_STATUS_XML_BYTES = 2 * 1024 * 1024;

export interface StatusMessagePayload {
  uniqueInvoiceCode: string;
  eventType: Exclude<EinvoicingStatusEventType, "ISSUED">;
  effectiveDate: string;
  dueDate?: string | null;
  reason?: string | null;
  externalEventId: string;
  sequenceNo?: number | null;
}

const EVENT_CODE_MAP: Record<StatusMessagePayload["eventType"], string> = {
  ACCEPTED: "AP",
  REJECTED: "RE",
  DUE_DATE_SET: "DD",
  PAID_IN_FULL: "PD",
};

const CODE_TO_EVENT_MAP: Record<string, StatusMessagePayload["eventType"]> = {
  AP: "ACCEPTED",
  RE: "REJECTED",
  DD: "DUE_DATE_SET",
  PD: "PAID_IN_FULL",
};

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function unescapeXml(value: string): string {
  return value
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&gt;", ">")
    .replaceAll("&lt;", "<")
    .replaceAll("&amp;", "&");
}

function textOf(value: unknown): string | undefined {
  if (typeof value === "string") return unescapeXml(value.trim());
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return undefined;
}

/**
 * Generates a deterministic UBL ApplicationResponse-shaped XML scaffold aligned
 * structurally with Annex II of Orden HAC/1028/2026 (final AEAT namespaces pending #292).
 */
export function buildStatusMessageXml(payload: StatusMessagePayload): string {
  const code = EVENT_CODE_MAP[payload.eventType];
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<ApplicationResponse xmlns="urn:oasis:names:specification:ubl:schema:xsd:ApplicationResponse-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">`,
    `  <cbc:CustomizationID>${STATUS_MESSAGE_SCHEMA_VERSION}</cbc:CustomizationID>`,
    `  <cbc:ID>${escapeXml(payload.externalEventId)}</cbc:ID>`,
    `  <cbc:IssueDate>${escapeXml(payload.effectiveDate)}</cbc:IssueDate>`,
    ...(payload.sequenceNo !== undefined && payload.sequenceNo !== null
      ? [`  <cbc:VersionID>${String(payload.sequenceNo)}</cbc:VersionID>`]
      : []),
    `  <cac:DocumentResponse>`,
    `    <cac:Response>`,
    `      <cbc:ResponseCode>${code}</cbc:ResponseCode>`,
    ...(payload.reason
      ? [
          `      <cbc:Description>${escapeXml(payload.reason)}</cbc:Description>`,
        ]
      : []),
    ...(payload.dueDate
      ? [
          `      <cbc:EffectiveDate>${escapeXml(payload.dueDate)}</cbc:EffectiveDate>`,
        ]
      : []),
    `    </cac:Response>`,
    `    <cac:DocumentReference>`,
    `      <cbc:ID>${escapeXml(payload.uniqueInvoiceCode)}</cbc:ID>`,
    `    </cac:DocumentReference>`,
    `  </cac:DocumentResponse>`,
    `</ApplicationResponse>`,
  ];
  return lines.join("\n");
}

export type ParseStatusMessageResult =
  { ok: true; message: StatusMessagePayload } | { ok: false; error: string };

/** Safely parses an incoming UBL status XML payload (blocks DTD/XXE and enforces 2 MB cap). */
export function parseStatusMessageXml(
  input: string | Buffer,
): ParseStatusMessageResult {
  const buf = typeof input === "string" ? Buffer.from(input, "utf8") : input;
  if (buf.byteLength === 0) {
    return { ok: false, error: "Empty status XML payload." };
  }
  if (buf.byteLength > MAX_STATUS_XML_BYTES) {
    return {
      ok: false,
      error: `Status XML exceeds maximum allowed size of ${MAX_STATUS_XML_BYTES} bytes.`,
    };
  }
  const xml = buf.toString("utf8");
  if (/<!\s*(DOCTYPE|ENTITY)\b/i.test(xml)) {
    return {
      ok: false,
      error: "DTD/ENTITY declarations are rejected for security (XXE guard).",
    };
  }

  let parsed: Record<string, unknown>;
  try {
    const parser = new XMLParser({
      ignoreAttributes: true,
      processEntities: false,
      parseTagValue: false,
      removeNSPrefix: true,
    });
    parsed = parser.parse(xml) as Record<string, unknown>;
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Malformed XML.",
    };
  }

  const root = parsed.ApplicationResponse as
    Record<string, unknown> | undefined;
  if (!root || typeof root !== "object") {
    return {
      ok: false,
      error: "Missing UBL ApplicationResponse root element.",
    };
  }

  const externalEventId = textOf(root.ID);
  const effectiveDate = textOf(root.IssueDate);
  const versionRaw = textOf(root.VersionID);
  const docResp = root.DocumentResponse as Record<string, unknown> | undefined;
  const response = docResp?.Response as Record<string, unknown> | undefined;
  const docRef = docResp?.DocumentReference as
    Record<string, unknown> | undefined;
  const responseCode = textOf(response?.ResponseCode);
  const uniqueInvoiceCode = textOf(docRef?.ID);
  const reason = textOf(response?.Description) ?? null;
  const dueDate = textOf(response?.EffectiveDate) ?? null;

  if (
    !externalEventId ||
    !uniqueInvoiceCode ||
    !effectiveDate ||
    !responseCode
  ) {
    return {
      ok: false,
      error:
        "Missing required status fields (ID, IssueDate, ResponseCode, DocumentReference/ID).",
    };
  }
  if (!isValidIsoDate(effectiveDate)) {
    return {
      ok: false,
      error: "Invalid IssueDate format (expected YYYY-MM-DD).",
    };
  }
  if (dueDate !== null && !isValidIsoDate(dueDate)) {
    return {
      ok: false,
      error: "Invalid dueDate format (expected YYYY-MM-DD).",
    };
  }

  const mappedEvent =
    CODE_TO_EVENT_MAP[responseCode] ??
    (STATUS_EVENT_TYPES.includes(responseCode as EinvoicingStatusEventType) &&
    responseCode !== "ISSUED"
      ? (responseCode as StatusMessagePayload["eventType"])
      : undefined);
  if (!mappedEvent) {
    return {
      ok: false,
      error: `Unsupported status ResponseCode '${responseCode}'.`,
    };
  }

  let sequenceNo: number | null = null;
  if (versionRaw !== undefined && versionRaw !== "") {
    const n = Number(versionRaw);
    if (!Number.isInteger(n) || n < 1) {
      return {
        ok: false,
        error: "VersionID (sequenceNo) must be a positive integer.",
      };
    }
    sequenceNo = n;
  }

  return {
    ok: true,
    message: {
      uniqueInvoiceCode,
      eventType: mappedEvent,
      effectiveDate,
      dueDate,
      reason,
      externalEventId,
      sequenceNo,
    },
  };
}
