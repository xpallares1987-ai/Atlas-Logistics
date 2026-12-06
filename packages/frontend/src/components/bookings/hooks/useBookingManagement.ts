/**
 * @file useBookingManagement.ts
 * @description Custom React hook encapsulating state, queries, mutations, and AI handlers for Ocean Booking Management.
 * @module @atlas/frontend/components/bookings/hooks
 * @see {@link docs/adr/0020-modular-decomposition-guardrails.md}
 */

import { useState, useMemo, useEffect } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { validateCutOffDeadlines } from "@atlas/shared";
import { useApiMutation, useApiQuery } from "../../../hooks/useApiQuery";
import { authFetch } from "../../../lib/api";
import { useAppStore } from "../../../store/useAppStore";
import type {
  TabKey,
  BookingConfirmFormData,
  NewBookingFormData,
  BookingSiStudioTabProps,
  OceanBooking,
  RateLockQuote,
} from "../../../types/booking-management.types";
import type { BookingInboxItem } from "../Panel/Inbox";
import {
  downloadDraftBLModalPdf,
  downloadShippingInstructionsPdf,
  downloadDepotGatePassPdf,
} from "../../../utils/booking-pdf.utils";
import {
  CANONICAL_FALLBACK_OCEAN_BOOKING,
  mapDbToOceanBooking,
  formatCountdown,
  buildRateLockQuotes,
} from "../utils/helpers";

// ============================================================================
// 0. PERSISTENCE HELPERS (TESTABLE WITHOUT MOUNTING REACT HOOK TREE)
// ============================================================================

export function extractBookingApiError(
  payload: unknown,
  fallback: string,
): string {
  if (payload && typeof payload === "object") {
    const record = payload as Record<string, unknown>;
    if (typeof record.error === "string" && record.error.trim().length > 0) {
      return record.error;
    }
    if (
      typeof record.message === "string" &&
      record.message.trim().length > 0
    ) {
      return record.message;
    }
  }
  return fallback;
}

export function buildNewBookingPayload(form: NewBookingFormData) {
  const { totalCost, ...rest } = form;
  return {
    ...rest,
    rateAmount: Number(totalCost) || 0,
    currency: "USD" as const,
  };
}

export function buildRateBookPayload(
  quote: RateLockQuote,
  activeBooking: OceanBooking,
) {
  return {
    carrier: quote.carrierName,
    origin: activeBooking.originPort,
    destination: activeBooking.destinationPort,
    equipment: activeBooking.requestedEquipment.isoType,
    commodity: activeBooking.commodityDescription,
    rateAmount: quote.totalSpotUsd,
    currency: "USD" as const,
  };
}

export async function submitNewBookingRequest(
  form: NewBookingFormData,
): Promise<
  | {
      ok: true;
      data: { id?: string; referenceNumber?: string };
    }
  | { ok: false; error: string }
> {
  const res = await authFetch("/api/bookings", {
    method: "POST",
    body: JSON.stringify(buildNewBookingPayload(form)),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      ok: false,
      error: extractBookingApiError(
        payload,
        `Error HTTP ${res.status} al crear reserva`,
      ),
    };
  }
  return {
    ok: true,
    data: (payload && typeof payload === "object" ? payload : {}) as {
      id?: string;
      referenceNumber?: string;
    },
  };
}

export async function submitConfirmBookingRequest(
  bookingId: string,
  form: BookingConfirmFormData,
): Promise<
  { ok: true; data: Record<string, unknown> } | { ok: false; error: string }
> {
  const res = await authFetch(`/api/bookings/${bookingId}/confirm`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(form),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      ok: false,
      error: extractBookingApiError(
        payload,
        `No se pudo confirmar la reserva (HTTP ${res.status})`,
      ),
    };
  }
  return {
    ok: true,
    data: (payload && typeof payload === "object" ? payload : {}) as Record<
      string,
      unknown
    >,
  };
}

