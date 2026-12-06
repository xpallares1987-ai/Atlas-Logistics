/**
 * @file iso-translator.ts
 * @description ISO 20022 MX XML document builders (pain.001.001.09, pacs.008.001.08,
 * tsmt.019.001.01, camt.053.001.08, head.001.001.02) and camt.053 XML statement parser.
 * @module @atlas/scm/engines/swift-iso20022/iso-translator
 * @see {@link docs/adr/0040-financial-settlement-automated-clearing-and-outbox-event-bus.md}
 */

import type {
  BankStatementInput,
  BusinessApplicationHeaderInput,
  ChargeBearerCode,
  ParsedCamt053,
  ParsedCamt053Entry,
  ParsedMt103,
  ParsedMt700,
} from "./types.js";
import {
  escapeXml,
  extractAllXmlBlocks,
  extractXmlBlock,
  formatXmlAmount,
} from "./xml-utils.js";

// ============================================================================
// 1. ISO 20022 MX XML GENERATION ENGINES
// ============================================================================

/**
 * Maps SWIFT MT103 charge details code (:71A:) to ISO 20022 ChargeBearerType1Code.
 */
function mapChargeBearerToIsoCode(
  chargeDetails: ChargeBearerCode,
): "CRED" | "DEBT" | "SHAR" {
  if (chargeDetails === "BEN") return "CRED";
  if (chargeDetails === "OUR") return "DEBT";
  return "SHAR";
}

/**
 * Translates parsed SWIFT MT103 into compliant ISO 20022 pain.001.001.09
 * (Customer Credit Transfer Initiation) XML document.
 */
export function translateMt103ToPain001Xml(
  mt103: ParsedMt103,
  messageId = `MSG-ATLAS-${Date.now()}`,
): string {
  const creationDate = new Date().toISOString();
  const chargeBearerXml = mapChargeBearerToIsoCode(mt103.chargeDetails);

  return `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.09">
  <CstmrCdtTrfInitn>
    <GrpHdr>
      <MsgId>${escapeXml(messageId)}</MsgId>
      <CreDtTm>${escapeXml(creationDate)}</CreDtTm>
      <NbOfTxs>1</NbOfTxs>
      <InitgPty>
        <Nm>${escapeXml(mt103.orderingCustomer.name)}</Nm>
      </InitgPty>
    </GrpHdr>
    <PmtInf>
      <PmtInfId>PMT-${escapeXml(mt103.senderReference)}</PmtInfId>
      <PmtMtd>TRF</PmtMtd>
      <ReqdExctnDt>
        <Dt>${escapeXml(mt103.valueDate)}</Dt>
      </ReqdExctnDt>
      <Dbtr>
        <Nm>${escapeXml(mt103.orderingCustomer.name)}</Nm>
        <PstlAdr>
          ${mt103.orderingCustomer.addressLines.map((line) => `<AdrLine>${escapeXml(line)}</AdrLine>`).join("\n          ")}
        </PstlAdr>
      </Dbtr>
      <DbtrAcct>
        <Id>
          <IBAN>${escapeXml(mt103.orderingCustomer.accountOrIban || "ES0000000000000000000000")}</IBAN>
        </Id>
      </DbtrAcct>
      <DbtrAgt>
        <FinInstnId>
          <BICFI>${escapeXml(mt103.orderingInstitutionBic || "ATLAESMMXXX")}</BICFI>
        </FinInstnId>
      </DbtrAgt>
      <ChrgBr>${chargeBearerXml}</ChrgBr>
      <CdtTrfTxInf>
        <PmtId>
          <EndToEndId>${escapeXml(mt103.senderReference)}</EndToEndId>
        </PmtId>
        <Amt>
          <InstdAmt Ccy="${escapeXml(mt103.currency)}">${formatXmlAmount(mt103.instructedAmount)}</InstdAmt>
        </Amt>
        <CdtrAgt>
          <FinInstnId>
            <BICFI>${escapeXml(mt103.accountWithInstitutionBic || "NOTPROVIDED")}</BICFI>
          </FinInstnId>
        </CdtrAgt>
        <Cdtr>
          <Nm>${escapeXml(mt103.beneficiaryCustomer.name)}</Nm>
          <PstlAdr>
            ${mt103.beneficiaryCustomer.addressLines.map((line) => `<AdrLine>${escapeXml(line)}</AdrLine>`).join("\n            ")}
          </PstlAdr>
        </Cdtr>
        <CdtrAcct>
          <Id>
            <IBAN>${escapeXml(mt103.beneficiaryCustomer.accountOrIban || "ES9999999999999999999999")}</IBAN>
          </Id>
        </CdtrAcct>
        ${
          mt103.remittanceInformation
            ? `<RmtInf>
          <Ustrd>${escapeXml(mt103.remittanceInformation)}</Ustrd>
        </RmtInf>`
            : ""
        }
      </CdtTrfTxInf>
    </PmtInf>
  </CstmrCdtTrfInitn>
</Document>`;
}

