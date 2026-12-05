/**
 * @file edi-workbench.spec.ts
 * @description Playwright E2E suite verifying repaired EDI / DCSA 3.0 contracts
 * in EdiIntegrationModule (`/edi`):
 * - DCSA carrier simulator (`POST /api/dcsa/simulate-event`)
 * - EDI Studio AST parser (`POST /api/edi/parse` with `{ rawPayload }`)
 * - EDI Studio inbound processor (`POST /api/edi/inbound` with `{ rawPayload }`)
 * - EDI Outbound generator (`POST /api/edi/generate` for ANSI X12 304)
 */

import { test, expect, type Page } from "@playwright/test";
import { loginAsAdmin } from "./helpers/auth";

const SAMPLE_X12_214 =
  "ISA*00*          *00*          *ZZ*MAEU           *ZZ*ATLASLOG       *260324*1015*U*00401*000001001*0*P*>~GS*QM*MAEU*ATLASLOG*20260324*1015*1001*X*004010~ST*214*0001~B10*BK-E2E-1*PRO-E2E-1*MAEU~AT7*AF***20260324*1015~SE*4*0001~GE*1*1001~IEA*1*000001001~";

function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      errors.push(`console.error: ${msg.text()}`);
    }
  });
  return errors;
}

test.describe("EDI & DCSA 3.0 Workbench Live Contracts E2E", () => {
  test.beforeEach(async ({ page }) => {
    await loginAsAdmin(page);
  });

  test("DCSA simulate-event, EDI Studio parse/inbound, and EDI outbound generate succeed without 404 or console errors", async ({
    page,
  }) => {
    const errors = trackErrors(page);

    await page.goto("/edi", { waitUntil: "domcontentloaded" });
    await expect(
      page.locator("text=Consola Integral EDIFACT / ANSI X12 / DCSA 3.0"),
    ).toBeVisible({ timeout: 15000 });

    // 1. DCSA 3.0 Hub: simulate carrier event -> POST /api/dcsa/simulate-event (200)
    const simPromise = page.waitForResponse(
      (res) =>
        res.url().includes("/api/dcsa/simulate-event") &&
        res.request().method() === "POST",
    );
    await page
      .locator("button:has-text('Emitir Evento Carrier (con HMAC SHA-256)')")
      .click();
    const simRes = await simPromise;
    expect(simRes.status()).toBe(200);
    const simBody = (await simRes.json()) as { success?: boolean };
    expect(simBody.success).toBe(true);

    // 2. EDI Message Studio & Parser: parse + inbound -> POST /api/edi/parse & /api/edi/inbound (200)
    await page
      .locator("button:has-text('EDI Message Studio & Parser')")
      .click();
    const textarea = page.locator(
      "textarea[placeholder*='Pegue aquí el texto EDI']",
    );
    await textarea.fill(SAMPLE_X12_214);

    const parsePromise = page.waitForResponse(
      (res) =>
        res.url().includes("/api/edi/parse") &&
        res.request().method() === "POST",
    );
    await page.locator("button:has-text('Analizar AST')").click();
    const parseRes = await parsePromise;
    expect(parseRes.status()).toBe(200);
    const parseBody = (await parseRes.json()) as {
      success?: boolean;
      segmentsCount?: number;
    };
    expect(parseBody.success).toBe(true);
    expect(parseBody.segmentsCount).toBeGreaterThan(0);

    const inboundPromise = page.waitForResponse(
      (res) =>
        res.url().includes("/api/edi/inbound") &&
        res.request().method() === "POST",
    );
    await page.locator("button:has-text('Transmitir Inbound')").click();
    const inboundRes = await inboundPromise;
    expect(inboundRes.status()).toBe(200);
    const inboundBody = (await inboundRes.json()) as { success?: boolean };
    expect(inboundBody.success).toBe(true);

    // 3. Outbound Generator (304): POST /api/edi/generate (201)
    await page
      .locator("button:has-text('Generador Outbound (304/310/IFTMIN)')")
      .click();
    const generatePromise = page.waitForResponse(
      (res) =>
        res.url().includes("/api/edi/generate") &&
        res.request().method() === "POST",
    );
    await page
      .locator("button:has-text('Generar Documento EDI Outbound (304)')")
      .click();
    const generateRes = await generatePromise;
    expect(generateRes.status()).toBe(201);
    const generateBody = (await generateRes.json()) as {
      success?: boolean;
      data?: { rawPayload?: string; format?: string };
    };
    expect(generateBody.success).toBe(true);
    expect(generateBody.data?.format).toBe("304");
    expect(generateBody.data?.rawPayload).toContain("ISA*");

    expect(errors).toEqual([]);
  });
});