export async function cancelDbBookingRequest(
  bookingId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const res = await authFetch(`/api/bookings/${bookingId}/cancel`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      reason: "Cancelled by operator in Control Tower",
    }),
  });
  if (!res.ok) {
    const payload = await res.json().catch(() => ({}));
    return {
      ok: false,
      error: extractBookingApiError(
        payload,
        `No se pudo cancelar la reserva (HTTP ${res.status})`,
      ),
    };
  }
  return { ok: true };
}

export async function bookRateQuoteRequest(
  quote: RateLockQuote,
  activeBooking: OceanBooking,
): Promise<{ id: string; referenceNumber?: string }> {
  const res = await authFetch("/api/bookings", {
    method: "POST",
    body: JSON.stringify(buildRateBookPayload(quote, activeBooking)),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      extractBookingApiError(
        payload,
        `No se pudo reservar la tarifa (HTTP ${res.status})`,
      ),
    );
  }
  return (payload && typeof payload === "object" ? payload : {}) as {
    id: string;
    referenceNumber?: string;
  };
}

export function useBookingManagement() {
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<TabKey>("RATE_LOCK");
  const [selectedBookingId, setSelectedBookingId] =
    useState<string>("bk_demo_01");
  const [searchTerm, setSearchTerm] = useState("");
  const [copiedEdi, setCopiedEdi] = useState(false);
  const [countdownSeconds, setCountdownSeconds] = useState(882);
  const [showNewBookingModal, setShowNewBookingModalState] = useState(false);
  const [createBookingError, setCreateBookingError] = useState<string | null>(
    null,
  );
  const [isCreatingBooking, setIsCreatingBooking] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);

  const setShowNewBookingModal = (open: boolean) => {
    setCreateBookingError(null);
    setShowNewBookingModalState(open);
  };

  // ============================================================================
  // 1. LIVE SQLITE QUERIES
  // ============================================================================

  const {
    data: dbBookings = [],
    refetch: refetchDbBookings,
    isLoading: loadingDbBookings,
  } = useApiQuery<BookingInboxItem[]>(["/api/bookings"], "/bookings");

  const {
    data: oceanBookingDetail,
    refetch: refetchOceanBookingDetails,
    isLoading: loadingOceanDetails,
  } = useApiQuery<
    OceanBooking & {
      id?: string;
      booking?: Record<string, unknown>;
      siStatus?: string;
      draftBlStatus?: string;
    }
  >(
    ["ocean-booking-details", selectedBookingId],
    selectedBookingId
      ? `/ocean-booking/details?bookingId=${selectedBookingId}`
      : "/ocean-booking/details",
  );

  const fetchDbBookings = () => {
    refetchDbBookings();
    refetchOceanBookingDetails();
  };

  // ============================================================================
  // 2. MODAL & CONVERSION STATE
  // ============================================================================

  const [confirmingBooking, setConfirmingBookingState] =
    useState<OceanBooking | null>(null);
  const setConfirmingBooking = (bkg: OceanBooking | null) => {
    setConfirmError(null);
    setConfirmingBookingState(bkg);
  };
  const [confirmForm, setConfirmForm] = useState<BookingConfirmFormData>({
    carrierBookingNumber: "",
    vesselName: "MV ATLAS HORIZON",
    voyageNumber: "VY-2026E",
    containerNumber: "",
    sealNumber: "",
    shipperName: "Atlas Global Imports S.L.",
    consigneeName: "European Distribution Hub B.V.",
    autoDownloadPdf: true,
    shipperAddressId: "",
    consigneeAddressId: "",
    notifyAddressId: "",
    dischargeAgentAddressId: "",
    isToOrder: false,
    orderOf: "THE SHIPPER",
  });
  const [isConfirmSubmitting, setIsConfirmSubmitting] = useState(false);
  const [lastConversionResult, setLastConversionResult] = useState<Record<
    string,
    unknown
  > | null>(null);

  const [isDrayageModalOpen, setIsDrayageModalOpen] = useState(false);
  const [selectedDrayageOriginId, setSelectedDrayageOriginId] = useState<
    string | undefined
  >(undefined);
  const [drayageBookingRef, setDrayageBookingRef] = useState<
    string | undefined
  >(undefined);
  const [drayageContainerNum, setDrayageContainerNum] = useState<
    string | undefined
  >(undefined);

  const [newBookingForm, setNewBookingForm] = useState<NewBookingFormData>({
    customerName: "Atlas Global Imports S.L.",
    carrier: "Maersk",
    origin: "CNSHA (Shanghai)",
    destination: "ESBCN (Barcelona)",
    equipment: "40HC",
    incoterm: "FOB",
    commodity: "Electronic Components",
    weight: 18500,
    totalCost: 2650,
  });

  const handleOpenConfirmModal = (bkg: BookingInboxItem) => {
    const details = bkg.parsedCargoDetails || {};
    setConfirmError(null);
    setConfirmingBookingState(bkg as unknown as OceanBooking);
    setConfirmForm({
      carrierBookingNumber: "",
      vesselName: bkg.vessel || "MV ATLAS HORIZON",
      voyageNumber: bkg.voyage || "VY-2026E",
      containerNumber: "",
      sealNumber: "",
      shipperName: details.customerName || "Atlas Global Imports S.L.",
      consigneeName: details.consigneeName || "European Distribution Hub B.V.",
      autoDownloadPdf: true,
      shipperAddressId: bkg.shipperAddressId || "",
      consigneeAddressId: bkg.consigneeAddressId || "",
      notifyAddressId: bkg.notifyAddressId || "",
      dischargeAgentAddressId: bkg.dischargeAgentAddressId || "",
      isToOrder: !!bkg.isToOrder,
      orderOf: bkg.orderOf || "THE SHIPPER",
    });
  };

  const handleConfirmBookingSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmingBooking) return;
    setConfirmError(null);
    setIsConfirmSubmitting(true);
    try {
      const outcome = await submitConfirmBookingRequest(
        confirmingBooking.id,
        confirmForm,
      );
      if (outcome.ok) {
        const result = outcome.data as {
          booking?: { carrierBookingNumber?: string };
          blDocument?: { documentReference?: string; sha256Hash?: string };
          shipment?: { trackingNumber?: string };
          container?: { containerNumber?: string; sealNumber?: string };
        };
        setLastConversionResult(outcome.data);
        const details = confirmingBooking.parsedCargoDetails || {};
        if (confirmForm.autoDownloadPdf) {
          downloadDraftBLModalPdf({
            blReference:
              result.blDocument?.documentReference ||
              `BL-${result.shipment?.trackingNumber || confirmingBooking.referenceNumber || ""}`,
            bookingReference: confirmingBooking.referenceNumber,
            carrierBookingNumber:
              result.booking?.carrierBookingNumber ||
              confirmForm.carrierBookingNumber,
            trackingNumber: result.shipment?.trackingNumber || "",
            carrier: details.carrier || "Ocean Carrier",
            shipperName: confirmForm.shipperName,
            consigneeName: confirmForm.consigneeName,
            vesselName: confirmForm.vesselName,
            voyageNumber: confirmForm.voyageNumber,
            origin: confirmingBooking.origin || "ESVLC",
            destination: confirmingBooking.destination || "USNYC",
            equipment: confirmingBooking.equipment || "40HC",
            containerNumber:
              result.container?.containerNumber || confirmForm.containerNumber,
            sealNumber: result.container?.sealNumber || confirmForm.sealNumber,
            commodity: details.commodity || "General Cargo",
            weightKg: Number(details.weight) || 18000,
            incoterm: details.incoterm || "FOB",
            sha256Hash: result.blDocument?.sha256Hash,
          });
        }
        setConfirmingBookingState(null);
        await fetchDbBookings();
        useAppStore.getState().addNotification({
          id: `bkg-confirm-${Date.now()}`,
          title: "Reserva confirmada",
          message: `Reserva ${confirmingBooking.referenceNumber || confirmingBooking.id} convertida a shipment activo.`,
          type: "success",
          timestamp: new Date().toISOString(),
          read: false,
        });
      } else {
        setConfirmError(outcome.error);
      }
    } catch (err) {
      setConfirmError(
        err instanceof Error
          ? err.message
          : "Error de red al confirmar la reserva",
      );
    } finally {
      setIsConfirmSubmitting(false);
    }
  };

  const handleCancelDbBooking = async (bookingId: string) => {
    try {
      const outcome = await cancelDbBookingRequest(bookingId);
      if (outcome.ok) {
        await fetchDbBookings();
        useAppStore.getState().addNotification({
          id: `bkg-cancel-${Date.now()}`,
          title: "Reserva cancelada",
          message: `Reserva ${bookingId} cancelada correctamente.`,
          type: "info",
          timestamp: new Date().toISOString(),
          read: false,
        });
      } else {
        useAppStore.getState().addNotification({
          id: `bkg-cancel-err-${Date.now()}`,
          title: "Error al cancelar reserva",
          message: outcome.error,
          type: "error",
          timestamp: new Date().toISOString(),
          read: false,
        });
      }
    } catch (err) {
      useAppStore.getState().addNotification({
        id: `bkg-cancel-err-${Date.now()}`,
        title: "Error al cancelar reserva",
        message:
          err instanceof Error
            ? err.message
            : "Error de red al cancelar la reserva",
        type: "error",
        timestamp: new Date().toISOString(),
        read: false,
      });
    }
  };

  useEffect(() => {
    const timer = setInterval(() => {
      setCountdownSeconds((prev) => (prev > 0 ? prev - 1 : 900));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // ============================================================================
  // 3. DERIVED BOOKING ENTITIES & MUTATIONS
  // ============================================================================

  const selectedDbBooking = useMemo(() => {
    return (
      dbBookings.find(
        (b) =>
          b.id === selectedBookingId || b.referenceNumber === selectedBookingId,
      ) ||
      dbBookings[0] ||
      null
    );
  }, [dbBookings, selectedBookingId]);

  const [customActiveBooking, setCustomActiveBooking] =
    useState<OceanBooking | null>(null);

  const activeBooking = useMemo<OceanBooking>(() => {
    if (customActiveBooking && customActiveBooking.id === selectedBookingId) {
      return customActiveBooking;
    }
    return mapDbToOceanBooking(
      oceanBookingDetail as unknown as Record<string, unknown> | null,
      selectedDbBooking as unknown as Record<string, unknown> | null,
    );
  }, [
    customActiveBooking,
    selectedBookingId,
    oceanBookingDetail,
    selectedDbBooking,
  ]);

  const setActiveBooking = (bkg: OceanBooking) => {
    setCustomActiveBooking(bkg);
    if (bkg.id) setSelectedBookingId(bkg.id);
  };

  const allBookings = useMemo<OceanBooking[]>(() => {
    if (dbBookings.length === 0) return [CANONICAL_FALLBACK_OCEAN_BOOKING];
    return dbBookings.map((b) => mapDbToOceanBooking(null, b));
  }, [dbBookings]);

  const [siSuccessMsg, setSiSuccessMsg] = useState<string | null>(null);
  const [draftBlSuccessMsg, setDraftBlSuccessMsg] = useState<string | null>(
    null,
  );

  const detailId = oceanBookingDetail?.id || "bkg_sh_demo_01";

  const submitDcsSiMutation = useApiMutation<
    { success: boolean; details: Record<string, unknown> },
    { vgmKg?: number; sealNumber?: string; certifiedBy?: string }
  >(`/ocean-booking/${detailId}/shipping-instructions`, "POST", {
    onSuccess: () => {
      refetchOceanBookingDetails();
      setSiSuccessMsg(
        "Instrucciones DCSA SI confirmadas y VGM certificado en SQLite.",
      );
      setTimeout(() => setSiSuccessMsg(null), 8000);
    },
  });

  const generateDraftBlMutation = useApiMutation<
    { success: boolean; details: Record<string, unknown> },
    void
  >(`/ocean-booking/${detailId}/generate-draft-bl`, "POST", {
    onSuccess: () => {
      refetchOceanBookingDetails();
      setDraftBlSuccessMsg("Borrador Oficial B/L emitido con éxito en SQLite.");
      setTimeout(() => setDraftBlSuccessMsg(null), 8000);
    },
  });

  const handleConfirmDcsSi = () => {
    submitDcsSiMutation.mutate({
      vgmKg: 28450,
      sealNumber: "ISO-17712-H-881920",
      certifiedBy: "Atlas Weighing Station ESVLC-01",
    });
  };

  const handleGenerateOfficialDraftBl = () => {
    generateDraftBlMutation.mutate();
  };

  const [isCheckingDcsaAi, setIsCheckingDcsaAi] = useState(false);
  const [dcsaAiAudit, setDcsaAiAudit] =
    useState<BookingSiStudioTabProps["dcsaAiAudit"]>(null);
  const [isExtractingDocAi, setIsExtractingDocAi] = useState(false);
  const [extractedDocAi, setExtractedDocAi] =
    useState<BookingSiStudioTabProps["extractedDocAi"]>(null);

  const handleRunDcsaCustomsCheck = async () => {
    setIsCheckingDcsaAi(true);
    try {
      const res = await fetch("/api/ai/dcsa-customs-check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bookingId: selectedBookingId || "bk_demo_01",
          shipmentId: "sh_demo_01",
          commodityDescription: activeBooking.commodityDescription,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        setDcsaAiAudit(data);
      }
    } catch (err) {
      console.error("Failed to run DCSA & Customs AI check:", err);
    } finally {
      setIsCheckingDcsaAi(false);
    }
  };

  const handleRunMultimodalExtract = async () => {
    setIsExtractingDocAi(true);
    try {
      const res = await fetch("/api/ai/extract-document", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rawText: `COMMERCIAL PACKING LIST & SHIPPING INSTRUCTIONS - Booking: ${activeBooking.bookingNumber || "BK-2026-67116"} - Vessel: ${activeBooking.vesselName} / ${activeBooking.voyageNumber} - Container: MSKU9284712 - Commodity: ${activeBooking.commodityDescription}`,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        setExtractedDocAi(data);
      }
    } catch (err) {
      console.error("Failed to run multimodal document extractor:", err);
    } finally {
      setIsExtractingDocAi(false);
    }
  };

  const rateLockQuotes = useMemo(() => {
    return buildRateLockQuotes(
      activeBooking.originPort,
      activeBooking.destinationPort,
      activeBooking.requestedEquipment.isoType,
      countdownSeconds,
    );
  }, [
    activeBooking.originPort,
    activeBooking.destinationPort,
    activeBooking.requestedEquipment.isoType,
    countdownSeconds,
  ]);

  const cutOffEval = useMemo(() => {
    if (!activeBooking.cutOffs) return null;
    return validateCutOffDeadlines(activeBooking.cutOffs);
  }, [activeBooking.cutOffs]);

  const bookingMutation = useMutation<
    { id: string; referenceNumber?: string },
    Error,
    RateLockQuote
  >({
    mutationFn: (quote) => bookRateQuoteRequest(quote, activeBooking),
    onSuccess: (created) => {
      refetchDbBookings();
      refetchOceanBookingDetails();
      if (created.id) {
        setSelectedBookingId(created.id);
      }
      setActiveTab("CUTOFF_RADAR");
      useAppStore.getState().addNotification({
        id: `bkg-rate-${Date.now()}`,
        title: "Tarifa reservada",
        message: `Reserva ${created.referenceNumber || created.id || ""} registrada en SQLite.`,
        type: "success",
        timestamp: new Date().toISOString(),
        read: false,
      });
    },
    onError: (err) => {
      useAppStore.getState().addNotification({
        id: `bkg-rate-err-${Date.now()}`,
        title: "Error al reservar tarifa",
        message: err.message || "No se pudo crear la reserva.",
        type: "error",
        timestamp: new Date().toISOString(),
        read: false,
      });
    },
  });

  const releaseMutation = useApiMutation<
    { booking: OceanBooking },
    Record<string, unknown>
  >("/ocean-booking/release-equipment", "POST", {
    onSuccess: (res) => {
      refetchDbBookings();
      refetchOceanBookingDetails();
      setActiveBooking(res.booking);
    },
  });

  const handleDownloadDraftBL = () => {
    downloadShippingInstructionsPdf(activeBooking);
  };

  const handleDownloadDepotPass = () => {
    downloadDepotGatePassPdf(activeBooking);
  };

  const handleCopyEdi = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedEdi(true);
    setTimeout(() => setCopiedEdi(false), 2000);
  };

  const handleOpenDrayage = (
    originId?: string,
    bkgRef?: string,
    containerNum?: string,
  ) => {
    setSelectedDrayageOriginId(originId);
    setDrayageBookingRef(bkgRef);
    setDrayageContainerNum(containerNum);
    setIsDrayageModalOpen(true);
  };

  const handleCreateNewBooking = async () => {
    setCreateBookingError(null);
    setIsCreatingBooking(true);
    try {
      const outcome = await submitNewBookingRequest(newBookingForm);
      if (outcome.ok) {
        setShowNewBookingModalState(false);
        if (outcome.data.id) {
          setSelectedBookingId(outcome.data.id);
        }
        await fetchDbBookings();
        useAppStore.getState().addNotification({
          id: `bkg-new-${Date.now()}`,
          title: "Reserva creada",
          message: `Reserva ${outcome.data.referenceNumber || outcome.data.id || ""} guardada correctamente.`,
          type: "success",
          timestamp: new Date().toISOString(),
          read: false,
        });
      } else {
        setCreateBookingError(outcome.error);
      }
    } catch (err) {
      setCreateBookingError(
        err instanceof Error ? err.message : "Error de red al crear la reserva",
      );
    } finally {
      setIsCreatingBooking(false);
    }
  };

  return {
    queryClient,
    activeTab,
    setActiveTab,
    selectedBookingId,
    setSelectedBookingId,
    searchTerm,
    setSearchTerm,
    copiedEdi,
    countdownSeconds,
    formatCountdown,
    showNewBookingModal,
    setShowNewBookingModal,
    createBookingError,
    isCreatingBooking,
    confirmError,
    dbBookings,
    loadingDbBookings,
    oceanBookingDetail,
    loadingOceanDetails,
    fetchDbBookings,
    confirmingBooking,
    setConfirmingBooking,
    confirmForm,
    setConfirmForm,
    isConfirmSubmitting,
    lastConversionResult,
    setLastConversionResult,
    isDrayageModalOpen,
    setIsDrayageModalOpen,
    selectedDrayageOriginId,
    setSelectedDrayageOriginId,
    drayageBookingRef,
    setDrayageBookingRef,
    drayageContainerNum,
    setDrayageContainerNum,
    newBookingForm,
    setNewBookingForm,
    handleOpenConfirmModal,
    handleConfirmBookingSubmit,
    handleCancelDbBooking,
    activeBooking,
    setActiveBooking,
    allBookings,
    siSuccessMsg,
    draftBlSuccessMsg,
    submitDcsSiMutation,
    generateDraftBlMutation,
    handleConfirmDcsSi,
    handleGenerateOfficialDraftBl,
    isCheckingDcsaAi,
    dcsaAiAudit,
    setDcsaAiAudit,
    isExtractingDocAi,
    extractedDocAi,
    setExtractedDocAi,
    handleRunDcsaCustomsCheck,
    handleRunMultimodalExtract,
    rateLockQuotes,
    cutOffEval,
    bookingMutation,
    releaseMutation,
    handleDownloadDraftBL,
    handleDownloadDepotPass,
    handleCopyEdi,
    handleOpenDrayage,
    handleCreateNewBooking,
  };
}