/**
 * Translates parsed SWIFT MT103 into compliant ISO 20022 pacs.008.001.08
 * (Financial Institution Customer Credit Transfer) XML document.
 */
export function translateMt103ToPacs008Xml(
  mt103: ParsedMt103,
  messageId = `PACS008-${Date.now()}`,
): string {
  const creationDate = new Date().toISOString();
  const chargeBearerXml = mapChargeBearerToIsoCode(mt103.chargeDetails);

  return `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pacs.008.001.08">
  <FIToFICstmrCdtTrf>
    <GrpHdr>
      <MsgId>${escapeXml(messageId)}</MsgId>
      <CreDtTm>${escapeXml(creationDate)}</CreDtTm>
      <NbOfTxs>1</NbOfTxs>
      <SttlmInf>
        <SttlmMtd>CLRG</SttlmMtd>
      </SttlmInf>
    </GrpHdr>
    <CdtTrfTxInf>
      <PmtId>
        <EndToEndId>${escapeXml(mt103.senderReference)}</EndToEndId>
        <TxId>TX-${escapeXml(mt103.senderReference)}</TxId>
      </PmtId>
      <IntrBkSttlmAmt Ccy="${escapeXml(mt103.currency)}">${formatXmlAmount(mt103.instructedAmount)}</IntrBkSttlmAmt>
      <IntrBkSttlmDt>${escapeXml(mt103.valueDate)}</IntrBkSttlmDt>
      <ChrgBr>${chargeBearerXml}</ChrgBr>
      <Dbtr>
        <Nm>${escapeXml(mt103.orderingCustomer.name)}</Nm>
      </Dbtr>
      <DbtrAcct>
        <Id>
          <IBAN>${escapeXml(mt103.orderingCustomer.accountOrIban || "ES0000000000000000000000")}</IBAN>
        </Id>
      </DbtrAcct>
      <DbtrAgt>
        <FinInstnId>
          <BICFI>${escapeXml(mt103.orderingInstitutionBic || "ATLAESMMXXX")}</BICFI>
        </FinInstnId>
      </DbtrAgt>
      <CdtrAgt>
        <FinInstnId>
          <BICFI>${escapeXml(mt103.accountWithInstitutionBic || "NOTPROVIDED")}</BICFI>
        </FinInstnId>
      </CdtrAgt>
      <Cdtr>
        <Nm>${escapeXml(mt103.beneficiaryCustomer.name)}</Nm>
      </Cdtr>
      <CdtrAcct>
        <Id>
          <IBAN>${escapeXml(mt103.beneficiaryCustomer.accountOrIban || "ES9999999999999999999999")}</IBAN>
        </Id>
      </CdtrAcct>
      ${
        mt103.remittanceInformation
          ? `<RmtInf>
        <Ustrd>${escapeXml(mt103.remittanceInformation)}</Ustrd>
      </RmtInf>`
          : ""
      }
    </CdtTrfTxInf>
  </FIToFICstmrCdtTrf>
</Document>`;
}

/**
 * Translates parsed SWIFT MT700 (Documentary Letter of Credit) into compliant
 * ISO 20022 tsmt.019.001.01 (Trade Services Management / Baseline Presentation) XML document.
 */
