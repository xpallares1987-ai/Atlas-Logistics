/**
 * @file EblTitleTransfer.tsx
 * @description Cockpit tab for DCSA eBL v3.0 Title Transfer, UNCITRAL MLETR legal custody, cryptographic endorsement ledger and cargo release.
 * @module @atlas/frontend/components/SmartContracts/Tab
 * @see {@link docs/adr/0047-dcsa-ebl-title-transfer-and-decentralized-trust-engine.md}
 */

import React, { useState, useEffect } from "react";
import {
  FileSignature,
  ShieldCheck,
  ShieldAlert,
  ArrowRight,
  Building2,
  CheckCircle2,
  Lock,
  AlertCircle,
  Copy,
  Check,
  RefreshCw,
} from "lucide-react";
import { authFetch } from "../../../lib/api";

interface EblRecord {
  id: string;
  documentReference: string;
  shipmentId: string;
  status:
    | "ISSUED"
    | "PLEDGED"
    | "ENDORSED"
    | "SURRENDERED"
    | "ACCOMPLISHED"
    | "VOIDED";
  currentHolder: string;
  currentHolderRole: "SHIPPER" | "BANK" | "CONSIGNEE" | "CARRIER";
  issuerName: string;
  consigneeName: string;
  genesisHash: string;
  latestTxHash: string;
  totalEndorsements: number;
  isSurrendered: boolean;
  createdAt: string;
  dcsa?: {
    standard?: string;
    vesselName?: string;
    voyageNumber?: string;
    portOfLoading?: string;
    portOfDischarge?: string;
    carrierCode?: string;
    carrierName?: string;
    numberOfPackages?: number;
    freightPaymentTerms?: string;
  };
}

interface LedgerBlock {
  id: string;
  blockNumber: number;
  previousHash: string;
  txHash: string;
  transferType: string;
  fromParty: string;
  toParty: string;
  signerName: string;
  signerTitle?: string;
  details: string;
  timestamp: string;
}

