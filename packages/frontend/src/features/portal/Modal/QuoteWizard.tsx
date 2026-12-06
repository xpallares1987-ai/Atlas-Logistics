import { useState } from "react";
import { motion } from "framer-motion";
import {
  Ship,
  Plane,
  Truck,
  ArrowRight,
  CheckCircle2,
  Calculator,
  Package,
  MapPin,
  X,
  AlertTriangle,
} from "lucide-react";
import { Button, Input, Select, Modal } from "@atlas/ui";
import { resolveApiUrl } from "../../../hooks/useApiQuery";

export interface PortalGeneratedQuote {
  id?: string;
  quoteNumber?: string;
  price: number;
  buyRateTotal?: number;
  sellMargin?: number;
  carrier?: string;
  equipment?: string;
  currency: string;
  eta: string;
  validUntil: string;
  validToIso?: string;
}

export interface PortalBookedQuote extends PortalGeneratedQuote {
  origin: string;
  destination: string;
  type: string;
  cargo: string;
  weight: string;
}

interface QuoteWizardModalProps {
  isOpen: boolean;
  onClose: () => void;
  onBook: (quote: PortalBookedQuote) => Promise<void> | void;
}

function deriveEquipmentCode(cargo: string): string {
  if (cargo.includes("40")) return "40HC";
  if (cargo.includes("LCL")) return "LCL";
  if (cargo.includes("Air")) return "AIR";
  return "20GP";
}

function estimateBaseRateUsd(
  type: string,
  equipment: string,
  weightKg: number,
): { buyRateTotal: number; transitDays: number } {
  const modeBase =
    type === "Air"
      ? 2400
      : type === "Rail"
        ? 1950
        : equipment === "40HC"
          ? 2950
          : equipment === "LCL"
            ? 980
            : 1850;
  const weightSurcharge = weightKg > 0 ? Math.round(weightKg * 0.12) : 0;
  const transitDays = type === "Air" ? 4 : type === "Rail" ? 18 : 24;
  return { buyRateTotal: modeBase + weightSurcharge, transitDays };
}