export function translateMt700ToTsmt019Xml(
  mt700: ParsedMt700,
  messageId = `TSMT-${Date.now()}`,
): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:tsmt.019.001.01">
  <InitlBaselineSubmissn>
    <SubmissnId>
      <Id>${escapeXml(messageId)}</Id>
      <CreDtTm>${new Date().toISOString()}</CreDtTm>
    </SubmissnId>
    <SubmitrTxRef>
      <Id>${escapeXml(mt700.documentaryCreditNumber)}</Id>
    </SubmitrTxRef>
    <DocCdtDtls>
      <DocCdtId>${escapeXml(mt700.documentaryCreditNumber)}</DocCdtId>
      <FormOfCdt>${escapeXml(mt700.formOfCredit)}</FormOfCdt>
      <DtOfIssnc>${escapeXml(mt700.issueDate)}</DtOfIssnc>
      <DtAndPlcOfXprtn>
        <Dt>${escapeXml(mt700.expiryDate)}</Dt>
        <Plc>${escapeXml(mt700.expiryPlace)}</Plc>
      </DtAndPlcOfXprtn>
      <Applcnt>
        <Nm>${escapeXml(mt700.applicant.name)}</Nm>
      </Applcnt>
      <Bnfcy>
        <Nm>${escapeXml(mt700.beneficiary.name)}</Nm>
      </Bnfcy>
      <Amt Ccy="${escapeXml(mt700.currency)}">${formatXmlAmount(mt700.creditAmount)}</Amt>
      <ShipmntDtls>
        <PartlShipmnt>${mt700.partialShipmentsAllowed ? "true" : "false"}</PartlShipmnt>
        <TrnsShipmnt>${mt700.transhipmentAllowed ? "true" : "false"}</TrnsShipmnt>
        ${mt700.portOfLoading ? `<PlcOfRct>${escapeXml(mt700.portOfLoading)}</PlcOfRct>` : ""}
        ${mt700.portOfDischarge ? `<PlcOfDlvry>${escapeXml(mt700.portOfDischarge)}</PlcOfDlvry>` : ""}
        ${mt700.latestShipmentDate ? `<LatstShipmntDt>${escapeXml(mt700.latestShipmentDate)}</LatstShipmntDt>` : ""}
      </ShipmntDtls>
      <GoodsDesc>${escapeXml(mt700.descriptionOfGoods)}</GoodsDesc>
      <DocsReqrd>
        ${mt700.documentsRequired.map((doc) => `<DocDesc>${escapeXml(doc)}</DocDesc>`).join("\n        ")}
      </DocsReqrd>
    </DocCdtDtls>
  </InitlBaselineSubmissn>
</Document>`;
}

/**
 * Generates an ISO 20022 camt.053.001.08 (Bank-to-Customer Statement) XML document.
 */
export function generateCamt053Xml(statement: BankStatementInput): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08">
  <BkToCstmrStmt>
    <GrpHdr>
      <MsgId>STMT-${escapeXml(statement.statementId)}</MsgId>
      <CreDtTm>${escapeXml(statement.creationDateTime)}</CreDtTm>
    </GrpHdr>
    <Stmt>
      <Id>${escapeXml(statement.statementId)}</Id>
      <ElctrncSeqNb>${statement.electronicSequenceNumber}</ElctrncSeqNb>
      <Acct>
        <Id>
          <IBAN>${escapeXml(statement.accountIban)}</IBAN>
        </Id>
        <Ccy>${escapeXml(statement.accountCurrency)}</Ccy>
        <Svcr>
          <FinInstnId>
            <BICFI>${escapeXml(statement.accountServicerBic)}</BICFI>
          </FinInstnId>
        </Svcr>
      </Acct>
      <Bal>
        <Tp>
          <CdOrPrtry>
            <Cd>OPBD</Cd>
          </CdOrPrtry>
        </Tp>
        <Amt Ccy="${escapeXml(statement.openingBalance.currency)}">${formatXmlAmount(statement.openingBalance.amount)}</Amt>
        <CdtDbtInd>${statement.openingBalance.amount >= 0 ? "CRDT" : "DBIT"}</CdtDbtInd>
        <Dt>
          <Dt>${escapeXml(statement.openingBalance.date)}</Dt>
        </Dt>
      </Bal>
      <Bal>
        <Tp>
          <CdOrPrtry>
            <Cd>CLBD</Cd>
          </CdOrPrtry>
        </Tp>
        <Amt Ccy="${escapeXml(statement.closingBalance.currency)}">${formatXmlAmount(statement.closingBalance.amount)}</Amt>
        <CdtDbtInd>${statement.closingBalance.amount >= 0 ? "CRDT" : "DBIT"}</CdtDbtInd>
        <Dt>
          <Dt>${escapeXml(statement.closingBalance.date)}</Dt>
        </Dt>
      </Bal>
      ${statement.entries
        .map(
          (entry) => `<Ntry>
        <Amt Ccy="${escapeXml(entry.currency)}">${formatXmlAmount(entry.amount)}</Amt>
        <CdtDbtInd>${entry.creditDebitIndicator}</CdtDbtInd>
        <Sts>BOOK</Sts>
        <BookgDt>
          <Dt>${escapeXml(entry.bookingDate)}</Dt>
        </BookgDt>
        <NtryDtls>
          <TxDtls>
            <Refs>
              <EndToEndId>${escapeXml(entry.entryReference)}</EndToEndId>
            </Refs>
            ${
              entry.remittanceInfo
                ? `<RmtInf>
              <Ustrd>${escapeXml(entry.remittanceInfo)}</Ustrd>
            </RmtInf>`
                : ""
            }
          </TxDtls>
        </NtryDtls>
      </Ntry>`,
        )
        .join("\n      ")}
    </Stmt>
  </BkToCstmrStmt>
</Document>`;
}

