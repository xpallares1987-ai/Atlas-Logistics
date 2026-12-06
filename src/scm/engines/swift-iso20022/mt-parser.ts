/**
 * @file mt-parser.ts
 * @description Pure SWIFT MT block and tag parser for MT103 Customer Credit
 * Transfers and MT700 Documentary Credits.
 * @module @atlas/scm/engines/swift-iso20022/mt-parser
 * @see {@link docs/adr/0040-financial-settlement-automated-clearing-and-outbox-event-bus.md}
 */

import type {
  ChargeBearerCode,
  ParsedMt103,
  ParsedMt700,
  ParsedPartyDetails,
  SwiftHeaderBlock1,
  SwiftHeaderBlock2,
  SwiftMtMessage,
} from "./types.js";
import { parseSwiftDate } from "./xml-utils.js";

// ============================================================================
// 1. SWIFT MT BLOCK & TAG PARSING ENGINE
// ============================================================================

/**
 * Parses raw SWIFT MT message into structured blocks ({1:...}{2:...}{3:...}{4:...}{5:...}).
 */
export function parseSwiftMtMessage(rawInput: string): SwiftMtMessage {
  const normalized = rawInput.trim();
  const tagMap = new Map<string, string[]>();

  // 1. Extract Block 1
  let block1: SwiftHeaderBlock1 | undefined;
  const b1Match = normalized.match(
    /\{1:([A-Z])([0-9]{2})([A-Z0-9]{12})([0-9]{4})([0-9]{6})\}/,
  );
  if (b1Match) {
    block1 = {
      applicationId: b1Match[1],
      serviceId: b1Match[2],
      logicalTerminalAddress: b1Match[3],
      sessionNumber: b1Match[4],
      sequenceNumber: b1Match[5],
    };
  }

  // 2. Extract Block 2
  let block2: SwiftHeaderBlock2 | undefined;
  const b2InputMatch = normalized.match(
    /\{2:I([0-9]{3})([A-Z0-9]{12})([A-Z]?)\}/,
  );
  const b2OutputMatch = normalized.match(
    /\{2:O([0-9]{3})[0-9]{4}[0-9]{6}([A-Z0-9]{12})([A-Z]?)\}/,
  );

  if (b2InputMatch) {
    block2 = {
      direction: "INPUT",
      messageType: b2InputMatch[1],
      destinationBic: b2InputMatch[2],
      priority: (b2InputMatch[3] as "S" | "N" | "U") || "N",
    };
  } else if (b2OutputMatch) {
    block2 = {
      direction: "OUTPUT",
      messageType: b2OutputMatch[1],
      destinationBic: b2OutputMatch[2],
      priority: (b2OutputMatch[3] as "S" | "N" | "U") || "N",
    };
  }

  // 3. Extract Block 3 User Header (Linear Search without ReDoS)
  let bankingPriority: string | undefined;
  const b3Start = normalized.indexOf("{3:{108:");
  if (b3Start !== -1) {
    const valStart = b3Start + 8;
    const b3End = normalized.indexOf("}}", valStart);
    if (b3End !== -1) {
      bankingPriority = normalized.substring(valStart, b3End).trim();
    }
  }

  // 4. Extract Block 4 Body Payload (Linear Search without ReDoS)
  let rawBody = "";
  const b4Start = normalized.indexOf("{4:");
  if (b4Start !== -1) {
    let contentStart = b4Start + 3;
    if (normalized.startsWith("\r\n", contentStart)) {
      contentStart += 2;
    } else if (normalized.startsWith("\n", contentStart)) {
      contentStart += 1;
    }
    const b4End = normalized.indexOf("-}", contentStart);
    rawBody = (
      b4End !== -1
        ? normalized.substring(contentStart, b4End)
        : normalized.substring(contentStart)
    ).trim();
  } else {
    // If no block wrapper, treat entire input as Block 4 body
    rawBody = normalized;
  }

  // 5. Parse Tagged Fields (:tag:value)
  const lines = rawBody.split(/\r?\n/);
  let currentTag: string | null = null;
  let currentValLines: string[] = [];

  for (const line of lines) {
    const tagMatch = line.match(/^:([0-9]{2}[A-Z]?):(.*)$/);
    if (tagMatch) {
      if (currentTag) {
        const existing = tagMap.get(currentTag) || [];
        existing.push(currentValLines.join("\n").trim());
        tagMap.set(currentTag, existing);
      }
      currentTag = tagMatch[1];
      currentValLines = [tagMatch[2]];
    } else if (currentTag) {
      currentValLines.push(line);
    }
  }

  if (currentTag) {
    const existing = tagMap.get(currentTag) || [];
    existing.push(currentValLines.join("\n").trim());
    tagMap.set(currentTag, existing);
  }

  return {
    block1,
    block2,
    bankingPriority,
    rawBody,
    tagMap,
  };
}

/**
 * Parses party field lines (account, name, and address lines).
 */
export function parsePartyLines(lines: string[]): ParsedPartyDetails {
  let accountOrIban: string | undefined;
  let name = "";
  const addressLines: string[] = [];

  const remainingLines: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("/") && !accountOrIban) {
      accountOrIban = trimmed.replace(/^\//, "").trim();
    } else {
      remainingLines.push(trimmed);
    }
  }

  if (remainingLines.length > 0) {
    name = remainingLines[0];
    addressLines.push(...remainingLines.slice(1));
  }

  return {
    accountOrIban,
    name: name || "UNKNOWN PARTY",
    addressLines,
  };
}

