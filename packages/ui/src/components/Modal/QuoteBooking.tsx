import React, { useState } from "react";
import { Ship, Shield, X } from "lucide-react";
import { motion } from "framer-motion";
import { QuoteBookingDetails } from "./QuoteBooking/Panel/Details";
import { QuoteBookingPayment } from "./QuoteBooking/Panel/Payment";
import { QuoteBookingConfirmation } from "./QuoteBooking/Panel/Confirmation";

export interface QuoteDrayageInfo {
  distanceKm?: number;
  co2WtwKg?: number;
  conventionalDieselKgCO2e?: number;
  totalGrossCost?: number;
  totalGross?: number;
  [key: string]: unknown;
}

export interface QuoteBookingDrayageOrder {
  orderNumber?: string;
  status?: string;
  haulier?: string;
  distanceKm?: number;
  co2WtwKg?: number;
}

export interface QuoteBookingResult {
  quote?: {
    id?: string;
    quoteNumber?: string;
  };
  booking?: {
    carrier?: string;
    carrierBookingNumber?: string;
    referenceNumber?: string;
    vessel?: string;
    voyage?: string;
    containerNumber?: string;
    sealNumber?: string;
    cutOffDate?: string;
    drayageOrder?: QuoteBookingDrayageOrder;
  };
  payment?: {
    mode?: string;
    amount?: number;
    currency?: string;
    proformaInvoiceNumber?: string;
    escrowBlock?: {
      blockNumber?: number;
      txHash?: string;
    };
  };
  edi?: {
    dcsaEvent?: {
      eventTypeCode?: string;
    };
  };
  drayageOrder?: QuoteBookingDrayageOrder;
  links?: {
    shipment360Url?: string;
    ediHubUrl?: string;
    smartContractsUrl?: string;
  };
}

export interface QuoteBookingModalProps {
  isOpen: boolean;
  onClose: () => void;
  quote: {
    id?: string;
    quoteNumber?: string;
    origin: string;
    destination: string;
    carrier: string;
    equipment: string;
    sellRateTotal: number;
    buyRateTotal?: number;
    sellMargin?: number;
    currency?: string;
    transitDays?: number;
    validTo?: string;
    serviceLine?: string;
    drayageQuote?: QuoteDrayageInfo | null;
    haulierAddressId?: string;
    drayageDestinationAddressId?: string;
  };
  onSuccess?: (bookingResult: QuoteBookingResult) => void;
}

