/**
 * @file ArCollections.test.ts
 * @description Unit tests for ADR 0085 O2C frontend currency formatting and live SSE
 * cache invalidation mapping (`o2c.receipt_applied`, `o2c.dunning_escalated`, `o2c.credit_hold_changed`).
 * @module @atlas/frontend/components/Invoicing/__tests__/ArCollections
 */

import { describe, expect, it } from "vitest";
import { formatMinorUnits } from "../types";
import { resolveInvalidationQueryKeys } from "../../../lib/realtime/sse-query-invalidation";

describe("ADR 0085 O2C Frontend Helpers & SSE Invalidation", () => {
  it("formats integer minor units accurately without floating-point drift", () => {
    expect(formatMinorUnits(125_050, "EUR")).toContain("1,250.50");
    expect(formatMinorUnits(0, "USD")).toContain("0.00");
    expect(formatMinorUnits(99, "EUR")).toContain("0.99");
  });

  it("maps o2c.* outbox SSE events to o2c-aging, o2c-credit-hold, and invoices query keys", () => {
    for (const eventType of [
      "o2c.receipt_applied",
      "o2c.dunning_escalated",
      "o2c.credit_hold_changed",
    ]) {
      const keys = resolveInvalidationQueryKeys({ eventType });
      expect(keys).toContainEqual(["o2c-aging"]);
      expect(keys).toContainEqual(["o2c-credit-hold"]);
      expect(keys).toContainEqual(["invoices"]);
    }
  });
});
