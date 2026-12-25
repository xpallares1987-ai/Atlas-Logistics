/**
 * @file shipment-file-ebl.spec.ts
 * @description End-to-end flow of the eBL of a shipment file transport
 * document (ADR 0092, delivery 3). The spec seeds its own `test_e2e_ebl_*`
 * company, user and passkey policy (no step-up for eBL release), creates a
 * file with a SEA leg, a primary shipment and an issued EBL HBL through the
 * API, then drives the UI: open the eBL drawer, verify the chain, endorse to a
 * bank and surrender. Teardown deletes only the rows this spec created; the
 * canonical seed is never touched.
 * @module tests/e2e/shipment-file-ebl
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { randomBytes } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { db } from "../../src/db/index.js";
import {
  companies,
  fileLinks,
  mletrTransferableRecords,
  shipments,
  tenantSecurityPolicies,
  users,
} from "../../src/db/schema/index.js";
import { hashPassword } from "../../src/lib/auth.js";
import { deleteTestShipmentFiles } from "../helpers/shipment-file-cleanup.js";

// ==== 1. FIXTURES ====

const API_URL = process.env.VITE_API_URL || "http://127.0.0.1:3001";
const suffix = randomBytes(5).toString("hex");
const companyId = `test_e2e_ebl_co_${suffix}`;
const userId = `test_e2e_ebl_user_${suffix}`;
const email = `${userId}@example.test`;
const password = `E2e-${randomBytes(9).toString("hex")}`;
const fileIds: string[] = [];
const shipmentIds: string[] = [];

/** Logs the test user in; the session cookie lands in the page's context. */
async function login(page: Page): Promise<void> {
  const res = await page.request.post(`${API_URL}/api/auth/login`, {
    data: { email, password },
  });
  expect(res.ok(), `login: ${res.status()}`).toBe(true);
}

/** Creates a file with a SEA leg, a primary shipment and an issued EBL HBL. */
async function createIssuedEbl(
  page: Page,
): Promise<{ fileId: string; documentNumber: string }> {
  const api = page.request;
  const file = await api.post(`${API_URL}/api/files`, {
    data: {
      role: "FORWARDER",
      actingFor: "BUYER",
      incotermRule: "EXW",
      incotermNamedPlace: "Valencia",
      title: "test_e2e_ebl_file",
    },
  });
  expect(file.status()).toBe(201);
  const fileId = (await file.json()).file.id as string;
  fileIds.push(fileId);

  const shipmentId = `test_e2e_ebl_sh_${fileId}`;
  shipmentIds.push(shipmentId);
  await db.insert(shipments).values({
    id: shipmentId,
    status: "ACTIVE",
    serviceType: "SEA",
    companyId,
  });
  await db.insert(fileLinks).values({
    id: `test_e2e_ebl_link_${fileId}`,
    fileId,
    companyId,
    linkRole: "PRIMARY_SHIPMENT",
    shipmentId,
  });

  const leg = await api.post(`${API_URL}/api/files/${fileId}/legs`, {
    data: { segmentCode: "MAIN_CARRIAGE", mode: "SEA" },
  });
  expect(leg.status()).toBe(201);
  const legId = (await leg.json()).id as string;

  const doc = await api.post(`${API_URL}/api/files/${fileId}/documents`, {
    data: {
      level: "HOUSE",
      documentType: "HBL",
      issuedByAtlas: true,
      releaseType: "EBL",
      fromLegId: legId,
      toLegId: legId,
    },
  });
  expect(doc.status()).toBe(201);
  const docId = (await doc.json()).id as string;
  const issued = await api.post(
    `${API_URL}/api/files/${fileId}/documents/${docId}/issue`,
  );
  expect(issued.status()).toBe(200);
  const documentNumber = (await issued.json()).number as string;
  expect(documentNumber).toBeTruthy();
  return { fileId, documentNumber };
}

