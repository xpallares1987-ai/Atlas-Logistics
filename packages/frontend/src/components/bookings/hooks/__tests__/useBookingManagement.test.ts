/**
 * @file useBookingManagement.test.ts
 * @description Unit tests for booking persistence helpers (rateAmount mapping, visible API error extraction,
 * rate-lock persistence via POST /api/bookings, and apiFetch error fallback).
 * @module @atlas/frontend/components/bookings/hooks/__tests__/useBookingManagement
 * @see {@link docs/adr/0014-rate-comparer-port-drayage-booking-dispatch.md}
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import type {
  NewBookingFormData,
  BookingConfirmFormData,
  OceanBooking,
  RateLockQuote,
} from "../../../../types/booking-management.types";

const mockAuthFetch = vi.hoisted(() => vi.fn());

vi.mock("../../../../lib/api", () => ({
  authFetch: mockAuthFetch,
}));

import {
  buildNewBookingPayload,
  buildRateBookPayload,
  submitNewBookingRequest,
  submitConfirmBookingRequest,
  cancelDbBookingRequest,
  bookRateQuoteRequest,
} from "../useBookingManagement";
import { apiFetch } from "../../../../hooks/useApiQuery";

// ============================================================================
// 1. TEST FIXTURES
// ============================================================================

const SAMPLE_NEW_BOOKING_FORM: NewBookingFormData = {
  customerName: "Atlas Global Imports S.L.",
  carrier: "Maersk",
  origin: "CNSHA (Shanghai)",
  destination: "ESBCN (Barcelona)",
  equipment: "40HC",
  incoterm: "FOB",
  commodity: "Electronic Components",
  weight: 18500,
  totalCost: 3420,
};

const SAMPLE_CONFIRM_FORM: BookingConfirmFormData = {
  carrierBookingNumber: "",
  vesselName: "MV ATLAS HORIZON",
  voyageNumber: "VY-2026E",
  containerNumber: "",
  sealNumber: "",
  shipperName: "Atlas Global Imports S.L.",
  consigneeName: "European Distribution Hub B.V.",
  autoDownloadPdf: false,
  shipperAddressId: "",
  consigneeAddressId: "",
  notifyAddressId: "",
  dischargeAgentAddressId: "",
  isToOrder: false,
  orderOf: "THE SHIPPER",
};

const SAMPLE_RATE_QUOTE: RateLockQuote = {
  quoteId: "q-maeu-01",
  carrier: "MAERSK",
  carrierName: "Maersk Line",
  carrierScac: "MAEU",
  originPort: "CNSHA",
  destPort: "ESBCN",
  containerType: "40HC",
  oceanFreightUsd: 2400,
  bafUsd: 320,
  thcOriginUsd: 180,
  thcDestUsd: 210,
  totalSpotUsd: 3110,
  validityExpiresAt: "2026-12-15T00:00:00Z",
  rateLockToken: "rl-token-01",
  freeTimeDays: 10,
  transitTimeDays: 28,
};

const SAMPLE_ACTIVE_BOOKING = {
  id: "bkg_demo_01",
  originPort: "CNSHA",
  destinationPort: "ESBCN",
  commodityDescription: "Industrial Turbines",
  requestedEquipment: { isoType: "40HC", quantity: 1 },
} as unknown as OceanBooking;

function mockJsonResponse(
  ok: boolean,
  status: number,
  body: unknown,
): Response {
  return {
    ok,
    status,
    statusText: ok ? "OK" : "Bad Request",
    json: async () => body,
  } as unknown as Response;
}

// ============================================================================
// 2. BOOKING PERSISTENCE & ERROR SURFACE TESTS
// ============================================================================

describe("useBookingManagement persistence helpers (T-124)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("maps totalCost -> rateAmount and omits totalCost in POST /api/bookings payload", async () => {
    const payload = buildNewBookingPayload(SAMPLE_NEW_BOOKING_FORM);
    expect(payload).not.toHaveProperty("totalCost");
    expect(payload.rateAmount).toBe(3420);
    expect(payload.currency).toBe("USD");

    mockAuthFetch.mockResolvedValueOnce(
      mockJsonResponse(true, 201, {
        id: "bkg_created_1",
        referenceNumber: "BKG-202612-8821",
      }),
    );

    const outcome = await submitNewBookingRequest(SAMPLE_NEW_BOOKING_FORM);
    expect(outcome).toEqual({
      ok: true,
      data: { id: "bkg_created_1", referenceNumber: "BKG-202612-8821" },
    });

    expect(mockAuthFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mockAuthFetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/bookings");
    expect(init.method).toBe("POST");
    const sent = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(sent.totalCost).toBeUndefined();
    expect(sent.rateAmount).toBe(3420);
    expect(sent.currency).toBe("USD");
    expect(sent.carrier).toBe("Maersk");
  });

  it("returns visible error from backend { error } or { message } when create booking fails", async () => {
    mockAuthFetch.mockResolvedValueOnce(
      mockJsonResponse(false, 400, {
        error: "Fields 'origin' and 'destination' are required.",
      }),
    );

    const outcome = await submitNewBookingRequest(SAMPLE_NEW_BOOKING_FORM);
    expect(outcome).toEqual({
      ok: false,
      error: "Fields 'origin' and 'destination' are required.",
    });

    mockAuthFetch.mockResolvedValueOnce(
      mockJsonResponse(false, 403, {
        message: "Access denied: missing tenant organization",
      }),
    );
    const second = await submitNewBookingRequest(SAMPLE_NEW_BOOKING_FORM);
    expect(second).toEqual({
      ok: false,
      error: "Access denied: missing tenant organization",
    });
  });

  it("submits confirm with empty optional refs and returns error when confirm fails", async () => {
    mockAuthFetch.mockResolvedValueOnce(
      mockJsonResponse(false, 400, {
        error: "Vessel schedule validation failed",
      }),
    );

    const outcome = await submitConfirmBookingRequest(
      "bkg_123",
      SAMPLE_CONFIRM_FORM,
    );
    expect(outcome).toEqual({
      ok: false,
      error: "Vessel schedule validation failed",
    });
    expect(mockAuthFetch).toHaveBeenCalledWith(
      "/api/bookings/bkg_123/confirm",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("returns cancel error message when POST /api/bookings/:id/cancel fails", async () => {
    mockAuthFetch.mockResolvedValueOnce(
      mockJsonResponse(false, 404, { error: "Booking not found" }),
    );

    const outcome = await cancelDbBookingRequest("bkg_missing");
    expect(outcome).toEqual({
      ok: false,
      error: "Booking not found",
    });
  });

  it("persists book-rate quote via POST /api/bookings with rateAmount instead of /ocean-booking/request", async () => {
    const built = buildRateBookPayload(
      SAMPLE_RATE_QUOTE,
      SAMPLE_ACTIVE_BOOKING,
    );
    expect(built).toEqual({
      carrier: "Maersk Line",
      origin: "CNSHA",
      destination: "ESBCN",
      equipment: "40HC",
      commodity: "Industrial Turbines",
      rateAmount: 3110,
      currency: "USD",
    });

    mockAuthFetch.mockResolvedValueOnce(
      mockJsonResponse(true, 201, {
        id: "bkg_rate_99",
        referenceNumber: "BKG-202612-9910",
      }),
    );

    const created = await bookRateQuoteRequest(
      SAMPLE_RATE_QUOTE,
      SAMPLE_ACTIVE_BOOKING,
    );
    expect(created.id).toBe("bkg_rate_99");
    expect(mockAuthFetch).toHaveBeenCalledWith(
      "/api/bookings",
      expect.objectContaining({ method: "POST" }),
    );

    mockAuthFetch.mockResolvedValueOnce(
      mockJsonResponse(false, 500, { error: "Database busy" }),
    );
    await expect(
      bookRateQuoteRequest(SAMPLE_RATE_QUOTE, SAMPLE_ACTIVE_BOOKING),
    ).rejects.toThrow("Database busy");
  });

  it("extracts both error.message and error.error in apiFetch", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        mockJsonResponse(false, 400, { error: "Fastify error payload" }),
      )
      .mockResolvedValueOnce(
        mockJsonResponse(false, 422, { message: "Explicit message payload" }),
      );

    await expect(apiFetch("/bookings")).rejects.toThrow(
      "Fastify error payload",
    );
    await expect(apiFetch("/bookings")).rejects.toThrow(
      "Explicit message payload",
    );

    fetchSpy.mockRestore();
  });
});