/**
 * Builds standard ISO 20022 Business Application Header (head.001.001.02)
 * for SWIFT Alliance Lite2 and EBICS 3.0 envelopes.
 */
export function buildBusinessApplicationHeaderXml(
  input: BusinessApplicationHeaderInput,
): string {
  const creDt = input.creationDate || new Date().toISOString();
  return `<?xml version="1.0" encoding="UTF-8"?>
<AppHdr xmlns="urn:iso:std:iso:20022:tech:xsd:head.001.001.02">
  <Fr>
    <FIId>
      <FinInstnId>
        <BICFI>${escapeXml(input.senderBic)}</BICFI>
      </FinInstnId>
    </FIId>
  </Fr>
  <To>
    <FIId>
      <FinInstnId>
        <BICFI>${escapeXml(input.receiverBic)}</BICFI>
      </FinInstnId>
    </FIId>
  </To>
  <BizMsgIdr>${escapeXml(input.businessMessageIdentifier)}</BizMsgIdr>
  <MsgDefIdr>${escapeXml(input.messageDefinitionIdentifier)}</MsgDefIdr>
  <CreDt>${escapeXml(creDt)}</CreDt>
</AppHdr>`;
}

// ============================================================================
// 2. ISO 20022 CAMT.053 XML STATEMENT PARSER
// ============================================================================

/**
 * Parses compliant ISO 20022 camt.053.001.08 XML statement payload into structured records.
 */
export function parseCamt053Xml(xml: string): ParsedCamt053 {
  const getTagValue = (source: string, tagName: string): string => {
    const match = source.match(new RegExp(`<${tagName}>([^<]+)</${tagName}>`));
    return match ? match[1].trim() : "";
  };

  const messageId = getTagValue(xml, "MsgId");
  const creationDateTime = getTagValue(xml, "CreDtTm");

  const stmtBody = extractXmlBlock(xml, "Stmt") ?? xml;

  const statementId = getTagValue(stmtBody, "Id");
  const seqNbStr = getTagValue(stmtBody, "ElctrncSeqNb");
  const electronicSequenceNumber = seqNbStr
    ? parseInt(seqNbStr, 10)
    : undefined;

  const acctBody = extractXmlBlock(stmtBody, "Acct") ?? stmtBody;

  const accountIban = getTagValue(acctBody, "IBAN");
  const accountCurrency = getTagValue(acctBody, "Ccy");
  const accountServicerBic = getTagValue(acctBody, "BICFI");

  const entries: ParsedCamt053Entry[] = [];
  const entryChunks = extractAllXmlBlocks(stmtBody, "Ntry");

  for (const entryChunk of entryChunks) {
    const amtMatch = entryChunk.match(/<Amt\s+Ccy="([^"]+)">([^<]+)<\/Amt>/);
    const currency = amtMatch ? amtMatch[1] : accountCurrency || "EUR";
    const amount = amtMatch ? parseFloat(amtMatch[2]) : 0;

    const indStr = getTagValue(entryChunk, "CdtDbtInd");
    const creditDebitIndicator: "CRDT" | "DBIT" =
      indStr === "DBIT" ? "DBIT" : "CRDT";

    const bookingDate = getTagValue(entryChunk, "Dt");
    const endToEndId = getTagValue(entryChunk, "EndToEndId");
    const entryReference = getTagValue(entryChunk, "AcctSvcrRef") || endToEndId;
    const remittanceInfo = getTagValue(entryChunk, "Ustrd");

    entries.push({
      amount,
      currency,
      creditDebitIndicator,
      bookingDate,
      endToEndId: endToEndId || undefined,
      entryReference: entryReference || undefined,
      remittanceInfo: remittanceInfo || undefined,
    });
  }

  return {
    messageId,
    creationDateTime,
    statementId,
    electronicSequenceNumber,
    accountIban,
    accountCurrency,
    accountServicerBic: accountServicerBic || undefined,
    entries,
  };
}
