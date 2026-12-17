/**
 * @file sse-query-invalidation.test.ts
 * @description Unit tests for SSE domain event -> TanStack Query cache invalidation mapping
 * and debounced batch coalescing (ADR 0082).
 * @module @atlas/frontend/lib/realtime/__tests__/sse-query-invalidation
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { QueryClient } from "@tanstack/react-query";
import {
  resolveInvalidationQueryKeys,
  createDebouncedQueryInvalidator,
} from "../sse-query-invalidation";

describe("sse-query-invalidation (ADR 0082)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("ignores connected and heartbeat frames", () => {
    expect(resolveInvalidationQueryKeys({ type: "connected" })).toEqual([]);
    expect(resolveInvalidationQueryKeys({ type: "HEARTBEAT" })).toEqual([]);
    expect(resolveInvalidationQueryKeys({})).toEqual([]);
  });

  it("maps quote, booking, customs, exception, and financial events to expected query keys", () => {
    expect(
      resolveInvalidationQueryKeys({
        eventType: "quote.converted_to_booking",
        aggregateType: "quote",
      }),
    ).toEqual(
      expect.arrayContaining([
        ["quotes"],
        ["/api/quotes"],
        ["bookings"],
        ["/api/bookings"],
        ["cockpit"],
      ]),
    );

    expect(
      resolveInvalidationQueryKeys({
        eventType: "customs.status.changed",
        shipmentId: "sh_demo_01",
      }),
    ).toEqual(
      expect.arrayContaining([
        ["customs"],
        ["/api/customs-declarations"],
        ["shipments"],
        ["clientShipments"],
        ["shipment-360", "sh_demo_01"],
      ]),
    );

    expect(
      resolveInvalidationQueryKeys({
        eventType: "exception.opened",
        shipmentId: "sh_demo_01",
      }),
    ).toEqual(
      expect.arrayContaining([
        ["exceptions"],
        ["/api/scm/v1/operational/exceptions"],
        ["disruption-plans"],
        ["/api/scm/disruptions/plans"],
        ["clientShipments"],
        ["shipment-360", "sh_demo_01"],
      ]),
    );

    expect(
      resolveInvalidationQueryKeys({
        eventType: "shipment.delivered_pod",
        shipmentId: "sh_demo_01",
      }),
    ).toEqual(
      expect.arrayContaining([
        ["shipments"],
        ["shipment-lifecycle"],
        ["shipment-lifecycle", "sh_demo_01"],
        ["invoices"],
        ["/api/invoices"],
        ["clientShipments"],
      ]),
    );

    expect(
      resolveInvalidationQueryKeys({
        eventType: "invoice.settled",
        metadata: { shipmentId: "sh_demo_01" },
      }),
    ).toEqual(
      expect.arrayContaining([
        ["invoices"],
        ["invoice"],
        ["/api/invoices"],
        ["shipment-lifecycle"],
        ["shipment-lifecycle", "sh_demo_01"],
        ["agent-settlements"],
      ]),
    );

    expect(
      resolveInvalidationQueryKeys({
        eventType: "financial.iso20022.cbam_payment_initiated.v1",
      }),
    ).toEqual(
      expect.arrayContaining([
        ["invoices"],
        ["iso20022-transmissions"],
        ["iso20022-statements"],
      ]),
    );

    expect(
      resolveInvalidationQueryKeys({
        eventType: "ap.invoice.variance_detected",
        shipmentId: "sh_demo_01",
      }),
    ).toEqual(
      expect.arrayContaining([
        ["invoices"],
        ["shipment-job-pnl"],
        ["shipment-job-pnl", "sh_demo_01"],
        ["exceptions"],
        ["/api/scm/v1/operational/exceptions"],
      ]),
    );

    expect(
      resolveInvalidationQueryKeys({
        eventType: "ap.payment.initiated",
        shipmentId: "sh_demo_01",
      }),
    ).toEqual(
      expect.arrayContaining([
        ["invoices"],
        ["shipment-job-pnl", "sh_demo_01"],
        ["iso20022-transmissions"],
      ]),
    );

    expect(
      resolveInvalidationQueryKeys({
        eventType: "demurrage.accrued",
        shipmentId: "sh_demo_01",
      }),
    ).toEqual(
      expect.arrayContaining([
        ["demurrage"],
        ["shipment-job-pnl"],
        ["shipment-job-pnl", "sh_demo_01"],
        ["clientShipments"],
      ]),
    );

    expect(
      resolveInvalidationQueryKeys({
        eventType: "warehouse.cfs_stuffed",
        shipmentId: "sh_demo_01",
      }),
    ).toEqual(
      expect.arrayContaining([
        ["warehouse"],
        ["shipment-job-pnl"],
        ["shipment-job-pnl", "sh_demo_01"],
        ["clientShipments"],
      ]),
    );

    expect(
      resolveInvalidationQueryKeys({
        eventType: "carrier.milestone.ingested",
        shipmentId: "sh_demo_01",
      }),
    ).toEqual(
      expect.arrayContaining([
        ["shipment-carrier-telemetry"],
        ["shipment-carrier-telemetry", "sh_demo_01"],
        ["demurrage"],
        ["clientShipments"],
      ]),
    );

    expect(
      resolveInvalidationQueryKeys({
        eventType: "shipment.eta_slipped",
        shipmentId: "sh_demo_01",
      }),
    ).toEqual(
      expect.arrayContaining([
        ["shipment-carrier-telemetry"],
        ["shipment-carrier-telemetry", "sh_demo_01"],
        ["exceptions"],
        ["/api/scm/v1/operational/exceptions"],
        ["clientShipments"],
      ]),
    );
  });

  it("coalesces bursts of SSE events within the debounce window into deduplicated invalidations", () => {
    const invalidateQueries = vi.fn().mockResolvedValue(undefined);
    const fakeClient = { invalidateQueries } as unknown as QueryClient;

    const invalidator = createDebouncedQueryInvalidator(fakeClient, 250);

    invalidator.enqueueEvent({
      eventType: "booking.confirmed",
      shipmentId: "sh_01",
    });
    invalidator.enqueueEvent({
      eventType: "booking.confirmed",
      shipmentId: "sh_01",
    });

    expect(invalidateQueries).not.toHaveBeenCalled();

    vi.advanceTimersByTime(250);

    const calledKeys = invalidateQueries.mock.calls.map(
      (call) => (call[0] as { queryKey: readonly string[] }).queryKey,
    );
    expect(calledKeys).toEqual(
      expect.arrayContaining([
        ["bookings"],
        ["/api/bookings"],
        ["cockpit"],
        ["shipment-360", "sh_01"],
      ]),
    );
    // Deduplicated across the two identical events
    expect(
      calledKeys.filter((k) => JSON.stringify(k) === '["bookings"]').length,
    ).toBe(1);

    invalidator.dispose();
  });

  it("cancels pending invalidations when disposed before timer fires", () => {
    const invalidateQueries = vi.fn().mockResolvedValue(undefined);
    const fakeClient = { invalidateQueries } as unknown as QueryClient;

    const invalidator = createDebouncedQueryInvalidator(fakeClient, 250);
    invalidator.enqueueEvent({ eventType: "exception.opened" });
    invalidator.dispose();

    vi.advanceTimersByTime(500);
    expect(invalidateQueries).not.toHaveBeenCalled();
  });
});

describe("sse-query-invalidation shipment-file events (ADR 0091)", () => {
  const FILE_ID = "file_demo_01";

  it("invalidates the file list and detail keys for file.created", () => {
    expect(
      resolveInvalidationQueryKeys({
        eventType: "file.created",
        aggregateType: "shipment_file",
        aggregateId: FILE_ID,
      }),
    ).toEqual([["/api/files"], ["/api/files", FILE_ID]]);
  });

  it("invalidates the file list and detail keys for file.status_changed", () => {
    expect(
      resolveInvalidationQueryKeys({
        eventType: "file.status_changed",
        aggregateType: "shipment_file",
        aggregateId: FILE_ID,
      }),
    ).toEqual([["/api/files"], ["/api/files", FILE_ID]]);
  });

  it("invalidates the file list and detail keys for file.ownership_changed", () => {
    expect(
      resolveInvalidationQueryKeys({
        eventType: "file.ownership_changed",
        aggregateType: "shipment_file",
        aggregateId: FILE_ID,
      }),
    ).toEqual([["/api/files"], ["/api/files", FILE_ID]]);
  });

  it("invalidates the file list and detail keys for file.milestone_recorded only", () => {
    expect(
      resolveInvalidationQueryKeys({
        eventType: "file.milestone_recorded",
        aggregateType: "shipment_file",
        aggregateId: FILE_ID,
        shipmentId: "sh_demo_01",
      }),
    ).toEqual([["/api/files"], ["/api/files", FILE_ID]]);
  });

  it("returns only the list key when a file event has no aggregateId", () => {
    expect(resolveInvalidationQueryKeys({ type: "file.created" })).toEqual([
      ["/api/files"],
    ]);
  });
});
