/**
 * @file useTreasurySettlements.ts
 * @description Treasury & Settlements page state: invoice/FX/cash-flow queries against the live Fastify API, approve/dispute mutations, reconciliation simulator and EUR-normalized KPIs.
 * @module @atlas/frontend/components/Treasury/hooks
 * @see {@link docs/adr/0020-frontend-modular-decomposition.md}
 */

import { useState, useEffect } from "react";
import { useApiQuery } from "../../../hooks/useApiQuery";
import type { TreasurySimResult } from "../Modal/Simulator";
import type {
  TreasuryInvoice,
  FxRateRecord,
  FxDataResponse,
  CashFlowResponse,
} from "../types";

export function useTreasurySettlements() {
  const [activeTab, setActiveTab] = useState<
    "3WAY_MATCH" | "FX_TREASURY" | "DISPUTES"
  >("3WAY_MATCH");
  const [activeModeFilter, setActiveModeFilter] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedInvoice, setSelectedInvoice] =
    useState<TreasuryInvoice | null>(null);

  // Reconciliation Simulator Modal
  const [showSimModal, setShowSimModal] = useState(false);
  const [simChargeCode, setSimChargeCode] = useState("DEMURRAGE");
  const [simDescription, setSimDescription] = useState(
    "Demurrage Puerto de Valencia",
  );
  const [simDocNumber, setSimDocNumber] = useState("MSK99482015");
  const [simBilledAmount, setSimBilledAmount] = useState(1250);
  const [simExpectedAmount, setSimExpectedAmount] = useState(750);
  const [simResult, setSimResult] = useState<TreasurySimResult | null>(null);

  // Fetch Invoices
  const {
    data: invoices = [],
    isLoading: loadingInvoices,
    refetch: refetchInvoices,
  } = useApiQuery<TreasuryInvoice[]>(
    ["treasury-invoices", activeModeFilter, searchQuery],
    `/treasury/invoices?mode=${activeModeFilter}&q=${encodeURIComponent(searchQuery)}`,
  );

  // Fetch Detailed Selected Invoice
  const { data: invoiceDetails } = useApiQuery<TreasuryInvoice>(
    ["treasury-invoice-details", selectedInvoice?.id],
    selectedInvoice?.id ? `/treasury/invoices/${selectedInvoice.id}` : "",
  );

  // Fetch FX Exposure & Cash Flow Forecast
  const { data: fxData } = useApiQuery<FxDataResponse>(
    ["treasury-fx-exposure"],
    "/treasury/fx-exposure",
  );

  const { data: cashFlowData } = useApiQuery<CashFlowResponse>(
    ["treasury-cash-flow-forecast"],
    "/treasury/cash-flow-forecast",
  );

  // Auto-select first invoice
  useEffect(() => {
    if (invoices.length > 0 && !selectedInvoice) {
      setSelectedInvoice(invoices[0]);
    }
  }, [invoices, selectedInvoice]);

  const getAuthHeaders = () => {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    return headers;
  };

  const handleApproveInvoice = async (invoiceId: string) => {
    try {
      const res = await fetch(`/api/treasury/invoices/${invoiceId}/approve`, {
        method: "POST",
        headers: getAuthHeaders(),
      });
      if (res.ok) {
        refetchInvoices();
      }
    } catch (err) {
      console.error("Error approving invoice:", err);
    }
  };

  const handleDisputeInvoice = async (invoiceId: string) => {
    try {
      const res = await fetch(`/api/treasury/invoices/${invoiceId}/dispute`, {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify({
          disputeReason: "Reclamación formal por recargos de demora indebidos.",
        }),
      });
      if (res.ok) {
        refetchInvoices();
      }
    } catch (err) {
      console.error("Error disputing invoice:", err);
    }
  };

  const runSimulation = async () => {
    try {
      const res = await fetch("/api/treasury/reconcile", {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify({
          lines: [
            {
              chargeCode: simChargeCode,
              description: simDescription,
              documentNumber: simDocNumber,
              billedQuantity: 1,
              billedRate: Number(simBilledAmount),
              billedAmount: Number(simBilledAmount),
              expectedQuantity: 1,
              expectedRate: Number(simExpectedAmount),
              expectedAmount: Number(simExpectedAmount),
            },
          ],
        }),
      });
      if (res.ok) {
        const data = await res.json();
        setSimResult(data.summary);
      }
    } catch (err) {
      console.error("Simulation error:", err);
    }
  };

  // KPIs
  const totalInvoicesCount = invoices.length;
  const totalBilledEur = invoices.reduce((acc, inv) => {
    const rate =
      fxData?.rates?.find((r: FxRateRecord) => r.toCurrency === inv.currency)
        ?.spotRate || 1.0;
    return (
      acc + (inv.currency === "EUR" ? inv.totalAmount : inv.totalAmount / rate)
    );
  }, 0);

  const totalDisputedEur = invoices.reduce((acc, inv) => {
    const rate =
      fxData?.rates?.find((r: FxRateRecord) => r.toCurrency === inv.currency)
        ?.spotRate || 1.0;
    return (
      acc +
      (inv.currency === "EUR" ? inv.disputedAmount : inv.disputedAmount / rate)
    );
  }, 0);

  const matchedCount = invoices.filter(
    (i) =>
      i.reconciliationStatus === "AUTO_MATCHED" ||
      i.reconciliationStatus === "APPROVED_FOR_PAYMENT",
  ).length;

  const currentInvoice = invoiceDetails || selectedInvoice;

  return {
    activeTab,
    setActiveTab,
    activeModeFilter,
    setActiveModeFilter,
    searchQuery,
    setSearchQuery,
    selectedInvoice,
    setSelectedInvoice,
    showSimModal,
    setShowSimModal,
    simChargeCode,
    setSimChargeCode,
    simDescription,
    setSimDescription,
    simDocNumber,
    setSimDocNumber,
    simBilledAmount,
    setSimBilledAmount,
    simExpectedAmount,
    setSimExpectedAmount,
    simResult,
    setSimResult,
    getAuthHeaders,
    handleApproveInvoice,
    handleDisputeInvoice,
    runSimulation,
    totalInvoicesCount,
    totalBilledEur,
    totalDisputedEur,
    matchedCount,
    currentInvoice,
    invoices,
    loadingInvoices,
    refetchInvoices,
    invoiceDetails,
    fxData,
    cashFlowData,
  };
}

export type TreasurySettlementsState = ReturnType<
  typeof useTreasurySettlements
>;
