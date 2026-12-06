import { test, expect } from "@playwright/test";
import { loginAsAdmin } from "./helpers/auth";

test.describe("Passkeys Biometrics, FIDO2 & TOTP 2FA (/settings#security)", () => {
  test.beforeEach(async ({ page }) => {
    await loginAsAdmin(page);
  });

  test("should render Security Settings tab and Passkeys FIDO2 section", async ({
    page,
  }) => {
    await page.goto("/settings#security", { waitUntil: "domcontentloaded" });

    // Verify main Settings container is visible
    await expect(
      page
        .locator("h1:has-text('Configuración')")
        .or(page.locator("h1:has-text('Settings')")),
    ).toBeVisible({
      timeout: 15000,
    });

    // Ensure Security tab is active or click it
    const securityTabBtn = page
      .locator("button:has-text('Seguridad')")
      .or(page.locator("button:has-text('Security')"))
      .first();
    await securityTabBtn.click();

    // Verify Passkeys FIDO2 header
    await expect(
      page
        .locator("h3:has-text('Passkeys & Hardware Security Keys (FIDO2)')")
        .or(
          page.locator(
            "h3:has-text('Centro de Llaves Passkeys & Tokens de Seguridad (FIDO2)')",
          ),
        ),
    ).toBeVisible({ timeout: 10000 });

    // Verify registered devices or link new key action is displayed
    await expect(
      page
        .locator("text=YubiKey 5 NFC")
        .or(page.locator("button:has-text('Link New Key')"))
        .or(page.locator("button:has-text('Vincular Nueva Llave')"))
        .or(page.locator("text=Biometric Handshake Test"))
        .first(),
    ).toBeVisible({ timeout: 10000 });
  });

  test("should toggle Passkey linking modal and validate registration inputs", async ({
    page,
  }) => {
    await page.goto("/settings#security", { waitUntil: "domcontentloaded" });

    const securityTabBtn = page
      .locator("button:has-text('Seguridad')")
      .or(page.locator("button:has-text('Security')"))
      .first();
    await securityTabBtn.click();

    // Click "Link New Key"
    const addKeyBtn = page
      .locator("button:has-text('Link New Key')")
      .or(page.locator("button:has-text('Vincular Nueva Llave')"));
    await expect(addKeyBtn).toBeVisible({ timeout: 10000 });
    await addKeyBtn.click();

    // Verify form input and disabled submit button when empty
    await expect(
      page
        .locator("text=Register New FIDO2 / WebAuthn Device")
        .or(page.locator("text=Registrar Nuevo Dispositivo FIDO2 / WebAuthn")),
    ).toBeVisible();
    const completeBtn = page
      .locator("button:has-text('Complete FIDO2 Registration')")
      .or(page.locator("button:has-text('Completar Registro FIDO2')"));
    await expect(completeBtn).toBeVisible();
    await expect(completeBtn).toBeDisabled();

    // Filling a device name enables registration submit; Cancel hides the form
    const keyNameInput = page.locator(
      'input[placeholder="e.g. YubiKey 5 NFC Office"]',
    );
    await keyNameInput.fill("YubiKey 5C Office Test");
    await expect(completeBtn).toBeEnabled();

    await page.locator("button:has-text('Cancel')").click();
    await expect(
      page
        .locator("text=Register New FIDO2 / WebAuthn Device")
        .or(page.locator("text=Registrar Nuevo Dispositivo FIDO2 / WebAuthn")),
    ).not.toBeVisible();
  });

  test("should display TOTP 2FA secret, QR code, and Step-Up security policies", async ({
    page,
  }) => {
    await page.goto("/settings#security");

    const securityTabBtn = page
      .locator("button:has-text('Seguridad')")
      .or(page.locator("button:has-text('Security')"))
      .first();
    await securityTabBtn.click();

    // Verify TOTP Section
    const totpHeader = page
      .locator("h3:has-text('Two-Factor Authentication (TOTP RFC 6238)')")
      .or(
        page.locator(
          "h3:has-text('Autenticación en Dos Pasos (TOTP RFC 6238)')",
        ),
      );
    await expect(totpHeader).toBeVisible({ timeout: 10000 });

    // Enable 2FA switch if not already checked and wait for server-issued TOTP setup
    const totpContainer = page
      .locator("div.space-y-4", { has: totpHeader })
      .first();
    const totpToggle = totpContainer.locator("input[type='checkbox']").first();
    const switchLabel = totpContainer
      .locator("label:has(input[type='checkbox'])")
      .first();

    if ((await totpToggle.count()) > 0 && !(await totpToggle.isChecked())) {
      const setupResponsePromise = page.waitForResponse(
        (res) => res.url().includes("/api/auth/totp/setup") && res.ok(),
        { timeout: 15000 },
      );
      await switchLabel.click();
      await setupResponsePromise;

      // Verify server-issued QR Code, Base32 Secret Key, and Verify control
      await expect(page.locator('img[alt="TOTP QR Code"]')).toBeVisible({
        timeout: 10000,
      });
      await expect(
        page
          .locator("text=Base32 Secret Key:")
          .or(page.locator("text=Clave Secreta Base32:")),
      ).toBeVisible();
      await expect(page.locator("button:has-text('Verify')")).toBeVisible();
    } else {
      await expect(
        page.locator(
          "text=La autenticación en dos pasos está activa en tu cuenta.",
        ),
      ).toBeVisible();
    }

    // Verify Step-Up policy switches
    await expect(
      page
        .locator("h3:has-text('Step-Up Biometric Authorization Policies')")
        .or(
          page.locator(
            "h3:has-text('Políticas de Autorización Biométrica Reforzada (Step-Up)')",
          ),
        ),
    ).toBeVisible();
    await expect(
      page
        .locator("text=Customs Clearance & Declaration Release")
        .or(page.locator("text=Despacho y Pedimentos Aduanales (SAT / VUCEM)")),
    ).toBeVisible();
    await expect(
      page
        .locator("text=Endorsement & Transfer of Bills of Lading (e-BL MLETR)")
        .or(
          page.locator(
            "text=Endoso y Transferencia de Conocimientos de Embarque (e-BL MLETR)",
          ),
        ),
    ).toBeVisible();
    await expect(
      page
        .locator("text=Treasury Settlements & High-Value Payouts")
        .or(
          page.locator(
            "text=Liquidaciones y Pagos de Tesorería Superiores a Umbral",
          ),
        ),
    ).toBeVisible();

    // Verify save policy button
    await expect(
      page
        .locator("button:has-text('Save Security Policies')")
        .or(page.locator("button:has-text('Guardar Políticas de Seguridad')")),
    ).toBeVisible();
  });
});
