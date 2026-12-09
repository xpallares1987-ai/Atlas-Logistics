/**
 * @file useEdiIntegration.ts
 * @description Custom hook managing EDIFACT, ANSI X12, and DCSA 3.0 simulation, AST parsing, outbound generation, and non-blocking toast notifications for EdiIntegrationModule.
 * @module @atlas/frontend/components/edi/hooks
 * @see {@link docs/adr/0020-frontend-modular-decomposition-and-file-size-guardrails.md}
 */

import { useEffect, useState } from "react";
import { notify } from "../../../store/useUiFeedbackStore";
import type {
  DcsaEventItem,
  DcsaSubscriptionItem,
  EdiOutboundResult,
  EdiScmShipmentOption,
  InterchangeRecord,
  PartnerRecord,
} from "../../../types/edi-integration.types";

export function useEdiIntegration() {
  // DCSA 3.0 Hub State
  const [dcsaEvents, setDcsaEvents] = useState<DcsaEventItem[]>([]);
  const [dcsaSubscriptions, setDcsaSubscriptions] = useState<
    DcsaSubscriptionItem[]
  >([]);
  const [selectedDcsaEvent, setSelectedDcsaEvent] =
    useState<DcsaEventItem | null>(null);
  const [dcsaFilterType, setDcsaFilterType] = useState<string>("ALL");
  const [isSimulating, setIsSimulating] = useState(false);
  const [simulationResult, setSimulationResult] = useState<Record<
    string,
    unknown
  > | null>(null);

  // Simulator Inputs
  const [simCarrier, setSimCarrier] = useState<
    "MSCU" | "MAEU" | "CMDU" | "HLCU"
  >("MSCU");
  const [simEventType, setSimEventType] = useState<
    "EQUIPMENT" | "TRANSPORT" | "SHIPMENT"
  >("EQUIPMENT");
  const [simEventTypeCode, setSimEventTypeCode] = useState("LOAD");
  const [simBookingRef, setSimBookingRef] = useState("BK-2026-9042");
  const [simContainerNum, setSimContainerNum] = useState("MSKU9821034");
  const [simLocode, setSimLocode] = useState("ESVLC");
  const [simIsDisruption, setSimIsDisruption] = useState(false);
  const [simDisruptionReason, setSimDisruptionReason] = useState(
    "Rollover / Contenedor no embarcado por sobreocupación de bodega en terminal",
  );

  // Webhook Subscription Form
  const [subCarrier, setSubCarrier] = useState("MSCU");
  const [subUrl, setSubUrl] = useState(
    "https://api.atlaslogistics.internal/webhooks/dcsa/v3",
  );
  const [subSecret, setSubSecret] = useState("carrier-secret-key-prod-2026");
  const [isSubmittingSub, setIsSubmittingSub] = useState(false);

  // Studio State
  const [ediInput, setEdiInput] = useState("");
  const [isParsing, setIsParsing] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [parseResult, setParseResult] = useState<Record<
    string,
    unknown
  > | null>(null);
  const [processResult, setProcessResult] = useState<Record<
    string,
    unknown
  > | null>(null);
  const [selectedSegment, setSelectedSegment] = useState<Record<
    string,
    unknown
  > | null>(null);

  // Outbound Generator State
  const [outboundFormat, setOutboundFormat] = useState<
    "304" | "310" | "IFTMIN" | "204"
  >("304");
  const [bookingRef, setBookingRef] = useState("BK-2026-9042");
  const [consignorName, setConsignorName] = useState("IBERIA EXPORT SL");
  const [consigneeName, setConsigneeName] = useState("GLOBAL LOGISTICS US INC");
  const [originLocode, setOriginLocode] = useState("ESVLC");
  const [destLocode, setDestLocode] = useState("USNYC");
  const [cargoDesc, setCargoDesc] = useState(
    "INDUSTRIAL AUTOMATION SPARE PARTS",
  );
  const [containerNum, setContainerNum] = useState("MSKU9821034");
  const [sealNum, setSealNum] = useState("SL-993821");
  const [vesselName, setVesselName] = useState("MSC ISABELLA");
  const [voyageNum, setVoyageNum] = useState("V-2026-44E");

  // SOLAS VGM Specifics (EDI 304)
  const [vgmWeightKg, setVgmWeightKg] = useState(18500);
  const [vgmMethod, setVgmMethod] = useState<"METHOD_1" | "METHOD_2">(
    "METHOD_1",
  );
  const [vgmPerson, setVgmPerson] = useState(
    "Carlos Mendoza (Atlas Port Supervisor)",
  );

  // Ocean Invoice Specifics (EDI 310)
  const [invoiceNumber, setInvoiceNumber] = useState("INV-MSC-2026-8819");
  const [billOfLading, setBillOfLading] = useState("MEDUST991823");
  const [currency, setCurrency] = useState("USD");
  const [baseFreightRate, setBaseFreightRate] = useState(2450);
  const [bafAmount, setBafAmount] = useState(380);
  const [thcAmount, setThcAmount] = useState(195);

  const [isGenerating, setIsGenerating] = useState(false);
  const [outboundResult, setOutboundResult] =
    useState<EdiOutboundResult | null>(null);

  // Audit Ledger & Partners Directory
  const [interchanges, setInterchanges] = useState<InterchangeRecord[]>([]);
  const [filterQuery, setFilterQuery] = useState("");
  const [selectedInterchange, setSelectedInterchange] =
    useState<InterchangeRecord | null>(null);
  const [partners, setPartners] = useState<PartnerRecord[]>([]);
  const [scmShipments, setScmShipments] = useState<EdiScmShipmentOption[]>([]);

  const fetchScmShipments = async () => {
    try {
      const res = await fetch("/api/shipments");
      if (res.ok) {
        const data = await res.json();
        setScmShipments(Array.isArray(data) ? data : data.data || []);
      }
    } catch (e) {
      console.error("Failed to load real SCM shipments", e);
    }
  };

  const fetchDcsaEvents = async () => {
    try {
      const res = await fetch("/api/dcsa/events");
      if (res.ok) {
        const data = await res.json();
        setDcsaEvents(data.data || []);
      }
    } catch (e) {
      console.error("Failed to load DCSA events", e);
    }
  };

  const fetchDcsaSubscriptions = async () => {
    try {
      const res = await fetch("/api/dcsa/event-subscriptions");
      if (res.ok) {
        const data = await res.json();
        setDcsaSubscriptions(data.data || []);
      }
    } catch (e) {
      console.error("Failed to load DCSA subscriptions", e);
    }
  };

  const fetchInterchanges = async () => {
    try {
      const res = await fetch("/api/edi/interchanges");
      if (res.ok) {
        const data = await res.json();
        setInterchanges(data.data || []);
      }
    } catch (e) {
      console.error("Failed to load interchanges", e);
    }
  };

  const fetchPartners = async () => {
    try {
      const res = await fetch("/api/edi/partners");
      if (res.ok) {
        const data = await res.json();
        setPartners(data.data || []);
      }
    } catch (e) {
      console.error("Failed to load EDI partners", e);
    }
  };

  useEffect(() => {
    fetchDcsaEvents();
    fetchDcsaSubscriptions();
    fetchInterchanges();
    fetchPartners();
    fetchScmShipments();
  }, []);

  const handleScmPreFill = (shipmentId: string) => {
    const s = scmShipments.find((item) => item.shipmentId === shipmentId);
    if (!s) return;
    if (s.shipmentReference) setBookingRef(s.shipmentReference);
    if (s.equipmentReference) setContainerNum(s.equipmentReference);
    if (s.originPort) setOriginLocode(s.originPort);
    if (s.destinationPort) setDestLocode(s.destinationPort);
    if (s.carrierCode) setSimCarrier(s.carrierCode);
    if (s.carrierName) setVesselName(s.carrierName);
    if (s.cargoWeight) {
      setVgmWeightKg(Number(s.cargoWeight));
    }
  };

  const handleSimulateCarrierEvent = async () => {
    setIsSimulating(true);
    setSimulationResult(null);
    try {
      const eventPayload = {
        carrierCode: simCarrier,
        eventType: simEventType,
        eventTypeCode: simEventTypeCode,
        bookingReference: simBookingRef,
        containerNumber: simContainerNum,
        locode: simLocode,
        isDisruption: simIsDisruption,
        disruptionReason: simIsDisruption ? simDisruptionReason : undefined,
      };

      const res = await fetch("/api/dcsa/simulate-event", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(eventPayload),
      });

      const data = await res.json();
      if (data.success) {
        setSimulationResult(data);
        await fetchDcsaEvents();
      } else {
        notify.error(`Error al simular evento DCSA: ${data.error}`, "DCSA 3.0");
      }
    } catch (err: unknown) {
      notify.error(
        `Error en simulación: ${err instanceof Error ? err.message : String(err)}`,
        "DCSA 3.0",
      );
    } finally {
      setIsSimulating(false);
    }
  };

  const handleCreateSubscription = async () => {
    setIsSubmittingSub(true);
    try {
      const res = await fetch("/api/dcsa/event-subscriptions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          carrierCode: subCarrier,
          callbackUrl: subUrl,
          secretToken: subSecret,
          eventTypeFilters: "EQUIPMENT,TRANSPORT,SHIPMENT",
        }),
      });

      const data = await res.json();
      if (data.success) {
        await fetchDcsaSubscriptions();
        notify.success(
          "¡Suscripción Webhook DCSA registrada con éxito!",
          "DCSA 3.0",
        );
      } else {
        notify.error(`Error: ${data.error}`, "DCSA 3.0");
      }
    } catch (err: unknown) {
      notify.error(
        `Error de red: ${err instanceof Error ? err.message : String(err)}`,
        "DCSA 3.0",
      );
    } finally {
      setIsSubmittingSub(false);
    }
  };

  const handleParse = async () => {
    if (!ediInput.trim()) return;
    setIsParsing(true);
    setParseResult(null);
    setProcessResult(null);
    try {
      const res = await fetch("/api/edi/parse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rawPayload: ediInput }),
      });
      const data = await res.json();
      if (data.success) {
        setParseResult(data.data ?? data);
      } else {
        notify.error(`Error de parsing: ${data.error}`, "EDI Studio");
      }
    } catch (err: unknown) {
      notify.error(
        `Error de red: ${err instanceof Error ? err.message : String(err)}`,
        "EDI Studio",
      );
    } finally {
      setIsParsing(false);
    }
  };

  const handleProcessInbound = async () => {
    if (!ediInput.trim()) return;
    setIsProcessing(true);
    try {
      const res = await fetch("/api/edi/inbound", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rawPayload: ediInput }),
      });
      const data = await res.json();
      if (data.success) {
        const resultData = data.data ?? data;
        setProcessResult(
          resultData.interchange
            ? resultData
            : {
                ...resultData,
                interchange: {
                  controlNumber: resultData.controlNumber,
                  senderId: resultData.senderId,
                  receiverId: resultData.receiverId,
                  ackStatus: resultData.status,
                },
              },
        );
        await fetchInterchanges();
      } else {
        notify.error(
          `Error de procesamiento inbound: ${data.error}`,
          "EDI Studio",
        );
      }
    } catch (err: unknown) {
      notify.error(
        `Error de red: ${err instanceof Error ? err.message : String(err)}`,
        "EDI Studio",
      );
    } finally {
      setIsProcessing(false);
    }
  };

  const handleGenerateOutbound = async () => {
    setIsGenerating(true);
    setOutboundResult(null);
    try {
      const endpoint = "/api/edi/generate";
      let instructionData: Record<string, unknown> = {};

      if (outboundFormat === "304") {
        instructionData = {
          bookingReference: bookingRef,
          billOfLadingNumber: billOfLading,
          carrierScac: simCarrier,
          vesselName,
          voyageNumber: voyageNum,
          shipper: {
            name: consignorName,
            address: "Muelle Principe Felipe",
            city: "Valencia",
            state: "VC",
            postalCode: "46024",
            countryCode: "ES",
          },
          consignee: {
            name: consigneeName,
            address: "1200 Port Newark Ave",
            city: "Newark",
            state: "NJ",
            postalCode: "07114",
            countryCode: "US",
          },
          portOfLoading: { locode: originLocode, portName: originLocode },
          portOfDischarge: { locode: destLocode, portName: destLocode },
          container: {
            containerNumber: containerNum,
            sealNumber: sealNum,
            equipmentType: "40HC",
            grossWeightKg: vgmWeightKg,
            tareWeightKg: 3820,
            verifiedGrossMassKg: vgmWeightKg,
            vgmVerificationMethod: vgmMethod,
            vgmAuthorizedPerson: vgmPerson,
          },
          cargo: {
            description: cargoDesc,
            packageCount: 24,
            packageType: "PLT",
            grossWeightKg: vgmWeightKg,
            volumeCbm: 32,
          },
        };
      } else if (outboundFormat === "310") {
        instructionData = {
          invoiceNumber,
          invoiceDate: new Date().toISOString().slice(0, 10).replace(/-/g, ""),
          bookingReference: bookingRef,
          billOfLadingNumber: billOfLading,
          carrierScac: simCarrier,
          currency,
          shipper: { name: consignorName, city: "Valencia", countryCode: "ES" },
          consignee: {
            name: consigneeName,
            city: "New York",
            countryCode: "US",
          },
          portOfLoading: originLocode,
          portOfDischarge: destLocode,
          lineItems: [
            {
              chargeCode: "BAS",
              chargeDescription: "Ocean Freight 40HC",
              rate: baseFreightRate,
              basis: "LUMP_SUM",
              amount: baseFreightRate,
            },
            {
              chargeCode: "BAF",
              chargeDescription: "Bunker Adjustment Factor",
              rate: bafAmount,
              basis: "SURCHARGE",
              amount: bafAmount,
            },
            {
              chargeCode: "THC",
              chargeDescription: "Terminal Handling Charges POL",
              rate: thcAmount,
              basis: "SURCHARGE",
              amount: thcAmount,
            },
          ],
          totalAmount: baseFreightRate + bafAmount + thcAmount,
          totalWeightKg: vgmWeightKg,
          totalVolumeCbm: 32,
        };
      } else if (outboundFormat === "IFTMIN") {
        instructionData = {
          bookingReference: bookingRef,
          consignor: { name: consignorName, city: "Valencia", country: "ES" },
          consignee: { name: consigneeName, city: "New York", country: "US" },
          portOfLoading: { code: originLocode, name: originLocode },
          portOfDischarge: { code: destLocode, name: destLocode },
          cargoDescription: cargoDesc,
          grossWeightKg: vgmWeightKg,
          totalVolumeCbm: 32,
          containerNumber: containerNum,
          containerType: "45G1",
        };
      } else {
        const today = new Date();
        const delivery = new Date(today.getTime() + 3 * 86_400_000);
        instructionData = {
          bookingReference: bookingRef,
          carrierScac: "KNIG",
          shipper: {
            name: consignorName,
            address: "Zona Franca 12",
            city: "Valencia",
            state: "VC",
            postalCode: "46024",
          },
          consignee: {
            name: consigneeName,
            address: "1200 Port Newark Ave",
            city: "Newark",
            state: "NJ",
            postalCode: "07114",
          },
          pickupDate: today.toISOString().slice(0, 10).replace(/-/g, ""),
          deliveryDate: delivery.toISOString().slice(0, 10).replace(/-/g, ""),
          cargoDescription: cargoDesc,
          totalWeightLbs: Math.round(vgmWeightKg * 2.20462),
          totalQuantity: 24,
        };
      }

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          format: outboundFormat,
          bookingReference: bookingRef,
          instructionData,
        }),
      });

      const data = await res.json();
      if (data.success) {
        setOutboundResult(data.data);
        await fetchInterchanges();
      } else {
        notify.error(
          `Error al generar mensaje EDI outbound: ${data.error}`,
          "EDI Outbound",
        );
      }
    } catch (err: unknown) {
      notify.error(
        `Error de red: ${err instanceof Error ? err.message : String(err)}`,
        "EDI Outbound",
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    notify.success("Copiado al portapapeles");
  };

  const downloadEdiFile = (content: string, filename: string) => {
    const blob = new Blob([content], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return {
    dcsaEvents,
    dcsaSubscriptions,
    selectedDcsaEvent,
    setSelectedDcsaEvent,
    dcsaFilterType,
    setDcsaFilterType,
    isSimulating,
    simulationResult,
    simCarrier,
    setSimCarrier,
    simEventType,
    setSimEventType,
    simEventTypeCode,
    setSimEventTypeCode,
    simBookingRef,
    setSimBookingRef,
    simContainerNum,
    setSimContainerNum,
    simLocode,
    setSimLocode,
    simIsDisruption,
    setSimIsDisruption,
    simDisruptionReason,
    setSimDisruptionReason,
    handleSimulateCarrierEvent,
    fetchDcsaEvents,
    subCarrier,
    setSubCarrier,
    subUrl,
    setSubUrl,
    subSecret,
    setSubSecret,
    isSubmittingSub,
    handleCreateSubscription,
    ediInput,
    setEdiInput,
    isParsing,
    isProcessing,
    parseResult,
    processResult,
    selectedSegment,
    setSelectedSegment,
    handleParse,
    handleProcessInbound,
    outboundFormat,
    setOutboundFormat,
    bookingRef,
    setBookingRef,
    consignorName,
    setConsignorName,
    consigneeName,
    setConsigneeName,
    originLocode,
    setOriginLocode,
    destLocode,
    setDestLocode,
    cargoDesc,
    setCargoDesc,
    containerNum,
    setContainerNum,
    sealNum,
    setSealNum,
    vesselName,
    setVesselName,
    voyageNum,
    setVoyageNum,
    vgmWeightKg,
    setVgmWeightKg,
    vgmMethod,
    setVgmMethod,
    vgmPerson,
    setVgmPerson,
    invoiceNumber,
    setInvoiceNumber,
    billOfLading,
    setBillOfLading,
    currency,
    setCurrency,
    baseFreightRate,
    setBaseFreightRate,
    bafAmount,
    setBafAmount,
    thcAmount,
    setThcAmount,
    isGenerating,
    outboundResult,
    handleGenerateOutbound,
    interchanges,
    filterQuery,
    setFilterQuery,
    selectedInterchange,
    setSelectedInterchange,
    fetchInterchanges,
    partners,
    scmShipments,
    handleScmPreFill,
    copyToClipboard,
    downloadEdiFile,
  };
}