export function EblTitleTransfer() {
  const [eblList, setEblList] = useState<EblRecord[]>([]);
  const [selectedEblId, setSelectedEblId] = useState<string | null>(null);
  const [selectedEblDetail, setSelectedEblDetail] = useState<{
    record: EblRecord;
    blocks: LedgerBlock[];
    verification: { isValid: boolean; reason?: string };
  } | null>(null);

  const [loading, setLoading] = useState<boolean>(true);
  const [detailLoading, setDetailLoading] = useState<boolean>(false);
  const [copiedHash, setCopiedHash] = useState<string | null>(null);

  // Transfer / Endorsement Modal state
  const [showEndorseModal, setShowEndorseModal] = useState<boolean>(false);
  const [showSurrenderModal, setShowSurrenderModal] = useState<boolean>(false);
  const [endorseTargetParty, setEndorseTargetParty] = useState<string>("");
  const [endorseTargetRole, setEndorseTargetRole] = useState<
    "BANK" | "CONSIGNEE"
  >("BANK");
  const [endorseTransferType, setEndorseTransferType] = useState<
    "PLEDGE_TO_BANK" | "SPECIAL_ENDORSEMENT"
  >("PLEDGE_TO_BANK");
  const [endorseSignerName, setEndorseSignerName] = useState<string>("");
  const [endorseDetails, setEndorseDetails] = useState<string>("");
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);

  const fetchEbls = async () => {
    try {
      setLoading(true);
      const res = await authFetch("/api/dcsa/ebl");
      const json = await res.json();
      if (json.data && json.data.length > 0) {
        setEblList(json.data);
        if (!selectedEblId) {
          setSelectedEblId(json.data[0].id);
        }
      }
    } catch (err: unknown) {
      console.error("Failed to load DCSA eBL list", err);
    } finally {
      setLoading(false);
    }
  };

  const fetchEblDetail = async (id: string) => {
    try {
      setDetailLoading(true);
      setActionError(null);
      const res = await authFetch(`/api/dcsa/ebl/${id}`);
      const json = await res.json();
      if (json.data) {
        setSelectedEblDetail(json.data);
      }
    } catch (err: unknown) {
      console.error("Failed to load eBL detail", err);
    } finally {
      setDetailLoading(false);
    }
  };

  useEffect(() => {
    fetchEbls();
  }, []);

  useEffect(() => {
    if (selectedEblId) {
      fetchEblDetail(selectedEblId);
    }
  }, [selectedEblId]);

  const copyHash = (hash: string, id: string) => {
    navigator.clipboard.writeText(hash);
    setCopiedHash(id);
    setTimeout(() => setCopiedHash(null), 2000);
  };

  const handleEndorseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEblId) return;

    try {
      setSubmitting(true);
      setActionError(null);
      const res = await authFetch(`/api/dcsa/ebl/${selectedEblId}/endorse`, {
        method: "POST",
        body: JSON.stringify({
          toParty: endorseTargetParty,
          toRole: endorseTargetRole,
          transferType: endorseTransferType,
          signerName: endorseSignerName || "Authorized Title Signer",
          details:
            endorseDetails ||
            `Title endorsement to ${endorseTargetParty} under UNCITRAL MLETR.`,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "Endorsement failed");
      }

      setActionSuccess(`eBL endorsed successfully to ${endorseTargetParty}.`);
      setShowEndorseModal(false);
      setEndorseTargetParty("");
      setEndorseSignerName("");
      setEndorseDetails("");
      await fetchEbls();
      await fetchEblDetail(selectedEblId);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Endorsement failed";
      setActionError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSurrenderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEblId) return;

    try {
      setSubmitting(true);
      setActionError(null);
      const res = await authFetch(`/api/dcsa/ebl/${selectedEblId}/surrender`, {
        method: "POST",
        body: JSON.stringify({
          carrierName:
            selectedEblDetail?.record.issuerName ||
            "Carrier Destination Terminal",
          signerName: endorseSignerName || "Import Consignee Representative",
          notes:
            "Surrendered at destination container terminal for cargo release.",
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "Surrender failed");
      }

      const releaseCode =
        json.data?.releaseAuthorizationCode || "REL-AUTHORIZED";
      setActionSuccess(`eBL Surrendered. Cargo Release Code: ${releaseCode}`);
      setShowSurrenderModal(false);
      await fetchEbls();
      await fetchEblDetail(selectedEblId);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Surrender failed";
      setActionError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const activeRecord = selectedEblDetail?.record;
  const blocks = selectedEblDetail?.blocks || [];
  const verification = selectedEblDetail?.verification;

  return (
    <div className="space-y-6">
      {/* Top Banner & KPI Strip */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-lg">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                DCSA eBL v3.0 & UNCITRAL MLETR
              </span>
              <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-blue-500/10 text-blue-400 border border-blue-500/20">
                Zero Gas Fees • SHA-256 DLT
              </span>
            </div>
            <h2 className="text-xl font-bold text-white mt-1">
              Electronic Bill of Lading (eBL) Title Registry & Decentralized
              Custody
            </h2>
            <p className="text-sm text-slate-400 mt-0.5">
              Cryptographic chain of endorsements, digital possession rights,
              bank pledge collateral, and cargo delivery release.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={() => {
                fetchEbls();
                if (selectedEblId) fetchEblDetail(selectedEblId);
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium rounded-lg border border-slate-700 transition"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
              />
              Refresh Registry
            </button>
          </div>
        </div>
      </div>

      {actionSuccess && (
        <div className="p-4 bg-emerald-950/40 border border-emerald-500/40 rounded-xl flex items-center justify-between text-emerald-200 text-sm">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
            <span>{actionSuccess}</span>
          </div>
          <button
            onClick={() => setActionSuccess(null)}
            className="text-xs text-emerald-400 hover:text-white"
          >
            Dismiss
          </button>
        </div>
      )}

      {actionError && (
        <div className="p-4 bg-rose-950/40 border border-rose-500/40 rounded-xl flex items-center justify-between text-rose-200 text-sm">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-5 h-5 text-rose-400 shrink-0" />
            <span>{actionError}</span>
          </div>
          <button
            onClick={() => setActionError(null)}
            className="text-xs text-rose-400 hover:text-white"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main Grid: Selector & Custody Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: eBL Catalog (4 cols) */}
        <div className="lg:col-span-4 space-y-4">
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 shadow-sm">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold text-slate-200 uppercase tracking-wider">
                Transferable Records ({eblList.length})
              </h3>
            </div>

            {loading ? (
              <div className="py-8 text-center text-slate-500 text-sm">
                Loading eBL records...
              </div>
            ) : eblList.length === 0 ? (
              <div className="py-8 text-center text-slate-500 text-sm">
                No eBL records found in database.
              </div>
            ) : (
              <div className="space-y-2 max-h-[600px] overflow-y-auto pr-1">
                {eblList.map((item) => {
                  const isSelected = item.id === selectedEblId;
                  return (
                    <div
                      key={item.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => setSelectedEblId(item.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setSelectedEblId(item.id);
                        }
                      }}
                      className={`p-3 rounded-lg border cursor-pointer transition ${
                        isSelected
                          ? "bg-slate-800/90 border-blue-500 shadow-md shadow-blue-500/10"
                          : "bg-slate-900/50 border-slate-800 hover:border-slate-700 hover:bg-slate-800/40"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-bold text-white font-mono">
                          {item.documentReference}
                        </span>
                        <span
                          className={`text-[11px] px-2 py-0.5 rounded-full font-bold uppercase ${
                            item.status === "ACCOMPLISHED"
                              ? "bg-purple-500/20 text-purple-300 border border-purple-500/30"
                              : item.status === "SURRENDERED"
                                ? "bg-slate-700 text-slate-300"
                                : item.status === "PLEDGED"
                                  ? "bg-amber-500/20 text-amber-300 border border-amber-500/30"
                                  : item.status === "ENDORSED"
                                    ? "bg-blue-500/20 text-blue-300 border border-blue-500/30"
                                    : "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                          }`}
                        >
                          {item.status}
                        </span>
                      </div>

                      <div className="mt-2 text-xs text-slate-400 space-y-0.5">
                        <div className="flex items-center justify-between">
                          <span>Holder:</span>
                          <span className="text-slate-200 font-medium truncate max-w-[170px]">
                            {item.currentHolder}
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span>Role:</span>
                          <span className="text-blue-400 font-semibold">
                            {item.currentHolderRole}
                          </span>
                        </div>
                        <div className="flex items-center justify-between pt-1 text-[11px] text-slate-500">
                          <span>Shipment: {item.shipmentId}</span>
                          <span>{item.totalEndorsements} endorsements</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Title Inspection & Block Ledger (8 cols) */}
        <div className="lg:col-span-8 space-y-5">
          {detailLoading || !activeRecord ? (
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-12 text-center text-slate-500">
              <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-slate-400" />
              Loading eBL title and ledger verification...
            </div>
          ) : (
            <>
              {/* Custody Overview Card */}
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-sm space-y-4">
                <div className="flex flex-col md:flex-row md:items-center justify-between pb-3 border-b border-slate-800 gap-3">
                  <div>
                    <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                      Current Legal Custody & Exclusive Control (MLETR Art. 10)
                    </span>
                    <h3 className="text-xl font-extrabold text-white mt-0.5 font-mono">
                      {activeRecord.documentReference}
                    </h3>
                  </div>

                  <div className="flex items-center gap-2">
                    {verification?.isValid ? (
                      <span className="flex items-center gap-1.5 px-3 py-1 bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 rounded-lg text-xs font-semibold">
                        <ShieldCheck className="w-4 h-4" />
                        Merkle Chain Verified
                      </span>
                    ) : (
                      <span className="flex items-center gap-1.5 px-3 py-1 bg-rose-500/10 text-rose-400 border border-rose-500/30 rounded-lg text-xs font-semibold">
                        <ShieldAlert className="w-4 h-4" />
                        Hash Disconnect
                      </span>
                    )}

                    {!activeRecord.isSurrendered &&
                      activeRecord.status !== "ACCOMPLISHED" && (
                        <>
                          <button
                            onClick={() => {
                              setEndorseTargetRole("BANK");
                              setEndorseTransferType("PLEDGE_TO_BANK");
                              setShowEndorseModal(true);
                            }}
                            className="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-xs font-bold transition flex items-center gap-1"
                          >
                            <FileSignature className="w-3.5 h-3.5" />
                            Endorse Title
                          </button>
                          <button
                            onClick={() => setShowSurrenderModal(true)}
                            className="px-3 py-1.5 bg-purple-600 hover:bg-purple-500 text-white rounded-lg text-xs font-bold transition flex items-center gap-1"
                          >
                            <Lock className="w-3.5 h-3.5" />
                            Surrender for Release
                          </button>
                        </>
                      )}
                  </div>
                </div>

                {/* Custody Hero Strip */}
                <div className="p-4 rounded-xl bg-gradient-to-r from-blue-950/40 via-slate-900 to-indigo-950/40 border border-blue-500/30">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div>
                      <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block">
                        Legitimate Title Holder
                      </span>
                      <span className="text-base font-bold text-white mt-0.5 block truncate">
                        {activeRecord.currentHolder}
                      </span>
                      <span className="text-xs font-semibold text-blue-400">
                        Role: {activeRecord.currentHolderRole}
                      </span>
                    </div>

                    <div>
                      <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block">
                        Carrier & Voyage
                      </span>
                      <span className="text-sm font-medium text-slate-200 mt-0.5 block">
                        {activeRecord.dcsa?.carrierName ||
                          activeRecord.issuerName}
                      </span>
                      <span className="text-xs text-slate-400">
                        {activeRecord.dcsa?.vesselName || "Ocean Vessel"} (
                        {activeRecord.dcsa?.voyageNumber || "Voyage"})
                      </span>
                    </div>

                    <div>
                      <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block">
                        Routing (POL → POD)
                      </span>
                      <span className="text-sm font-semibold text-slate-200 mt-0.5 block">
                        {activeRecord.dcsa?.portOfLoading || "Origin Port"} →{" "}
                        {activeRecord.dcsa?.portOfDischarge ||
                          "Destination Port"}
                      </span>
                      <span className="text-xs text-slate-400">
                        Payment:{" "}
                        {activeRecord.dcsa?.freightPaymentTerms || "PREPAID"}
                      </span>
                    </div>
                  </div>

                  {/* Hash Indicators */}
                  <div className="mt-3 pt-3 border-t border-slate-800/80 flex flex-col md:flex-row md:items-center justify-between text-xs font-mono text-slate-400 gap-2">
                    <div className="flex items-center gap-1.5 truncate">
                      <span className="text-slate-500">Genesis:</span>
                      <span className="text-slate-300 truncate max-w-[200px]">
                        {activeRecord.genesisHash}
                      </span>
                      <button
                        onClick={() =>
                          copyHash(activeRecord.genesisHash, "gen")
                        }
                        className="text-slate-400 hover:text-white"
                      >
                        {copiedHash === "gen" ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5 truncate">
                      <span className="text-slate-500">Latest Tx:</span>
                      <span className="text-blue-400 truncate max-w-[200px]">
                        {activeRecord.latestTxHash}
                      </span>
                      <button
                        onClick={() =>
                          copyHash(activeRecord.latestTxHash, "tx")
                        }
                        className="text-slate-400 hover:text-white"
                      >
                        {copiedHash === "tx" ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Endorsements Ledger Timeline */}
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-sm space-y-4">
                <div className="flex items-center justify-between pb-3 border-b border-slate-800">
                  <h4 className="text-sm font-semibold text-white uppercase tracking-wider flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-blue-400" />
                    Cryptographic Endorsements Ledger ({blocks.length} Blocks)
                  </h4>
                  <span className="text-xs text-slate-400">
                    SHA-256 Hash Linked
                  </span>
                </div>

                <div className="relative border-l-2 border-slate-800 ml-4 space-y-6 py-2">
                  {blocks.map((block) => {
                    return (
                      <div key={block.id} className="relative pl-6">
                        {/* Dot */}
                        <div
                          className={`absolute -left-[9px] top-1.5 w-4 h-4 rounded-full border-2 ${
                            block.transferType === "SURRENDER_FOR_RELEASE"
                              ? "bg-purple-600 border-purple-400"
                              : block.transferType === "PLEDGE_TO_BANK"
                                ? "bg-amber-600 border-amber-400"
                                : block.transferType === "SPECIAL_ENDORSEMENT"
                                  ? "bg-blue-600 border-blue-400"
                                  : "bg-emerald-600 border-emerald-400"
                          }`}
                        />

                        <div className="bg-slate-950/70 border border-slate-800/80 rounded-lg p-3.5 space-y-2">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-bold text-white font-mono">
                              Block #{block.blockNumber} • {block.transferType}
                            </span>
                            <span className="text-slate-500 font-mono">
                              {new Date(block.timestamp).toLocaleString()}
                            </span>
                          </div>

                          <div className="flex flex-col sm:flex-row sm:items-center justify-between text-xs gap-1">
                            <div className="flex items-center gap-1.5 text-slate-300">
                              <span className="text-slate-400 font-medium">
                                From:
                              </span>
                              <span className="font-semibold text-slate-200">
                                {block.fromParty}
                              </span>
                            </div>
                            <ArrowRight className="w-3.5 h-3.5 text-slate-500 hidden sm:block" />
                            <div className="flex items-center gap-1.5 text-slate-300">
                              <span className="text-slate-400 font-medium">
                                To:
                              </span>
                              <span className="font-semibold text-blue-300">
                                {block.toParty}
                              </span>
                            </div>
                          </div>

                          <p className="text-xs text-slate-400 italic">
                            "{block.details}"
                          </p>

                          <div className="pt-2 border-t border-slate-800/60 flex items-center justify-between text-[11px] font-mono text-slate-500">
                            <span className="truncate max-w-[280px]">
                              Tx: {block.txHash}
                            </span>
                            <span>Signer: {block.signerName}</span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Endorse Modal */}
      {showEndorseModal && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-xl max-w-lg w-full p-6 space-y-4 shadow-2xl">
            <h3 className="text-lg font-bold text-white flex items-center gap-2">
              <FileSignature className="w-5 h-5 text-blue-400" />
              Endorse eBL Title (UNCITRAL MLETR)
            </h3>
            <p className="text-xs text-slate-400">
              Transfer exclusive digital possession rights to a Trade Finance
              Bank (Pledge) or ultimate Consignee (Special Endorsement).
            </p>

            <form onSubmit={handleEndorseSubmit} className="space-y-4 text-xs">
              <div>
                <label className="block text-slate-300 font-medium mb-1">
                  Transfer Action
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEndorseTransferType("PLEDGE_TO_BANK");
                      setEndorseTargetRole("BANK");
                    }}
                    className={`p-2 rounded-lg border text-center font-semibold transition ${
                      endorseTransferType === "PLEDGE_TO_BANK"
                        ? "bg-amber-500/20 text-amber-300 border-amber-500"
                        : "bg-slate-800 text-slate-400 border-slate-700"
                    }`}
                  >
                    Pledge to Bank (L/C)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEndorseTransferType("SPECIAL_ENDORSEMENT");
                      setEndorseTargetRole("CONSIGNEE");
                    }}
                    className={`p-2 rounded-lg border text-center font-semibold transition ${
                      endorseTransferType === "SPECIAL_ENDORSEMENT"
                        ? "bg-blue-500/20 text-blue-300 border-blue-500"
                        : "bg-slate-800 text-slate-400 border-slate-700"
                    }`}
                  >
                    Special Endorsement
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-slate-300 font-medium mb-1">
                  Recipient Legal Entity (To Party)
                </label>
                <input
                  type="text"
                  required
                  placeholder={
                    endorseTransferType === "PLEDGE_TO_BANK"
                      ? "e.g. Banco Santander S.A. - Trade Finance Ops"
                      : "e.g. NorthEast Health Distribution LLC"
                  }
                  value={endorseTargetParty}
                  onChange={(e) => setEndorseTargetParty(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-200"
                />
              </div>

              <div>
                <label className="block text-slate-300 font-medium mb-1">
                  Authorized Signatory Name & Title
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Carlos Delgado (Export Operations Director)"
                  value={endorseSignerName}
                  onChange={(e) => setEndorseSignerName(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-200"
                />
              </div>

              <div>
                <label className="block text-slate-300 font-medium mb-1">
                  Endorsement Note / Details
                </label>
                <textarea
                  rows={2}
                  placeholder="e.g. Pledged as collateral under Letter of Credit LC-2026-BCN9921."
                  value={endorseDetails}
                  onChange={(e) => setEndorseDetails(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-200"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowEndorseModal(false)}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg font-semibold transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-lg font-bold transition disabled:opacity-50"
                >
                  {submitting
                    ? "Signing Block..."
                    : "Sign & Transmit Endorsement"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Surrender Modal */}
      {showSurrenderModal && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-xl max-w-lg w-full p-6 space-y-4 shadow-2xl">
            <h3 className="text-lg font-bold text-white flex items-center gap-2">
              <Lock className="w-5 h-5 text-purple-400" />
              Surrender eBL to Carrier for Cargo Release
            </h3>
            <p className="text-xs text-slate-400">
              Formally extinguishes negotiable title rights and notifies ocean
              carrier to authorize physical container release at destination
              terminal.
            </p>

            <form
              onSubmit={handleSurrenderSubmit}
              className="space-y-4 text-xs"
            >
              <div>
                <label className="block text-slate-300 font-medium mb-1">
                  Authorized Customs Broker / Consignee Signer
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. James Wilson (Import Customs Agent)"
                  value={endorseSignerName}
                  onChange={(e) => setEndorseSignerName(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-200"
                />
              </div>

              <div className="p-3 bg-purple-950/30 border border-purple-500/30 rounded-lg text-purple-200 text-xs">
                ⚠️ Surrendering this document cannot be undone. An irrevocable
                CARGO_RELEASE_AUTHORIZED outbox domain event will be dispatched.
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowSurrenderModal(false)}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg font-semibold transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 bg-purple-600 hover:bg-purple-500 text-white rounded-lg font-bold transition disabled:opacity-50"
                >
                  {submitting
                    ? "Surrendering..."
                    : "Confirm Surrender & Release Cargo"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
