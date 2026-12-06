/**
 * @file types.ts
 * @description Domain interfaces and parsed structures for SWIFT MT (MT103/MT700)
 * and ISO 20022 MX (pain.001, pacs.008, tsmt.019, camt.053, head.001) messaging.
 * @module @atlas/scm/engines/swift-iso20022/types
 * @see {@link docs/adr/0040-financial-settlement-automated-clearing-and-outbox-event-bus.md}
 */

// ============================================================================
// 1. DOMAIN INTERFACES & PARSED DATA STRUCTURES
// ============================================================================

export type ChargeBearerCode = "BEN" | "OUR" | "SHA";

export type CreditDebitCode = "CRDT" | "DBIT";

export interface SwiftHeaderBlock1 {
  applicationId: string; // "F"
  serviceId: string; // "01"
  logicalTerminalAddress: string; // 12 chars
  sessionNumber: string; // 4 digits
  sequenceNumber: string; // 6 digits
}

export interface SwiftHeaderBlock2 {
  direction: "INPUT" | "OUTPUT";
  messageType: string; // e.g. "103", "700"
  destinationBic: string;
  priority?: "S" | "N" | "U";
}

export interface SwiftMtMessage {
  block1?: SwiftHeaderBlock1;
  block2?: SwiftHeaderBlock2;
  bankingPriority?: string; // Block 3 {108:...}
  rawBody: string; // Block 4 payload
  tagMap: Map<string, string[]>;
}

export interface ParsedPartyDetails {
  accountOrIban?: string;
  name: string;
  addressLines: string[];
  bic?: string;
}

export interface ParsedMt103 {
  senderReference: string; // Tag :20:
  bankOperationCode: string; // Tag :23B: (e.g. "CRED")
  valueDate: string; // YYYY-MM-DD (converted from YYMMDD in :32A:)
  currency: string; // ISO 4217 (from :32A:)
  instructedAmount: number; // Decimal (from :32A:)
  orderingCustomer: ParsedPartyDetails; // Tag :50A: or :50K:
  orderingInstitutionBic?: string; // Tag :52A:
  intermediaryBic?: string; // Tag :56A:
  accountWithInstitutionBic?: string; // Tag :57A: (Beneficiary Bank)
  beneficiaryCustomer: ParsedPartyDetails; // Tag :59: or :59A:
  remittanceInformation?: string; // Tag :70:
  chargeDetails: ChargeBearerCode; // Tag :71A: (BEN, OUR, SHA)
}

export interface ParsedMt700 {
  documentaryCreditNumber: string; // Tag :20:
  sequenceOfTotal?: string; // Tag :27:
  formOfCredit: string; // Tag :40A: (e.g. "IRREVOCABLE")
  issueDate: string; // YYYY-MM-DD (from :31C:)
  expiryDate: string; // YYYY-MM-DD (from :31D:)
  expiryPlace: string; // (from :31D:)
  applicant: ParsedPartyDetails; // Tag :50:
  beneficiary: ParsedPartyDetails; // Tag :59:
  currency: string; // Tag :32B:
  creditAmount: number; // Tag :32B:
  tolerancePercentage?: string; // Tag :39A: e.g. "05/05"
  availableWithBankBic?: string; // Tag :41A:
  availableBy: string; // Tag :41A: (e.g. "BY PAYMENT", "BY DEF PAYMENT")
  draftsAt?: string; // Tag :42C:
  partialShipmentsAllowed: boolean; // Tag :43P: (ALLOWED / CONDITIONAL)
  transhipmentAllowed: boolean; // Tag :43T:
  portOfLoading?: string; // Tag :44E: or :44A:
  portOfDischarge?: string; // Tag :44F: or :44B:
  latestShipmentDate?: string; // Tag :44C:
  descriptionOfGoods: string; // Tag :45A:
  documentsRequired: string[]; // Tag :46A:
  additionalConditions?: string[]; // Tag :47A:
}

export interface StatementEntry {
  entryReference: string;
  creditDebitIndicator: CreditDebitCode;
  amount: number;
  currency: string;
  bookingDate: string; // YYYY-MM-DD
  debtorName?: string;
  creditorName?: string;
  remittanceInfo?: string;
}

export interface BankStatementInput {
  statementId: string;
  electronicSequenceNumber: number;
  creationDateTime: string; // ISO-8601
  accountIban: string;
  accountCurrency: string;
  accountServicerBic: string;
  openingBalance: {
    amount: number;
    currency: string;
    date: string;
  };
  closingBalance: {
    amount: number;
    currency: string;
    date: string;
  };
  entries: StatementEntry[];
}

export interface BusinessApplicationHeaderInput {
  messageDefinitionIdentifier: string; // e.g. "pain.001.001.09" or "pacs.008.001.08"
  businessMessageIdentifier: string;
  creationDate?: string;
  senderBic: string;
  receiverBic: string;
}

export interface ParsedCamt053Entry {
  amount: number;
  currency: string;
  creditDebitIndicator: "CRDT" | "DBIT";
  bookingDate: string;
  endToEndId?: string;
  entryReference?: string;
  remittanceInfo?: string;
}

export interface ParsedCamt053 {
  messageId: string;
  creationDateTime: string;
  statementId: string;
  electronicSequenceNumber?: number;
  accountIban: string;
  accountCurrency: string;
  accountServicerBic?: string;
  entries: ParsedCamt053Entry[];
}