export function QuoteBookingModal({
  isOpen,
  onClose,
  quote,
  onSuccess,
}: QuoteBookingModalProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Form inputs
  const [shipperName, setShipperName] = useState("Atlas Global Shipper S.A.");
  const [consigneeName, setConsigneeName] = useState(
    "Continental Distribution Hub Ltd",
  );
  const [commodityDescription, setCommodityDescription] = useState(
    "Equipos Electrónicos de Alta Precisión y Repuestos Industriales",
  );
  const [grossWeightKg, setGrossWeightKg] = useState("18500");
  const [specialInstructions, setSpecialInstructions] = useState(
    "Estiba bajo cubierta. Mantener sellos de alta seguridad intactos.",
  );
  const [paymentMode, setPaymentMode] = useState<
    "ESCROW_SMART_CONTRACT" | "NET_30_CREDIT"
  >("ESCROW_SMART_CONTRACT");

  // Success Result
  const [resultData, setResultData] = useState<QuoteBookingResult | null>(null);

  if (!isOpen) return null;

  const currencySymbol = quote.currency === "EUR" ? "€" : "$";

  const handleNextStep = (e: React.FormEvent) => {
    e.preventDefault();
    setStep(2);
  };

  const handleConfirmAndBook = async () => {
    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      const quoteIdParam =
        quote.id && quote.id !== "dynamic" ? quote.id : "dynamic";
      const payload = {
        quoteNumber: quote.quoteNumber,
        origin: quote.origin,
        destination: quote.destination,
        carrier: quote.carrier,
        equipment: quote.equipment,
        rateAmount: quote.sellRateTotal,
        buyRateTotal: quote.buyRateTotal,
        sellMargin: quote.sellMargin,
        currency: quote.currency || "USD",
        transitDays: quote.transitDays || 28,
        validTo: quote.validTo,
        shipperName,
        consigneeName,
        commodityDescription,
        grossWeightKg: Number(grossWeightKg) || 18500,
        specialInstructions,
        paymentMode,
        drayageQuote: quote.drayageQuote || null,
        haulierAddressId: quote.haulierAddressId || null,
        drayageDestinationAddressId: quote.drayageDestinationAddressId || null,
      };

      const response = await fetch(
        `/api/quotes/${quoteIdParam}/accept-and-book`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );

      if (!response.ok) {
        const errJson = await response.json().catch(() => ({}));
        throw new Error(
          errJson.error ||
            `Error ${response.status}: Error al emitir la reserva.`,
        );
      }

      const data = (await response.json()) as QuoteBookingResult;
      setResultData(data);
      setStep(3);
      if (onSuccess) {
        onSuccess(data);
      }
    } catch (err: unknown) {
      setErrorMessage(
        err instanceof Error ? err.message : "No se pudo procesar la reserva.",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const navigateTo = (path: string) => {
    window.dispatchEvent(new CustomEvent("app-navigate", { detail: { path } }));
    onClose();
  };

  const handleDownloadPdf = async () => {
    try {
      const quoteId = resultData?.quote?.id || quote.id;
      if (quoteId) {
        const res = await fetch(`/api/quotes/${quoteId}/pdf`);
        if (res.ok) {
          const blob = await res.blob();
          const url = window.URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `Quote-${resultData?.quote?.quoteNumber || quote.quoteNumber || "Confirmation"}.pdf`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          window.URL.revokeObjectURL(url);
          return;
        }
      }
      // Direct stream fallback
      const directRes = await fetch(`/api/quotes/generate-pdf`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          quoteNumber: resultData?.quote?.quoteNumber || quote.quoteNumber,
          customer: shipperName,
          origin: quote.origin,
          destination: quote.destination,
          carrier: quote.carrier,
          equipment: quote.equipment,
          buyRateTotal: quote.buyRateTotal || quote.sellRateTotal * 0.85,
          sellMargin: quote.sellMargin || quote.sellRateTotal * 0.15,
          sellRateTotal: quote.sellRateTotal,
          currency: quote.currency || "USD",
          validTo: quote.validTo,
          transitDays: quote.transitDays || 28,
        }),
      });
      if (directRes.ok) {
        const blob = await directRes.blob();
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `Booking-Confirmation-${resultData?.booking?.referenceNumber || "BKG"}.pdf`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.URL.revokeObjectURL(url);
      }
    } catch (err) {
      console.error("Error al descargar PDF:", err);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="quote-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-md"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95 }}
        className="relative w-full max-w-3xl overflow-hidden bg-slate-900 border border-slate-700/60 rounded-3xl shadow-2xl flex flex-col max-h-[90vh]"
      >
        {/* Modal Header */}
        <div className="relative px-8 py-5 border-b border-slate-800 bg-slate-900/90 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-indigo-500/10 border border-indigo-500/30 text-indigo-400">
              <Ship className="w-6 h-6" />
            </div>
            <div>
              <h2
                id="quote-modal-title"
                className="text-lg font-black tracking-tight text-white flex items-center gap-2"
              >
                Automatización Comercial: Quote-to-Booking
                <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 font-semibold font-mono">
                  EDI 300 / 301
                </span>
              </h2>
              <p className="text-xs text-slate-400">
                Paso {step} de 3 · Cotización #{quote.quoteNumber || "QT-DYN"}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Cerrar modal de reserva"
            className="p-2 text-slate-400 hover:text-white rounded-xl hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-8 overflow-y-auto flex-1 space-y-6">
          {errorMessage && (
            <div className="p-4 rounded-xl bg-red-950/50 border border-red-500/40 text-red-300 text-sm flex items-center gap-3">
              <Shield className="w-5 h-5 text-red-400 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* Stepper Indicator */}
          <div className="flex items-center justify-between max-w-md mx-auto mb-6">
            <div className="flex items-center gap-2">
              <div
                className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold ${
                  step >= 1
                    ? "bg-indigo-600 text-white shadow-[0_0_12px_rgba(99,102,241,0.5)]"
                    : "bg-slate-800 text-slate-500"
                }`}
              >
                1
              </div>
              <span
                className={`text-xs font-semibold ${step >= 1 ? "text-indigo-400" : "text-slate-500"}`}
              >
                Detalles Operativos
              </span>
            </div>
            <div
              className={`flex-1 h-0.5 mx-3 ${step >= 2 ? "bg-indigo-500" : "bg-slate-800"}`}
            />
            <div className="flex items-center gap-2">
              <div
                className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold ${
                  step >= 2
                    ? "bg-indigo-600 text-white shadow-[0_0_12px_rgba(99,102,241,0.5)]"
                    : "bg-slate-800 text-slate-500"
                }`}
              >
                2
              </div>
              <span
                className={`text-xs font-semibold ${step >= 2 ? "text-indigo-400" : "text-slate-500"}`}
              >
                Modalidad de Pago
              </span>
            </div>
            <div
              className={`flex-1 h-0.5 mx-3 ${step >= 3 ? "bg-emerald-500" : "bg-slate-800"}`}
            />
            <div className="flex items-center gap-2">
              <div
                className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold ${
                  step >= 3
                    ? "bg-emerald-500 text-white shadow-[0_0_12px_rgba(16,185,129,0.5)]"
                    : "bg-slate-800 text-slate-500"
                }`}
              >
                3
              </div>
              <span
                className={`text-xs font-semibold ${step >= 3 ? "text-emerald-400" : "text-slate-500"}`}
              >
                Confirmación
              </span>
            </div>
          </div>

          {/* STEP 1: OPERATIONAL DETAILS */}
          {step === 1 && (
            <QuoteBookingDetails
              quote={quote}
              currencySymbol={currencySymbol}
              shipperName={shipperName}
              setShipperName={setShipperName}
              consigneeName={consigneeName}
              setConsigneeName={setConsigneeName}
              commodityDescription={commodityDescription}
              setCommodityDescription={setCommodityDescription}
              grossWeightKg={grossWeightKg}
              setGrossWeightKg={setGrossWeightKg}
              specialInstructions={specialInstructions}
              setSpecialInstructions={setSpecialInstructions}
              onSubmitNext={handleNextStep}
              onClose={onClose}
            />
          )}

          {/* STEP 2: PAYMENT MODE SELECTION */}
          {step === 2 && (
            <QuoteBookingPayment
              paymentMode={paymentMode}
              setPaymentMode={setPaymentMode}
              sellRateTotal={quote.sellRateTotal}
              currencySymbol={currencySymbol}
              isSubmitting={isSubmitting}
              onBack={() => setStep(1)}
              onConfirmAndBook={handleConfirmAndBook}
            />
          )}

          {/* STEP 3: INTERACTIVE SUCCESS CARD */}
          {step === 3 && resultData && (
            <QuoteBookingConfirmation
              resultData={resultData}
              currencySymbol={currencySymbol}
              onNavigateTo={navigateTo}
              onDownloadPdf={handleDownloadPdf}
              onClose={onClose}
            />
          )}
        </div>
      </motion.div>
    </div>
  );
}
