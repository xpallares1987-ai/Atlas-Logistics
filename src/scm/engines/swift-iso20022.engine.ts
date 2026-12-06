/**
 * @file swift-iso20022.engine.ts
 * @description Barrel re-exporting pure domain types, XML utilities, SWIFT MT
 * parsers, and ISO 20022 MX translators from `swift-iso20022/`.
 * @module @atlas/scm/engines/swift-iso20022
 * @see {@link docs/adr/0040-financial-settlement-automated-clearing-and-outbox-event-bus.md}
 */

export type {
  BankStatementInput,
  BusinessApplicationHeaderInput,
  ChargeBearerCode,
  CreditDebitCode,
  ParsedCamt053,
  ParsedCamt053Entry,
  ParsedMt103,
  ParsedMt700,
  ParsedPartyDetails,
  StatementEntry,
  SwiftHeaderBlock1,
  SwiftHeaderBlock2,
  SwiftMtMessage,
} from "./swift-iso20022/types.js";

export {
  escapeXml,
  formatXmlAmount,
  parseSwiftDate,
} from "./swift-iso20022/xml-utils.js";

export {
  parsePartyLines,
  parseSwiftMt103,
  parseSwiftMt700,
  parseSwiftMtMessage,
} from "./swift-iso20022/mt-parser.js";

export {
  buildBusinessApplicationHeaderXml,
  generateCamt053Xml,
  parseCamt053Xml,
  translateMt103ToPacs008Xml,
  translateMt103ToPain001Xml,
  translateMt700ToTsmt019Xml,
} from "./swift-iso20022/iso-translator.js";