/**
 * Parses and validates SWIFT MT103 message content.
 */
export function parseSwiftMt103(rawMt: string): ParsedMt103 {
  const parsedMsg = parseSwiftMtMessage(rawMt);
  const tags = parsedMsg.tagMap;

  // Tag :20: Sender Reference
  const senderReference = tags.get("20")?.[0] || "REF-UNKNOWN";

  // Tag :23B: Bank Operation Code
  const bankOperationCode = tags.get("23B")?.[0] || "CRED";

  // Tag :32A: Value Date, Currency, Amount (e.g. "260324EUR125000,50")
  const tag32a = tags.get("32A")?.[0] || "";
  const dateStr = tag32a.slice(0, 6);
  const currency = tag32a.slice(6, 9) || "EUR";
  const amountRaw = tag32a.slice(9).replace(",", ".");
  const instructedAmount = parseFloat(amountRaw) || 0;
  const valueDate = parseSwiftDate(dateStr);

  // Tag :50A: or :50K: Ordering Customer
  const tag50k = tags.get("50K")?.[0] || tags.get("50A")?.[0] || "";
  const orderingCustomer = parsePartyLines(tag50k.split("\n"));

  // Tag :52A: Ordering Institution BIC
  const orderingInstitutionBic = tags.get("52A")?.[0]?.trim();

  // Tag :57A: Beneficiary Bank BIC
  const accountWithInstitutionBic = tags.get("57A")?.[0]?.trim();

  // Tag :59: or :59A: Beneficiary Customer
  const tag59 = tags.get("59")?.[0] || tags.get("59A")?.[0] || "";
  const beneficiaryCustomer = parsePartyLines(tag59.split("\n"));

  // Tag :70: Remittance Information
  const remittanceInformation = tags.get("70")?.[0];

  // Tag :71A: Details of Charges
  const rawCharges = (tags.get("71A")?.[0] || "SHA").toUpperCase();
  const chargeDetails: ChargeBearerCode =
    rawCharges === "BEN" || rawCharges === "OUR" ? rawCharges : "SHA";

  return {
    senderReference,
    bankOperationCode,
    valueDate,
    currency,
    instructedAmount,
    orderingCustomer,
    orderingInstitutionBic,
    accountWithInstitutionBic,
    beneficiaryCustomer,
    remittanceInformation,
    chargeDetails,
  };
}

/**
 * Parses and validates SWIFT MT700 (Documentary Credit) message content.
 */
export function parseSwiftMt700(rawMt: string): ParsedMt700 {
  const parsedMsg = parseSwiftMtMessage(rawMt);
  const tags = parsedMsg.tagMap;

  const documentaryCreditNumber = tags.get("20")?.[0] || "LC-REF-UNKNOWN";
  const sequenceOfTotal = tags.get("27")?.[0];
  const formOfCredit = tags.get("40A")?.[0] || "IRREVOCABLE";

  const rawIssue = tags.get("31C")?.[0] || "";
  const issueDate = parseSwiftDate(rawIssue);

  const rawExpiry = tags.get("31D")?.[0] || "";
  const expiryDate = parseSwiftDate(rawExpiry.slice(0, 6));
  const expiryPlace = rawExpiry.slice(6).trim();

  const applicant = parsePartyLines((tags.get("50")?.[0] || "").split("\n"));
  const beneficiary = parsePartyLines((tags.get("59")?.[0] || "").split("\n"));

  // Tag :32B: Currency and Amount (e.g. "USD500000,00")
  const tag32b = tags.get("32B")?.[0] || "";
  const currency = tag32b.slice(0, 3) || "USD";
  const creditAmount = parseFloat(tag32b.slice(3).replace(",", ".")) || 0;

  const tolerancePercentage = tags.get("39A")?.[0];
  const tag41a = tags.get("41A")?.[0] || "";
  const availableLines = tag41a.split("\n");
  const availableWithBankBic = availableLines[0]?.trim();
  const availableBy = availableLines[1]?.trim() || "BY PAYMENT";

  const partialShipmentsAllowed =
    (tags.get("43P")?.[0] || "").toUpperCase() !== "PROHIBITED";
  const transhipmentAllowed =
    (tags.get("43T")?.[0] || "").toUpperCase() !== "PROHIBITED";

  const portOfLoading = tags.get("44E")?.[0] || tags.get("44A")?.[0];
  const portOfDischarge = tags.get("44F")?.[0] || tags.get("44B")?.[0];

  const rawLatestShipment = tags.get("44C")?.[0] || "";
  const latestShipmentDate = rawLatestShipment
    ? parseSwiftDate(rawLatestShipment)
    : undefined;

  const descriptionOfGoods = tags.get("45A")?.[0] || "";
  const documentsRequired = (tags.get("46A")?.[0] || "")
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
  const additionalConditions = tags.get("47A")?.[0]
    ? tags
        .get("47A")![0]
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean)
    : undefined;

  return {
    documentaryCreditNumber,
    sequenceOfTotal,
    formOfCredit,
    issueDate,
    expiryDate,
    expiryPlace,
    applicant,
    beneficiary,
    currency,
    creditAmount,
    tolerancePercentage,
    availableWithBankBic,
    availableBy,
    partialShipmentsAllowed,
    transhipmentAllowed,
    portOfLoading,
    portOfDischarge,
    latestShipmentDate,
    descriptionOfGoods,
    documentsRequired,
    additionalConditions,
  };
}