async function assertNoBlockingA11yViolations(
  page: Page,
  include: string,
): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .include(include)
    .analyze();
  const blocking = results.violations.filter(
    (v) => v.impact === "critical" || v.impact === "serious",
  );
  expect(
    blocking.map((v) => ({ id: v.id, help: v.help })),
    "WCAG 2.1 AA blocking violations in the eBL drawer",
  ).toEqual([]);
}

// ==== 2. SPEC ====

test.describe.serial("ADR 0092 shipment file eBL", () => {
  test.beforeAll(async () => {
    await db
      .insert(companies)
      .values({ id: companyId, name: `Test E2E eBL Co ${suffix}` });
    await db.insert(users).values({
      id: userId,
      companyId,
      email,
      hashedPassword: await hashPassword(password),
      role: "ADMIN",
    });
    await db.insert(tenantSecurityPolicies).values({
      id: `test_e2e_ebl_policy_${suffix}`,
      companyId,
      requirePasskeyForEblRelease: false,
    });
  });

  test.afterAll(async () => {
    await deleteTestShipmentFiles(fileIds);
    if (shipmentIds.length > 0) {
      await db
        .delete(mletrTransferableRecords)
        .where(inArray(mletrTransferableRecords.shipmentId, shipmentIds));
      await db.delete(shipments).where(inArray(shipments.id, shipmentIds));
    }
    await db
      .delete(tenantSecurityPolicies)
      .where(eq(tenantSecurityPolicies.companyId, companyId));
    await db.delete(users).where(eq(users.id, userId));
    await db.delete(companies).where(eq(companies.id, companyId));
  });

  test("endorses an issued eBL to a bank, then surrenders it", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await login(page);
    const { fileId, documentNumber } = await createIssuedEbl(page);

    await page.goto(`/files/${fileId}`, { waitUntil: "domcontentloaded" });
    const panel = page.getByRole("region", { name: "Transport documents" });
    const row = panel.getByRole("listitem").filter({ hasText: documentNumber });
    await expect(row).toBeVisible({ timeout: 20_000 });

    // Open the drawer: the shipper holds the title after issue.
    await row.getByRole("button", { name: "Electronic B/L" }).click();
    // The drawer is named after the document; its eBL part is a region.
    const drawer = page.getByRole("dialog", {
      name: new RegExp(documentNumber),
    });
    const ebl = drawer.getByRole("region", { name: "Electronic B/L" });
    await expect(ebl).toBeVisible();
    // Terms in order: holder, holder role, record status, transfers.
    const facts = ebl.getByRole("definition");
    await expect(ebl.getByRole("listitem")).toHaveCount(1);
    await expect(facts.nth(1)).toHaveText("Shipper");
    await expect(facts.nth(2)).toHaveText("Issued");

    await ebl.getByRole("button", { name: "Verify chain" }).click();
    await expect(ebl.getByRole("status")).toContainText(
      "Chain verified: 1 blocks intact.",
    );
    await assertNoBlockingA11yViolations(page, "[role=dialog]");

    // Endorse to a bank: the holder role reads "Bank".
    await ebl.getByRole("button", { name: "Endorse" }).click();
    const endorse = page.getByRole("dialog", { name: "Endorse the eBL" });
    await endorse.getByLabel("New holder", { exact: true }).fill("Test Bank");
    await endorse.getByLabel("New holder's role").selectOption("BANK");
    await endorse.getByRole("button", { name: "Endorse" }).click();
    await expect(endorse).toBeHidden();
    await expect(ebl.getByRole("listitem")).toHaveCount(2);
    await expect(facts.nth(0)).toHaveText("Test Bank");
    await expect(facts.nth(1)).toHaveText("Bank");

    // Surrender with no step-up (the company policy waives it): released.
    await ebl.getByRole("button", { name: "Surrender" }).click();
    const surrender = page.getByRole("dialog", { name: "Surrender the eBL" });
    await surrender.getByRole("button", { name: "Surrender" }).click();
    await expect(surrender).toBeHidden();
    await expect(facts.nth(2)).toHaveText("Surrendered");
    await drawer.getByRole("button", { name: "Close" }).click();
    await expect(drawer).toBeHidden();
    await expect(row).toContainText("Released");
  });
});