export function QuoteWizardModal({
  isOpen,
  onClose,
  onBook,
}: QuoteWizardModalProps) {
  const [step, setStep] = useState(1);
  const [formData, setFormData] = useState({
    origin: "",
    destination: "",
    type: "Ocean",
    cargo: "20ft Container",
    weight: "",
  });
  const [isQuoting, setIsQuoting] = useState(false);
  const [isBooking, setIsBooking] = useState(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [generatedQuote, setGeneratedQuote] =
    useState<PortalGeneratedQuote | null>(null);

  const handleNext = async () => {
    setQuoteError(null);
    if (step !== 2) {
      setStep(step + 1);
      return;
    }

    setIsQuoting(true);
    try {
      const equipment = deriveEquipmentCode(formData.cargo);
      const weightKg = Number(formData.weight) || 0;
      let carrier = "Atlas Multimodal Line";
      let { buyRateTotal, transitDays } = estimateBaseRateUsd(
        formData.type,
        equipment,
        weightKg,
      );

      const ratesRes = await fetch(
        resolveApiUrl(
          `/api/rates?origin=${encodeURIComponent(formData.origin)}&destination=${encodeURIComponent(formData.destination)}`,
        ),
        { credentials: "include" },
      ).catch(() => null);

      if (ratesRes?.ok) {
        const ratesList = (await ratesRes.json().catch(() => [])) as Array<{
          carrier?: string;
          totalFreight?: number;
          baseOceanFreight?: number;
          transitTime?: number;
        }>;
        const firstRate = Array.isArray(ratesList) ? ratesList[0] : undefined;
        if (firstRate) {
          const catalogTotal = Number(
            firstRate.totalFreight ?? firstRate.baseOceanFreight ?? 0,
          );
          if (catalogTotal > 0) {
            buyRateTotal = Math.round(catalogTotal);
          }
          if (firstRate.carrier) {
            carrier = firstRate.carrier;
          }
          if (firstRate.transitTime && firstRate.transitTime > 0) {
            transitDays = firstRate.transitTime;
          }
        }
      }

      const sellMargin = Math.round(buyRateTotal * 0.15);
      const sellRateTotal = buyRateTotal + sellMargin;
      const validToDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
      const quoteNumber = `QT-${Date.now().toString().slice(-6)}`;

      const createRes = await fetch(resolveApiUrl("/api/quotes"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          quoteNumber,
          origin: formData.origin,
          destination: formData.destination,
          carrier,
          equipment,
          buyRateTotal,
          sellMargin,
          sellRateTotal,
          status: "DRAFT",
          validTo: validToDate.toISOString(),
        }),
      });

      const created = await createRes.json().catch(() => ({}));
      if (!createRes.ok) {
        throw new Error(
          created?.error ||
            created?.message ||
            `Failed to generate quote (HTTP ${createRes.status})`,
        );
      }

      setGeneratedQuote({
        id: created.id,
        quoteNumber: created.quoteNumber || quoteNumber,
        price: Number(created.sellRateTotal ?? sellRateTotal),
        buyRateTotal,
        sellMargin,
        carrier,
        equipment,
        currency: "USD",
        eta: `${Math.max(1, transitDays - 2)}-${transitDays + 2} Days`,
        validUntil: validToDate.toLocaleDateString(),
        validToIso: validToDate.toISOString(),
      });
      setStep(3);
    } catch (err) {
      setQuoteError(
        err instanceof Error ? err.message : "Failed to calculate quote.",
      );
    } finally {
      setIsQuoting(false);
    }
  };

  const handleBook = async () => {
    if (!generatedQuote) return;
    setQuoteError(null);
    setIsBooking(true);
    try {
      await onBook({ ...formData, ...generatedQuote });
      setStep(1);
      setFormData({
        origin: "",
        destination: "",
        type: "Ocean",
        cargo: "20ft Container",
        weight: "",
      });
      setGeneratedQuote(null);
    } catch (err) {
      setQuoteError(
        err instanceof Error ? err.message : "Failed to complete booking.",
      );
    } finally {
      setIsBooking(false);
    }
  };

  const closeModal = () => {
    setStep(1);
    setQuoteError(null);
    setFormData({
      origin: "",
      destination: "",
      type: "Ocean",
      cargo: "20ft Container",
      weight: "",
    });
    setGeneratedQuote(null);
    onClose();
  };

  if (!isOpen) return null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={closeModal}
      hideCloseButton
      bodyClassName="p-0 bg-slate-50 flex flex-col h-full"
    >
      {/* Header */}
      <div className="bg-indigo-950 p-6 text-white flex justify-between items-center relative shrink-0">
        <div className="absolute inset-0 bg-gradient-to-r from-indigo-600/20 to-purple-600/20" />
        <div className="relative z-10 flex items-center gap-3">
          <div className="p-2 bg-white/10 rounded-xl backdrop-blur-md">
            <Calculator className="w-6 h-6 text-indigo-300" />
          </div>
          <div>
            <h2 className="text-xl font-bold">Instant Freight Quote</h2>
            <p className="text-indigo-200 text-sm">Step {step} of 3</p>
          </div>
        </div>
        <Button
          onClick={closeModal}
          variant="ghost"
          className="relative z-10 text-white/50 hover:text-white h-auto p-0"
        >
          <X className="w-6 h-6" />
        </Button>
      </div>

      {/* Progress Bar */}
      <div className="h-1 bg-slate-100 w-full shrink-0">
        <motion.div
          className="h-full bg-indigo-500"
          initial={{ width: "33%" }}
          animate={{ width: `${(step / 3) * 100}%` }}
          transition={{ duration: 0.3 }}
        />
      </div>

      {/* Content */}
      <div className="p-8 flex-1 overflow-y-auto bg-slate-50">
        {quoteError && (
          <div className="mb-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{quoteError}</span>
          </div>
        )}
        {step === 1 && (
          <motion.div
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -20 }}
          >
            <h3 className="text-lg font-bold text-slate-800 mb-6 flex items-center gap-2">
              <MapPin className="w-5 h-5 text-indigo-500" /> Route Details
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-8">
              <div className="space-y-2">
                <label className="text-sm font-semibold text-slate-600">
                  Origin Port
                </label>
                <Input
                  type="text"
                  placeholder="e.g. Shanghai, CN"
                  value={formData.origin}
                  onChange={(e) =>
                    setFormData({ ...formData, origin: e.target.value })
                  }
                />
              </div>
              <div className="space-y-2">
                <label className="text-sm font-semibold text-slate-600">
                  Destination Port
                </label>
                <Input
                  type="text"
                  placeholder="e.g. Los Angeles, US"
                  value={formData.destination}
                  onChange={(e) =>
                    setFormData({ ...formData, destination: e.target.value })
                  }
                />
              </div>
            </div>

            <h3 className="text-lg font-bold text-slate-800 mb-4 flex items-center gap-2">
              <Truck className="w-5 h-5 text-indigo-500" /> Transport Mode
            </h3>
            <div className="grid grid-cols-3 gap-4">
              {["Ocean", "Air", "Rail"].map((mode) => (
                <Button
                  key={mode}
                  onClick={() => setFormData({ ...formData, type: mode })}
                  variant="outline"
                  className={`p-4 h-auto rounded-xl border-2 flex-col items-center gap-2 ${
                    formData.type === mode
                      ? "border-indigo-500 bg-indigo-50 text-indigo-700 shadow-sm"
                      : "border-slate-200 hover:border-indigo-200 text-slate-500 hover:bg-slate-50"
                  }`}
                >
                  {mode === "Ocean" && <Ship className="w-6 h-6" />}
                  {mode === "Air" && <Plane className="w-6 h-6" />}
                  {mode === "Rail" && <Truck className="w-6 h-6" />}
                  <span className="font-medium">{mode}</span>
                </Button>
              ))}
            </div>
          </motion.div>
        )}

        {step === 2 && (
          <motion.div
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -20 }}
          >
            <h3 className="text-lg font-bold text-slate-800 mb-6 flex items-center gap-2">
              <Package className="w-5 h-5 text-indigo-500" /> Cargo Details
            </h3>
            <div className="space-y-6">
              <div className="space-y-2">
                <label className="text-sm font-semibold text-slate-600">
                  Cargo Type / Size
                </label>
                <Select
                  value={formData.cargo}
                  onChange={(e) =>
                    setFormData({ ...formData, cargo: e.target.value })
                  }
                >
                  <option>20ft Container</option>
                  <option>40ft Container</option>
                  <option>LCL (Less than Container Load)</option>
                  <option>Air Freight (Pallets)</option>
                </Select>
              </div>
              <div className="space-y-2">
                <label className="text-sm font-semibold text-slate-600">
                  Total Weight (kg) - Optional
                </label>
                <Input
                  type="number"
                  placeholder="e.g. 5000"
                  value={formData.weight}
                  onChange={(e) =>
                    setFormData({ ...formData, weight: e.target.value })
                  }
                />
              </div>
            </div>

            {isQuoting && (
              <div className="mt-8 flex flex-col items-center justify-center p-8 bg-indigo-50 rounded-2xl border border-indigo-100">
                <div className="animate-spin rounded-full h-10 w-10 border-4 border-indigo-200 border-t-indigo-600 mb-4" />
                <p className="text-indigo-800 font-medium">
                  Calculating optimal routes and rates...
                </p>
              </div>
            )}
          </motion.div>
        )}

        {step === 3 && generatedQuote && (
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
          >
            <div className="text-center mb-8">
              <div className="w-16 h-16 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto mb-4">
                <CheckCircle2 className="w-8 h-8" />
              </div>
              <h3 className="text-2xl font-black text-slate-800">
                Quote Ready!
              </h3>
              <p className="text-slate-500">
                Based on real-time market rates for your route.
              </p>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden mb-8">
              <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-slate-50">
                <div>
                  <p className="text-sm text-slate-500 uppercase tracking-wider font-semibold">
                    Total Cost
                  </p>
                  <p className="text-4xl font-black text-indigo-600">
                    ${generatedQuote.price.toLocaleString()}{" "}
                    <span className="text-lg text-slate-400 font-medium">
                      {generatedQuote.currency}
                    </span>
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-sm text-slate-500 uppercase tracking-wider font-semibold">
                    Est. Transit Time
                  </p>
                  <p className="text-xl font-bold text-slate-800">
                    {generatedQuote.eta}
                  </p>
                </div>
              </div>
              <div className="p-6 grid grid-cols-2 gap-y-4 text-sm">
                <div>
                  <span className="text-slate-500">Route:</span>{" "}
                  <span className="font-semibold text-slate-800">
                    {formData.origin} &rarr; {formData.destination}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">Mode:</span>{" "}
                  <span className="font-semibold text-slate-800">
                    {formData.type}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">Cargo:</span>{" "}
                  <span className="font-semibold text-slate-800">
                    {formData.cargo}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">Valid Until:</span>{" "}
                  <span className="font-semibold text-slate-800">
                    {generatedQuote.validUntil}
                  </span>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </div>

      {/* Footer Actions */}
      <div className="p-6 bg-white border-t border-slate-100 flex justify-between items-center">
        {step > 1 && step < 3 && !isQuoting ? (
          <Button
            onClick={() => setStep(step - 1)}
            variant="ghost"
            className="px-6 py-2.5 text-slate-600 hover:bg-slate-100"
          >
            Back
          </Button>
        ) : (
          <div />
        )}

        {!isQuoting && (
          <Button
            onClick={
              step === 3 ? () => void handleBook() : () => void handleNext()
            }
            disabled={
              isBooking ||
              (step === 1 && (!formData.origin || !formData.destination))
            }
            className="px-8 py-3 rounded-xl font-bold shadow-lg shadow-indigo-600/20"
          >
            {step === 1 && "Next Step"}
            {step === 2 && "Generate Quote"}
            {step === 3 && (isBooking ? "Booking..." : "Book Now")}
            {step !== 3 && <ArrowRight className="w-5 h-5 ml-2" />}
          </Button>
        )}
      </div>
    </Modal>
  );
}
