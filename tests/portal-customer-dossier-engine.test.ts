/**
 * @file portal-customer-dossier-engine.test.ts
 * @description Pure unit tests for ADR 0089 Zero-Trust Customer Portal
 * Shipment Dossier Engine (e-POD Proof, Customs/CBAM Badges & Financial Masking).
 * @module @atlas/tests/portal-customer-dossier-engine
 * @see {@link docs/adr/0089-zero-trust-customer-portal-delivery-proof-and-ar-visibility.md}
 */

import { describe, expect, it } from "vitest";
import {
  buildCustomerShipmentDossier,
  type BuildCustomerDossierInput,
} from "../src/scm/engines/portal-customer-dossier.engine.js";

function makeBaseInput(
  overrides: Partial<BuildCustomerDossierInput> = {},
): BuildCustomerDossierInput {
  return {
    shipmentId: "sh_portal_01",
    trackingNumber: "TRK-PORTAL-01",
    shipmentStatus: "DELIVERED",
    origin: "Barcelona, ES",
    destination: "Lyon, FR",
    consignment: {
      consignmentNumber: "CMR-2026-00891",
      status: "DELIVERED",
      deliveryDateIso: "2026-12-13T10:00:00.000Z",
      signatureChainSha256: "a".repeat(64),
      consigneeRemarks: "Delivered intact on dock 3",
      signatoryName: "Atlas Test Receiver",
    },
    clearances: [
      {
        mrn: "26ES0008010089001",
        status: "LEVANTE_RELEASED",
        isCbamApplicable: true,
      },
    ],
    cbamLines: [{ totalLineEmissionsTco2e: 18.5 }],
    rawInvoices: [
      {
        id: "inv_ar_issued",
        invoiceNumber: "INV-AR-001",
        type: "AR",
        status: "ISSUED",
        amountCents: 250000,
        currency: "EUR",
        dueDateIso: "2027-01-12T00:00:00.000Z",
      },
      {
        id: "inv_ar_paid",
        invoiceNumber: "INV-AR-002",
        type: "AR",
        status: "PAID",
        amountCents: 100000,
        currency: "EUR",
        dueDateIso: "2026-12-01T00:00:00.000Z",
      },
      {
        id: "inv_ar_draft",
        invoiceNumber: "INV-AR-DRAFT",
        type: "AR",
        status: "DRAFT", // MUST be masked!
        amountCents: 999999,
        currency: "EUR",
        dueDateIso: null,
      },
      {
        id: "inv_ap_vendor",
        invoiceNumber: "INV-AP-VENDOR",
        type: "AP", // MUST be masked!
        status: "ISSUED",
        amountCents: 180000,
        currency: "EUR",
        dueDateIso: null,
      },
    ],
    companyCreditHoldStatus: "CLEAR",
    ...overrides,
  };
}

describe("ADR 0089 Zero-Trust Customer Portal Dossier Engine", () => {
  it("projects verified e-POD, CLEARED Customs/CBAM badge, and strictly masks DRAFT AR and AP invoices", () => {
    const dossier = buildCustomerShipmentDossier(makeBaseInput());

    expect(dossier.deliveryProof.status).toBe("VERIFIED_DELIVERED");
    expect(dossier.deliveryProof.deliveryProofSha256).toHaveLength(64);
    expect(dossier.deliveryProof.hasOsdReservation).toBe(false);

    expect(dossier.customsCompliance).toMatchObject({
      overallStatus: "CLEARED",
      mrns: ["26ES0008010089001"],
      clearedCount: 1,
      totalActiveCount: 1,
      cbamApplicable: true,
      cbamVerified: true,
    });

    // Only ISSUED + PAID AR invoices survive masking
    expect(dossier.billing.invoices.map((i) => i.invoiceNumber)).toEqual([
      "INV-AR-001",
      "INV-AR-002",
    ]);
    expect(dossier.billing.totalBilledCents).toBe(350000);
    expect(dossier.billing.totalOutstandingCents).toBe(250000);
    expect(dossier.billing.billingStanding).toBe("CLEAR");
  });

  it("flags DELIVERED_WITH_RESERVATIONS when Box 24 damage remarks exist", () => {
    const dossier = buildCustomerShipmentDossier(
      makeBaseInput({
        consignment: {
          ...makeBaseInput().consignment!,
          consigneeRemarks: "1 pallet crushed and damaged on arrival",
        },
      }),
    );

    expect(dossier.deliveryProof.status).toBe("DELIVERED_WITH_RESERVATIONS");
    expect(dossier.deliveryProof.hasOsdReservation).toBe(true);
  });

  it("marks customs IN_PROGRESS when CBAM is applicable but CBAM lines are missing", () => {
    const dossier = buildCustomerShipmentDossier(
      makeBaseInput({ cbamLines: [] }),
    );
    expect(dossier.customsCompliance.cbamApplicable).toBe(true);
    expect(dossier.customsCompliance.cbamVerified).toBe(false);
    expect(dossier.customsCompliance.overallStatus).toBe("IN_PROGRESS");
  });

  it("maps ON_HOLD or OVERDUE invoice to sanitized ACTION_REQUIRED billingStanding", () => {
    const onHold = buildCustomerShipmentDossier(
      makeBaseInput({ companyCreditHoldStatus: "ON_HOLD" }),
    );
    expect(onHold.billing.billingStanding).toBe("ACTION_REQUIRED");
  });
});
