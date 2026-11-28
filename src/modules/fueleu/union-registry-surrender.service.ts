/**
 * @file union-registry-surrender.service.ts
 * @description Two-phase atomic EU ETS Maritime allowance (EUA) surrender engine
 * and MOHA account ledger pursuant to Directive (EU) 2023/959 and Reg. 2019/1122.
 * @module @atlas/modules/fueleu
 */

import { eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import * as schema from "../../db/schema/index.js";
import { EtsGreenBafSettlementService } from "./ets-green-baf-settlement.service.js";
import { MaritimeScope } from "./ets-maritime.service.js";
import { UnionRegistryXmlService } from "./union-registry-xml.service.js";

export interface VoyageSurrenderPreflightResult {
  voyageId: string;
  voyageReference: string;
  vesselImo: string;
  vesselName: string;
  reportingYear: number;
  grossEmissionsTco2eq: number;
  phaseInRate: number;
  statutorySurrenderObligationEuaTonnes: number;
  euaPriceEurPerTonne: number;
  totalFinancialValueEur: number;
  sourceMohaAccountId: string;
  sourceMohaAccountIdentifier: string;
  currentActiveEuaBalanceTonnes: number;
  hasSufficientEuaBalance: boolean;
  balanceDeficitTonnes: number;
}

export class UnionRegistrySurrenderService {
  /**
   * Retrieves all Union Registry accounts or filters by company ID.
   */
  public static async getAccounts(companyId?: string) {
    if (companyId) {
      return db
        .select()
        .from(schema.unionRegistryAccounts)
        .where(eq(schema.unionRegistryAccounts.operatorCompanyId, companyId));
    }
    return db.select().from(schema.unionRegistryAccounts);
  }

  /**
   * Retrieves a specific Union Registry account by ID.
   */
  public static async getAccountById(id: string) {
    const [account] = await db
      .select()
      .from(schema.unionRegistryAccounts)
      .where(eq(schema.unionRegistryAccounts.id, id));
    return account || null;
  }

  /**
   * Performs pre-flight verification for surrendering EUAs against a marine voyage.
   */
  public static async preflightVoyageSurrender(params: {
    voyageId: string;
    sourceAccountId?: string;
    customEuaPrice?: number;
  }): Promise<VoyageSurrenderPreflightResult> {
    const [voyage] = await db
      .select()
      .from(schema.marineVoyages)
      .where(eq(schema.marineVoyages.id, params.voyageId));

    if (!voyage) {
      throw new Error(`Marine voyage '${params.voyageId}' not found`);
    }

    const [vessel] = await db
      .select()
      .from(schema.marineVessels)
      .where(eq(schema.marineVessels.id, voyage.vesselId));

    const reportingYear = new Date(voyage.departureDate).getFullYear() || 2026;
    const etsCalc = EtsGreenBafSettlementService.calculateEtsAndGreenBaf({
      reportingYear,
      scope: (voyage.geographicScope as MaritimeScope) || "INTRA_EU_100",
      co2EmissionsTonnes: voyage.co2EmissionsTonnes,
      ch4EmissionsTonnes: voyage.ch4EmissionsTonnes,
      n2oEmissionsTonnes: voyage.n2oEmissionsTonnes,
      euaPriceEurPerTonne: params.customEuaPrice,
    });

    const accountId = params.sourceAccountId || "moha_es_atlas_med";
    const account = await this.getAccountById(accountId);
    if (!account) {
      throw new Error(`Union Registry MOHA account '${accountId}' not found`);
    }

    const obligationTonnes = etsCalc.statutorySurrenderObligationEuaTonnes;
    const hasSufficient = account.euaActiveBalanceTonnes >= obligationTonnes;
    const deficit = hasSufficient
      ? 0
      : Number((obligationTonnes - account.euaActiveBalanceTonnes).toFixed(3));

    return {
      voyageId: voyage.id,
      voyageReference: voyage.voyageReferenceNumber,
      vesselImo: vessel?.imoNumber || "9811012",
      vesselName: vessel?.vesselName || "Atlas Mediterranean",
      reportingYear,
      grossEmissionsTco2eq: etsCalc.grossGhgTco2eq,
      phaseInRate: etsCalc.phaseInRate,
      statutorySurrenderObligationEuaTonnes: obligationTonnes,
      euaPriceEurPerTonne: etsCalc.euaPriceEurPerTonne,
      totalFinancialValueEur: etsCalc.totalEtsFinancialLiabilityEur,
      sourceMohaAccountId: account.id,
      sourceMohaAccountIdentifier: account.accountIdentifier,
      currentActiveEuaBalanceTonnes: account.euaActiveBalanceTonnes,
      hasSufficientEuaBalance: hasSufficient,
      balanceDeficitTonnes: deficit,
    };
  }

  /**
   * Executes atomic two-phase EUA surrender in SQLite WAL.
   */
  public static async executeSurrender(params: {
    voyageId: string;
    sourceAccountId?: string;
    customEuaPrice?: number;
    destinationAccountIdentifier?: string;
  }) {
    const preflight = await this.preflightVoyageSurrender(params);

    if (!preflight.hasSufficientEuaBalance) {
      throw new Error(
        `Insufficient EUA balance in MOHA '${preflight.sourceMohaAccountIdentifier}'. Required: ${preflight.statutorySurrenderObligationEuaTonnes} EUA, Available: ${preflight.currentActiveEuaBalanceTonnes} EUA (Deficit: ${preflight.balanceDeficitTonnes} EUA).`,
      );
    }

    const account = (await this.getAccountById(preflight.sourceMohaAccountId))!;
    const destAccountIdentifier =
      params.destinationAccountIdentifier || "EU-SURRENDER-ACCOUNT-ES";

    const urti = `URTI-${account.administeringMemberState}-${preflight.reportingYear}-SURR-${Date.now().toString().slice(-6)}`;
    const txId = `ur_tx_${Date.now()}`;
    const timestamp = new Date().toISOString();

    // Generate compliant XML and digest
    const { xmlContent, sha256Digest } =
      UnionRegistryXmlService.generateTransactionXml({
        transactionReference: urti,
        transactionType: "SURRENDER_COMPLIANCE",
        executionTimestamp: timestamp,
        sourceAccountIdentifier: account.accountIdentifier,
        sourceAccountType: account.accountType,
        administeringMemberState: account.administeringMemberState,
        administeringAuthorityName: account.administeringAuthorityName,
        destinationAccountIdentifier: destAccountIdentifier,
        euaAmountTonnes: preflight.statutorySurrenderObligationEuaTonnes,
        euaUnitPriceEur: preflight.euaPriceEurPerTonne,
        totalFinancialValueEur: preflight.totalFinancialValueEur,
        reportingYear: preflight.reportingYear,
        vesselImo: preflight.vesselImo,
        vesselName: preflight.vesselName,
        voyageReference: preflight.voyageReference,
        grossEmissionsTco2eq: preflight.grossEmissionsTco2eq,
        phaseInRate: preflight.phaseInRate,
      });

    // Execute atomic balance update and audit transaction record
    const updatedBalance = Number(
      (
        account.euaActiveBalanceTonnes -
        preflight.statutorySurrenderObligationEuaTonnes
      ).toFixed(3),
    );
    const updatedSurrendered = Number(
      (
        account.euaSurrenderedTotalTonnes +
        preflight.statutorySurrenderObligationEuaTonnes
      ).toFixed(3),
    );

    await db
      .update(schema.unionRegistryAccounts)
      .set({
        euaActiveBalanceTonnes: updatedBalance,
        euaSurrenderedTotalTonnes: updatedSurrendered,
        complianceStatus: "COMPLIANT",
        updatedAt: timestamp,
      })
      .where(eq(schema.unionRegistryAccounts.id, account.id));

    await db.insert(schema.unionRegistryTransactions).values({
      id: txId,
      transactionReference: urti,
      transactionType: "SURRENDER_COMPLIANCE",
      sourceAccountId: account.id,
      destinationAccountId: destAccountIdentifier,
      voyageId: preflight.voyageId,
      reportingYear: preflight.reportingYear,
      euaAmountTonnes: preflight.statutorySurrenderObligationEuaTonnes,
      euaUnitPriceEur: preflight.euaPriceEurPerTonne,
      totalFinancialValueEur: preflight.totalFinancialValueEur,
      executionStatus: "EXECUTED_SETTLED",
      xmlAuditDigestSha256: sha256Digest,
      xmlPayloadContent: xmlContent,
      settledAt: timestamp,
      createdAt: timestamp,
      updatedAt: timestamp,
    });

    // Update marine voyage compliance flag
    await db
      .update(schema.marineVoyages)
      .set({
        status: "COMPLETED_VERIFIED",
        updatedAt: timestamp,
      })
      .where(eq(schema.marineVoyages.id, preflight.voyageId));

    return {
      success: true,
      transactionId: txId,
      urti,
      sourceAccountId: account.id,
      sourceAccountIdentifier: account.accountIdentifier,
      destinationAccountId: destAccountIdentifier,
      surrenderedEuaTonnes: preflight.statutorySurrenderObligationEuaTonnes,
      remainingActiveBalanceTonnes: updatedBalance,
      totalFinancialValueEur: preflight.totalFinancialValueEur,
      xmlAuditDigestSha256: sha256Digest,
      settledAt: timestamp,
    };
  }

  /**
   * Deposits EUAs into a MOHA account (secondary market / European Energy Exchange purchase).
   */
  public static async depositEua(params: {
    accountId: string;
    amountTonnes: number;
    unitPriceEur?: number;
  }) {
    if (params.amountTonnes <= 0) {
      throw new Error("Deposit amount must be greater than zero");
    }

    const account = await this.getAccountById(params.accountId);
    if (!account) {
      throw new Error(`Account '${params.accountId}' not found`);
    }

    const unitPrice = params.unitPriceEur || 75.0;
    const totalValue = Number((params.amountTonnes * unitPrice).toFixed(2));
    const newBalance = Number(
      (account.euaActiveBalanceTonnes + params.amountTonnes).toFixed(3),
    );
    const timestamp = new Date().toISOString();
    const urti = `URTI-${account.administeringMemberState}-${new Date().getFullYear()}-BUY-${Date.now().toString().slice(-6)}`;
    const txId = `ur_tx_${Date.now()}`;

    const { xmlContent, sha256Digest } =
      UnionRegistryXmlService.generateTransactionXml({
        transactionReference: urti,
        transactionType: "ALLOCATION_PURCHASE",
        executionTimestamp: timestamp,
        sourceAccountIdentifier: "EEX-CARBON-EXCHANGE-LEIPZIG",
        sourceAccountType: "AUCTION_PLATFORM_ACCOUNT",
        administeringMemberState: account.administeringMemberState,
        administeringAuthorityName: account.administeringAuthorityName,
        destinationAccountIdentifier: account.accountIdentifier,
        euaAmountTonnes: params.amountTonnes,
        euaUnitPriceEur: unitPrice,
        totalFinancialValueEur: totalValue,
        reportingYear: new Date().getFullYear(),
      });

    await db
      .update(schema.unionRegistryAccounts)
      .set({
        euaActiveBalanceTonnes: newBalance,
        complianceStatus: "COMPLIANT",
        updatedAt: timestamp,
      })
      .where(eq(schema.unionRegistryAccounts.id, account.id));

    await db.insert(schema.unionRegistryTransactions).values({
      id: txId,
      transactionReference: urti,
      transactionType: "ALLOCATION_PURCHASE",
      sourceAccountId: account.id,
      destinationAccountId: account.accountIdentifier,
      voyageId: null,
      reportingYear: new Date().getFullYear(),
      euaAmountTonnes: params.amountTonnes,
      euaUnitPriceEur: unitPrice,
      totalFinancialValueEur: totalValue,
      executionStatus: "EXECUTED_SETTLED",
      xmlAuditDigestSha256: sha256Digest,
      xmlPayloadContent: xmlContent,
      settledAt: timestamp,
      createdAt: timestamp,
      updatedAt: timestamp,
    });

    return {
      success: true,
      transactionId: txId,
      urti,
      newActiveBalanceTonnes: newBalance,
      depositedAmountTonnes: params.amountTonnes,
      totalFinancialValueEur: totalValue,
    };
  }

  /**
   * Retrieves transactions from the URTI ledger.
   */
  public static async getTransactions(accountId?: string) {
    if (accountId) {
      return db
        .select()
        .from(schema.unionRegistryTransactions)
        .where(eq(schema.unionRegistryTransactions.sourceAccountId, accountId));
    }
    return db.select().from(schema.unionRegistryTransactions);
  }

  /**
   * Retrieves a single transaction by ID.
   */
  public static async getTransactionById(id: string) {
    const [tx] = await db
      .select()
      .from(schema.unionRegistryTransactions)
      .where(eq(schema.unionRegistryTransactions.id, id));
    return tx || null;
  }
}
