/**
 * @file epod-delivery-closure-engine.test.ts
 * @description Pure unit tests for ADR 0087 TMS Road Dispatch & e-POD
 * Delivery Proof, Box 24 OS&D Billing Hold, and Safe-Draft AR Invoice Engine.
 * @module @atlas/tests/epod-delivery-closure-engine
 * @see {@link docs/adr/0087-tms-road-dispatch-epod-billing-and-delivery-closure.md}
 */

import { describe, expect, it } from "vitest";
import {
  detectBox24DamageReservation,
  evaluateEpodDeliveryClosure,
  type EvaluateEpodClosureInput,
} from "../src/scm/engines/epod-delivery-closure.engine.js";

function makeBaseInput(
  overrides: Partial<EvaluateEpodClosureInput> = {},
): EvaluateEpodClosureInput {
  return {
    consignmentId: "cmr_unit_01",
    consignmentNumber: "CMR-2026-00871",
    consignmentStatus: "IN_TRANSIT",
    shipmentId: "sh_unit_87",
    companyId: "comp_unit_87",
    destinationCity: "Lyon, FR",
    goodsDescription: "Industrial Steel Coils (18 pallets)",
    consigneeName: "Atlas Test Consignee SAS",
    consigneeRemarks: "Received intact and in good order",
    hasExplicitDamageReservation: false,
    hasConsigneeSignature: false,
    landedCosts: [
      {
        id: "cost_1",
        costCategory: "FREIGHT_BUY",
        description: "FTL Linehaul BCN-LYO",
        amountEur: 1200,
        currency: "EUR",
      },
      {
        id: "cost_2",
        costCategory: "CUSTOMS_DUTY",
        description: "Import Duty Accrual",
        amountEur: 800,
        currency: "EUR",
      },
    ],
    defaultMarginRate: 0.15,
    vatRate: 0.21,
    existingDraftOrIssuedArInvoiceId: null,
    ...overrides,
  };
}

describe("ADR 0087 e-POD Delivery & Billing Closure Engine", () => {
  describe("detectBox24DamageReservation", () => {
    it("returns clean when remarks have no OS&D keywords and explicit flag is false", () => {
      const res = detectBox24DamageReservation(
        "Delivered cleanly on dock 4, all 18 pallets intact.",
        false,
      );
      expect(res.detected).toBe(false);
      expect(res.matchedKeywords).toEqual([]);
    });

    it("detects English and Spanish OS&D keywords and explicit damage flag deterministically", () => {
      const en = detectBox24DamageReservation(
        "2 pallets damaged and wet; seal tampered on trailer",
        false,
      );
      expect(en.detected).toBe(true);
      expect(en.matchedKeywords).toEqual([
        "damaged",
        "seal",
        "tampered",
        "wet",
      ]);

      const es = detectBox24DamageReservation(
        "Palet dañado con rotura y faltante de 2 cajas",
        false,
      );
      expect(es.detected).toBe(true);
      expect(es.matchedKeywords).toContain("danado");
      expect(es.matchedKeywords).toContain("rotura");
      expect(es.matchedKeywords).toContain("faltante");

      const explicit = detectBox24DamageReservation("No text", true);
      expect(explicit.detected).toBe(true);
    });
  });

  describe("evaluateEpodDeliveryClosure", () => {
    it("returns READY_TO_DRAFT_AR with integer-cent Job P&L and 15% cost-plus fallback on clean e-POD", () => {
      const result = evaluateEpodDeliveryClosure(makeBaseInput());

      expect(result.verdict).toBe("READY_TO_DRAFT_AR");
      expect(result.canConfirmDelivery).toBe(true);
      expect(result.shouldCreateDraftInvoice).toBe(true);
      expect(result.shouldOpenOsdException).toBe(false);

      // Landed costs: 1200 + 800 = 2000 EUR = 200000 cents
      expect(result.jobPnl.totalLandedCostsCents).toBe(200000);
      // 15% cost-plus: 200000 * 1.15 = 230000 cents
      expect(result.jobPnl.plannedNetRevenueCents).toBe(230000);
      // 21% VAT: 230000 * 0.21 = 48300 cents -> Gross = 278300 cents
      expect(result.jobPnl.taxAmountCents).toBe(48300);
      expect(result.jobPnl.plannedGrossInvoiceCents).toBe(278300);
      expect(result.jobPnl.grossMarginCents).toBe(30000);
      expect(result.jobPnl.grossMarginPct).toBeCloseTo(13.04, 2);
      expect(result.plannedInvoiceLines).toHaveLength(1);
    });

    it("prioritizes contracted quotedRevenueCents over cost-plus fallback", () => {
      const result = evaluateEpodDeliveryClosure(
        makeBaseInput({ quotedRevenueCents: 250000, vatRate: 0 }),
      );

      expect(result.jobPnl.plannedNetRevenueCents).toBe(250000);
      expect(result.jobPnl.plannedGrossInvoiceCents).toBe(250000);
      expect(result.jobPnl.grossMarginCents).toBe(50000);
      expect(result.jobPnl.grossMarginPct).toBe(20);
    });

    it("returns BILLING_HOLD_OSD and withholds AR auto-drafting when Box 24 damage is flagged", () => {
      const result = evaluateEpodDeliveryClosure(
        makeBaseInput({
          consigneeRemarks: "3 cartons crushed and leaking upon unloading",
        }),
      );

      expect(result.verdict).toBe("BILLING_HOLD_OSD");
      expect(result.canConfirmDelivery).toBe(true);
      expect(result.shouldCreateDraftInvoice).toBe(false);
      expect(result.shouldOpenOsdException).toBe(true);
      expect(result.osdDetected).toBe(true);
      expect(result.osdMatchedKeywords).toEqual(["crushed", "leaking"]);
    });

    it("returns ALREADY_BILLED when an AR invoice already exists for the shipment", () => {
      const result = evaluateEpodDeliveryClosure(
        makeBaseInput({ existingDraftOrIssuedArInvoiceId: "inv_existing_01" }),
      );

      expect(result.verdict).toBe("ALREADY_BILLED");
      expect(result.canConfirmDelivery).toBe(true);
      expect(result.shouldCreateDraftInvoice).toBe(false);
    });

    it("blocks CANCELLED or unlinked consignments from e-POD closure", () => {
      const cancelled = evaluateEpodDeliveryClosure(
        makeBaseInput({ consignmentStatus: "CANCELLED" }),
      );
      expect(cancelled.verdict).toBe("BLOCKED_CONSIGNMENT_CANCELLED");
      expect(cancelled.canConfirmDelivery).toBe(false);

      const unlinked = evaluateEpodDeliveryClosure(
        makeBaseInput({ shipmentId: null }),
      );
      expect(unlinked.verdict).toBe("BLOCKED_NO_SHIPMENT_LINK");
      expect(unlinked.canConfirmDelivery).toBe(false);
    });
  });
});
