/**
 * @file union-registry-xml.service.ts
 * @description Generates official Union Registry XML transaction documents pursuant to
 * Commission Delegated Regulation (EU) 2019/1122 and Directive 2003/87/EC (EU ETS Maritime).
 * @module @atlas/modules/fueleu
 */

import { createHash } from "node:crypto";

export interface UnionRegistryTransactionXmlParams {
  transactionReference: string; // URTI
  transactionType:
    | "SURRENDER_COMPLIANCE"
    | "ALLOCATION_PURCHASE"
    | "INTERNAL_TRANSFER"
    | "SURPLUS_SALE";
  executionTimestamp: string;
  sourceAccountIdentifier: string;
  sourceAccountType: string;
  administeringMemberState: string;
  administeringAuthorityName: string;
  destinationAccountIdentifier: string;
  euaAmountTonnes: number;
  euaUnitPriceEur: number;
  totalFinancialValueEur: number;
  reportingYear: number;
  vesselImo?: string;
  vesselName?: string;
  voyageReference?: string;
  grossEmissionsTco2eq?: number;
  phaseInRate?: number;
}

export class UnionRegistryXmlService {
  /**
   * Generates a canonical, schema-conforming Union Registry XML document.
   */
  public static generateTransactionXml(
    params: UnionRegistryTransactionXmlParams,
  ): {
    xmlContent: string;
    sha256Digest: string;
  } {
    const xmlContent = `<?xml version="1.0" encoding="UTF-8"?>
<UnionRegistryTransaction xmlns="urn:eu:ec:clima:registry:v2019"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xsi:schemaLocation="urn:eu:ec:clima:registry:v2019 UnionRegistry_v2.xsd">
  <Header>
    <URTI>${params.transactionReference}</URTI>
    <TransactionType>${params.transactionType}</TransactionType>
    <ExecutionTimestamp>${params.executionTimestamp}</ExecutionTimestamp>
    <RegulatoryBasis>Directive 2003/87/EC as amended by Directive (EU) 2023/959</RegulatoryBasis>
  </Header>
  <TransferringAccount>
    <AccountIdentifier>${params.sourceAccountIdentifier}</AccountIdentifier>
    <AccountType>${params.sourceAccountType}</AccountType>
    <AdministeringMemberState>${params.administeringMemberState}</AdministeringMemberState>
    <CompetentAuthority>${params.administeringAuthorityName}</CompetentAuthority>
  </TransferringAccount>
  <AcquiringAccount>
    <AccountIdentifier>${params.destinationAccountIdentifier}</AccountIdentifier>
    <AccountType>SURRENDER_ACCOUNT</AccountType>
    <Jurisdiction>EUROPEAN_UNION_CENTRAL</Jurisdiction>
  </AcquiringAccount>
  <UnitBlockDetails>
    <UnitType>EUA</UnitType>
    <ApplicableCommitmentPeriod>CP3</ApplicableCommitmentPeriod>
    <QuantityTonnes>${params.euaAmountTonnes.toFixed(3)}</QuantityTonnes>
    <SettlementPriceEurPerTonne>${params.euaUnitPriceEur.toFixed(2)}</SettlementPriceEurPerTonne>
    <TotalFinancialSettlementValueEur>${params.totalFinancialValueEur.toFixed(2)}</TotalFinancialSettlementValueEur>
    <ReportingPeriodYear>${params.reportingYear}</ReportingPeriodYear>
  </UnitBlockDetails>
  <MaritimeComplianceDetails>
    <VesselIMO>${params.vesselImo || "N/A"}</VesselIMO>
    <VesselName>${escapeXml(params.vesselName || "N/A")}</VesselName>
    <VoyageReference>${params.voyageReference || "N/A"}</VoyageReference>
    <GrossEmissionsTco2eq>${(params.grossEmissionsTco2eq || 0).toFixed(3)}</GrossEmissionsTco2eq>
    <StatutoryPhaseInRate>${(params.phaseInRate || 1.0).toFixed(2)}</StatutoryPhaseInRate>
    <SurrenderedAllowancesEua>${params.euaAmountTonnes.toFixed(3)}</SurrenderedAllowancesEua>
    <SurrenderStatus>SETTLED_COMPLIANT</SurrenderStatus>
  </MaritimeComplianceDetails>
</UnionRegistryTransaction>`;

    const sha256Digest = createHash("sha256")
      .update(xmlContent, "utf8")
      .digest("hex");

    return {
      xmlContent,
      sha256Digest,
    };
  }
}

function escapeXml(unsafe: string): string {
  return unsafe
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}
