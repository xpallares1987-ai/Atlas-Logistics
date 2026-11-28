import { describe, it, expect, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "../src/db/index.js";
import * as schema from "../src/db/schema/index.js";
import { UnionRegistrySurrenderService } from "../src/modules/fueleu/union-registry-surrender.service.js";
import { UnionRegistryXmlService } from "../src/modules/fueleu/union-registry-xml.service.js";

describe("EU ETS Union Registry Surrender & MOHA Ledger (Dir. 2023/959 / Reg. 2019/1122)", () => {
  const createdAccountIds: string[] = [];
  const createdTransactionIds: string[] = [];
  const createdVoyageIds: string[] = [];

  afterAll(async () => {
    // Scoped test teardown preserving seed fixtures (AGENTS.md)
    for (const txId of createdTransactionIds) {
      await db
        .delete(schema.unionRegistryTransactions)
        .where(eq(schema.unionRegistryTransactions.id, txId));
    }
    for (const accId of createdAccountIds) {
      await db
        .delete(schema.unionRegistryAccounts)
        .where(eq(schema.unionRegistryAccounts.id, accId));
    }
    for (const vId of createdVoyageIds) {
      await db
        .delete(schema.marineVoyages)
        .where(eq(schema.marineVoyages.id, vId));
    }
  });

  it("should generate a valid Commission Delegated Regulation 2019/1122 XML with SHA-256 digest", () => {
    const { xmlContent, sha256Digest } =
      UnionRegistryXmlService.generateTransactionXml({
        transactionReference: "URTI-ES-2026-SURR-TEST01",
        transactionType: "SURRENDER_COMPLIANCE",
        executionTimestamp: "2026-09-30T10:00:00Z",
        sourceAccountIdentifier: "EU-100-7412-0-88-MOHA-ES",
        sourceAccountType: "MARITIME_OPERATOR_HOLDING_ACCOUNT",
        administeringMemberState: "ES",
        administeringAuthorityName: "MITECO (España)",
        destinationAccountIdentifier: "EU-SURRENDER-ACCOUNT-ES",
        euaAmountTonnes: 150.25,
        euaUnitPriceEur: 75.0,
        totalFinancialValueEur: 11268.75,
        reportingYear: 2026,
        vesselImo: "9811012",
        vesselName: "Atlas Mediterranean",
        voyageReference: "VOY-2026-MED-TEST",
        grossEmissionsTco2eq: 150.25,
        phaseInRate: 1.0,
      });

    expect(xmlContent).toContain("<URTI>URTI-ES-2026-SURR-TEST01</URTI>");
    expect(xmlContent).toContain(
      "<TransactionType>SURRENDER_COMPLIANCE</TransactionType>",
    );
    expect(xmlContent).toContain("<UnitType>EUA</UnitType>");
    expect(xmlContent).toContain("<QuantityTonnes>150.250</QuantityTonnes>");
    expect(xmlContent).toContain("<VesselIMO>9811012</VesselIMO>");
    expect(xmlContent).toContain(
      "<SurrenderStatus>SETTLED_COMPLIANT</SurrenderStatus>",
    );
    expect(sha256Digest).toHaveLength(64); // Valid SHA-256 hexadecimal string
  });

  it("should preflight voyage emissions surrender against MOHA account balance", async () => {
    // 1. Create a dedicated test MOHA account
    const testAccountId = `moha_test_${Date.now()}`;
    createdAccountIds.push(testAccountId);

    await db.insert(schema.unionRegistryAccounts).values({
      id: testAccountId,
      accountIdentifier: `EU-TEST-${Date.now().toString().slice(-6)}-MOHA`,
      accountType: "MARITIME_OPERATOR_HOLDING_ACCOUNT",
      operatorCompanyId: "c-1",
      administeringMemberState: "ES",
      administeringAuthorityName: "MITECO Test",
      authorizedRepresentativeName: "Test Officer",
      authorizedRepresentativeEmail: "officer@test.com",
      euaActiveBalanceTonnes: 300.0,
      complianceStatus: "COMPLIANT",
      registryStatus: "ACTIVE_OPEN",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    const preflight =
      await UnionRegistrySurrenderService.preflightVoyageSurrender({
        voyageId: "voy_2026_01",
        sourceAccountId: testAccountId,
        customEuaPrice: 75.0,
      });

    expect(preflight.voyageId).toBe("voy_2026_01");
    expect(preflight.sourceMohaAccountId).toBe(testAccountId);
    expect(preflight.statutorySurrenderObligationEuaTonnes).toBe(268.09);
    expect(preflight.currentActiveEuaBalanceTonnes).toBe(300.0);
    expect(preflight.hasSufficientEuaBalance).toBe(true);
    expect(preflight.balanceDeficitTonnes).toBe(0);
  });

  it("should execute two-phase atomic EUA surrender and update MOHA ledger in SQLite WAL", async () => {
    // 1. Create MOHA account with sufficient balance
    const testAccountId = `moha_exec_test_${Date.now()}`;
    createdAccountIds.push(testAccountId);

    await db.insert(schema.unionRegistryAccounts).values({
      id: testAccountId,
      accountIdentifier: `EU-EXEC-${Date.now().toString().slice(-6)}-MOHA`,
      accountType: "MARITIME_OPERATOR_HOLDING_ACCOUNT",
      operatorCompanyId: "c-1",
      administeringMemberState: "ES",
      administeringAuthorityName: "MITECO Exec",
      authorizedRepresentativeName: "Exec Officer",
      authorizedRepresentativeEmail: "exec@test.com",
      euaActiveBalanceTonnes: 500.0,
      euaSurrenderedTotalTonnes: 0.0,
      complianceStatus: "COMPLIANT",
      registryStatus: "ACTIVE_OPEN",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    // 2. Execute surrender for voy_2026_01 (268.09 EUA)
    const surrenderResult =
      await UnionRegistrySurrenderService.executeSurrender({
        voyageId: "voy_2026_01",
        sourceAccountId: testAccountId,
        customEuaPrice: 75.0,
      });

    createdTransactionIds.push(surrenderResult.transactionId);

    expect(surrenderResult.success).toBe(true);
    expect(surrenderResult.surrenderedEuaTonnes).toBe(268.09);
    expect(surrenderResult.remainingActiveBalanceTonnes).toBe(
      Number((500.0 - 268.09).toFixed(3)),
    );
    expect(surrenderResult.urti).toContain("URTI-ES-2026-SURR-");

    // 3. Verify DB state of MOHA account
    const updatedAccount =
      await UnionRegistrySurrenderService.getAccountById(testAccountId);
    expect(updatedAccount?.euaActiveBalanceTonnes).toBe(
      surrenderResult.remainingActiveBalanceTonnes,
    );
    expect(updatedAccount?.euaSurrenderedTotalTonnes).toBe(268.09);

    // 4. Verify transaction in ledger
    const tx = await UnionRegistrySurrenderService.getTransactionById(
      surrenderResult.transactionId,
    );
    expect(tx).toBeDefined();
    expect(tx?.transactionType).toBe("SURRENDER_COMPLIANCE");
    expect(tx?.xmlAuditDigestSha256).toBe(surrenderResult.xmlAuditDigestSha256);
  });

  it("should reject surrender when MOHA account has insufficient EUA balance", async () => {
    // 1. Create MOHA account with insufficient balance (50 EUA < 268.09 EUA needed)
    const testAccountId = `moha_deficit_test_${Date.now()}`;
    createdAccountIds.push(testAccountId);

    await db.insert(schema.unionRegistryAccounts).values({
      id: testAccountId,
      accountIdentifier: `EU-DEFICIT-${Date.now().toString().slice(-6)}-MOHA`,
      accountType: "MARITIME_OPERATOR_HOLDING_ACCOUNT",
      operatorCompanyId: "c-1",
      administeringMemberState: "ES",
      administeringAuthorityName: "MITECO Deficit",
      authorizedRepresentativeName: "Deficit Officer",
      authorizedRepresentativeEmail: "deficit@test.com",
      euaActiveBalanceTonnes: 50.0,
      complianceStatus: "COMPLIANT",
      registryStatus: "ACTIVE_OPEN",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    await expect(
      UnionRegistrySurrenderService.executeSurrender({
        voyageId: "voy_2026_01",
        sourceAccountId: testAccountId,
      }),
    ).rejects.toThrow(/Insufficient EUA balance/);
  });

  it("should allow depositing EUAs into MOHA account and record purchase transaction", async () => {
    const testAccountId = `moha_dep_test_${Date.now()}`;
    createdAccountIds.push(testAccountId);

    await db.insert(schema.unionRegistryAccounts).values({
      id: testAccountId,
      accountIdentifier: `EU-DEP-${Date.now().toString().slice(-6)}-MOHA`,
      accountType: "MARITIME_OPERATOR_HOLDING_ACCOUNT",
      operatorCompanyId: "c-1",
      administeringMemberState: "ES",
      administeringAuthorityName: "MITECO Dep",
      authorizedRepresentativeName: "Dep Officer",
      authorizedRepresentativeEmail: "dep@test.com",
      euaActiveBalanceTonnes: 100.0,
      complianceStatus: "COMPLIANT",
      registryStatus: "ACTIVE_OPEN",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    const depositResult = await UnionRegistrySurrenderService.depositEua({
      accountId: testAccountId,
      amountTonnes: 250.0,
      unitPriceEur: 75.0,
    });

    createdTransactionIds.push(depositResult.transactionId);

    expect(depositResult.success).toBe(true);
    expect(depositResult.newActiveBalanceTonnes).toBe(350.0);
    expect(depositResult.totalFinancialValueEur).toBe(18750.0);

    const updated =
      await UnionRegistrySurrenderService.getAccountById(testAccountId);
    expect(updated?.euaActiveBalanceTonnes).toBe(350.0);
  });
});
