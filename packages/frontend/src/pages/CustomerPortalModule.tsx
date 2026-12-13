import { useState } from "react";
import {
  PackageSearch,
  FileText,
  Search,
  PlusCircle,
  AlertTriangle,
  CheckCircle2,
  ShieldAlert,
} from "lucide-react";
import {
  ShipmentTracker,
  DocumentUpload,
  ShipmentDossier,
  QuoteWizardModal,
  type PortalBookedQuote,
} from "../features/portal";
import { Button, Input } from "@atlas/ui";
import { motion } from "framer-motion";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { resolveApiUrl } from "../hooks/useApiQuery";

interface PortalShipmentEvent {
  status: string;
  location: string;
  date: string | Date;
}

interface SanitizedPortalAlert {
  id: string;
  category: string;
  severity: string;
  status: string;
  customerMessage: string;
  recordedAt: string;
}

interface PortalShipmentItem {
  id: string;
  referenceNumber: string;
  poNumber: string;
  origin: string;
  destination: string;
  status: string;
  progress: number;
  events: PortalShipmentEvent[];
  activeAlerts: SanitizedPortalAlert[];
}

export default function CustomerPortalModule() {
  const [searchQuery, setSearchQuery] = useState("");
  const [isQuoteModalOpen, setIsQuoteModalOpen] = useState(false);
  const [bookingError, setBookingError] = useState<string | null>(null);
  const queryClient = useQueryClient();

  const {
    data: rawShipments = [],
    isLoading,
    isError: isShipmentsError,
    error: shipmentsError,
  } = useQuery({
    queryKey: ["clientShipments"],
    queryFn: async () => {
      const res = await fetch(resolveApiUrl("/api/tracking/my-shipments"), {
        credentials: "include",
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        const message =
          body && typeof body === "object" && "error" in body && body.error
            ? String(body.error)
            : body &&
                typeof body === "object" &&
                "message" in body &&
                body.message
              ? String(body.message)
              : `Failed to fetch shipments (HTTP ${res.status})`;
        throw new Error(message);
      }
      return Array.isArray(body) ? body : [];
    },
  });

  const shipments: PortalShipmentItem[] = rawShipments.map(
    (s: {
      id: string;
      referenceNumber?: string;
      status: string;
      origin?: string | null;
      destination?: string | null;
      events?: PortalShipmentEvent[];
      activeAlerts?: SanitizedPortalAlert[];
    }) => {
      let prog = 10;
      if (s.status === "IN_TRANSIT") prog = 60;
      if (s.status === "CUSTOMS_CLEARED" || s.status === "CUSTOMS") prog = 80;
      if (s.status === "DELIVERED") prog = 100;

      const shortRef = s.id.substring(0, 8).toUpperCase();
      return {
        id: s.id,
        referenceNumber: s.referenceNumber || shortRef,
        poNumber: `PO-${shortRef}`,
        origin: s.origin || "—",
        destination: s.destination || "—",
        status: s.status,
        progress: prog,
        events: Array.isArray(s.events) ? s.events : [],
        activeAlerts: Array.isArray(s.activeAlerts) ? s.activeAlerts : [],
      };
    },
  );

  const downloadHBL = async (shipment: PortalShipmentItem) => {
    try {
      // Backend generated PDF
      window.open(resolveApiUrl(`/api/documents/hbl/${shipment.id}`), "_blank");
    } catch (err) {
      console.error(err);
      setBookingError("Error downloading document");
    }
  };

  const handleBookQuote = async (quote: PortalBookedQuote) => {
    setBookingError(null);
    const quoteId = quote.id || "dynamic";
    const res = await fetch(
      resolveApiUrl(`/api/quotes/${quoteId}/accept-and-book`),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          quoteNumber: quote.quoteNumber,
          origin: quote.origin,
          destination: quote.destination,
          carrier: quote.carrier || "Atlas Direct Carrier",
          equipment: quote.equipment || quote.cargo,
          rateAmount: quote.price,
          buyRateTotal: quote.buyRateTotal,
          sellMargin: quote.sellMargin,
          currency: quote.currency || "USD",
          validTo: quote.validToIso,
          grossWeightKg: quote.weight ? Number(quote.weight) : undefined,
          paymentMode: "NET_30_CREDIT",
        }),
      },
    );

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg =
        data?.error ||
        data?.message ||
        `Failed to book quote (HTTP ${res.status})`;
      setBookingError(msg);
      throw new Error(msg);
    }

    setIsQuoteModalOpen(false);
    queryClient.invalidateQueries({ queryKey: ["clientShipments"] });
  };

  const filteredShipments = shipments.filter(
    (s) =>
      s.referenceNumber.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (s.poNumber &&
        s.poNumber.toLowerCase().includes(searchQuery.toLowerCase())),
  );

  return (
    <div className="flex flex-col h-full bg-slate-50 text-slate-900">
      {/* Portal Header - Simplified for Clients */}
      <div className="bg-indigo-950 text-white px-8 py-10 shrink-0 relative overflow-hidden">
        <div className="absolute top-0 left-0 w-full h-full bg-gradient-to-r from-indigo-900 to-indigo-950 opacity-90 z-0"></div>
        <div className="absolute top-0 right-0 w-1/2 h-full bg-[url('https://www.transparenttextures.com/patterns/cubes.png')] opacity-10 z-0 mix-blend-overlay"></div>

        <div className="relative z-10 flex flex-col md:flex-row justify-between items-start md:items-end gap-6 max-w-7xl mx-auto">
          <div>
            <span className="text-indigo-400 font-bold tracking-widest text-xs uppercase mb-2 block">
              Client Portal
            </span>
            <h1 className="text-4xl font-black text-white mb-2">
              My Shipments
            </h1>
            <p className="text-indigo-200 max-w-xl">
              Track your cargo, view estimated arrival times, and download
              documents in real-time.
            </p>
          </div>

          <div className="w-full md:w-auto flex flex-col md:flex-row items-center gap-4 relative">
            <div className="w-full md:w-80">
              <Input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by B/L or PO Number..."
                leftIcon={<Search size={16} />}
              />
            </div>

            <Button
              onClick={() => setIsQuoteModalOpen(true)}
              className="w-full md:w-auto px-6 py-3 bg-emerald-700 hover:bg-emerald-600 text-white font-bold rounded-xl shadow-lg shadow-emerald-700/20 whitespace-nowrap"
            >
              <PlusCircle className="w-5 h-5 mr-2" />
              Get Instant Quote
            </Button>
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-auto p-8">
        <div className="max-w-7xl mx-auto space-y-6">
          {(bookingError || isShipmentsError) && (
            <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                {bookingError ||
                  (shipmentsError instanceof Error
                    ? shipmentsError.message
                    : "Unable to load shipments.")}
              </span>
            </div>
          )}
          {isLoading && (
            <div className="flex justify-center p-10">
              <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-indigo-600"></div>
            </div>
          )}
          {!isLoading &&
            filteredShipments.map((shipment, idx: number) => (
              <motion.div
                key={shipment.id}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: idx * 0.1, duration: 0.4 }}
                whileHover={{ y: -5 }}
                className="bg-white rounded-xl shadow-sm border border-slate-100 p-4 transition-shadow hover:shadow-md"
              >
                <div className="flex justify-end mb-4">
                  <Button
                    onClick={() => downloadHBL(shipment)}
                    variant="outline"
                    className="px-3 py-1.5 text-sm font-medium text-indigo-600 bg-indigo-50 border-transparent hover:bg-indigo-100"
                  >
                    <FileText className="w-4 h-4 mr-2" /> Download HBL
                  </Button>
                </div>
                {shipment.activeAlerts.length > 0 && (
                  <div
                    className="mb-4 space-y-2"
                    aria-label="Shipment operational status notices"
                  >
                    {shipment.activeAlerts.map((alert) => {
                      const isResolved =
                        alert.status === "RESOLVED" ||
                        alert.status === "WAIVED";
                      const isCritical =
                        !isResolved &&
                        (alert.severity === "CRITICAL" ||
                          alert.severity === "HIGH");
                      return (
                        <div
                          key={alert.id}
                          data-testid={`portal-alert-${alert.id}`}
                          className={`p-3 rounded-xl border text-xs flex items-start justify-between gap-3 ${
                            isResolved
                              ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                              : isCritical
                                ? "bg-rose-50 border-rose-200 text-rose-900"
                                : "bg-amber-50 border-amber-200 text-amber-900"
                          }`}
                        >
                          <div className="flex items-start gap-2">
                            {isResolved ? (
                              <CheckCircle2
                                className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5"
                                aria-hidden="true"
                              />
                            ) : (
                              <ShieldAlert
                                className={`w-4 h-4 shrink-0 mt-0.5 ${
                                  isCritical
                                    ? "text-rose-600"
                                    : "text-amber-600"
                                }`}
                                aria-hidden="true"
                              />
                            )}
                            <div className="space-y-0.5">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-bold uppercase tracking-wide text-[10px]">
                                  {alert.category.replace(/_/g, " ")}
                                </span>
                                <span
                                  className={`px-1.5 py-0.5 rounded font-bold uppercase text-[10px] ${
                                    isResolved
                                      ? "bg-emerald-100 text-emerald-800"
                                      : isCritical
                                        ? "bg-rose-100 text-rose-800"
                                        : "bg-amber-100 text-amber-800"
                                  }`}
                                >
                                  {alert.status}
                                </span>
                              </div>
                              <p className="font-medium leading-snug">
                                {alert.customerMessage}
                              </p>
                            </div>
                          </div>
                          <span className="text-[11px] opacity-75 whitespace-nowrap font-mono">
                            {new Date(alert.recordedAt).toLocaleDateString()}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
                <ShipmentTracker shipment={shipment} />
                <ShipmentDossier shipmentId={shipment.id} />
                <DocumentUpload shipmentId={shipment.id} />
              </motion.div>
            ))}

          {!isLoading && filteredShipments.length === 0 && (
            <div className="text-center py-20 bg-white rounded-2xl border border-slate-200 border-dashed">
              <PackageSearch className="w-12 h-12 text-slate-300 mx-auto mb-4" />
              <h3 className="text-lg font-bold text-slate-700">
                No shipments found
              </h3>
              <p className="text-slate-500">
                Try adjusting your search criteria.
              </p>
            </div>
          )}
        </div>
      </div>

      <QuoteWizardModal
        isOpen={isQuoteModalOpen}
        onClose={() => setIsQuoteModalOpen(false)}
        onBook={handleBookQuote}
      />
    </div>
  );
}
