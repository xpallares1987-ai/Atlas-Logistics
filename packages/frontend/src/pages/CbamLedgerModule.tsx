/**
 * @file CbamLedgerModule.tsx
 * @description Orchestrator for the Unified Maritime Decarbonization & CBAM Financial Ledger (ADR 0042).
 * @module @atlas/frontend/pages/CbamLedgerModule
 * @see {@link docs/adr/0042-maritime-decarbonization-and-cbam-financial-ledger.md}
 */

import { useEffect, useState, useMemo } from "react";
import { AlertTriangle } from "lucide-react";
import { resolveApiUrl } from "../hooks/useApiQuery";
import {
  Header,
  Declarations,
  Pooling,
  BookAndClaim,
  CbamLedgerTabId,
  CbamDeclarationRecord,
  PooledVessel,
  InsettingToken,
  InsettingAllocationBlock,
} from "../components/CbamLedger";

interface ApiInsettingTokenRow {
  id: string;
  tokenReference?: string;
  tokenCode?: string;
  fuelType?: string;
  sustainabilityRegistry?: string;
  certificationStandard?: string;
  isccCertificateNumber?: string;
  certificateNumber?: string;
  totalVolumeMetricTonnes?: number;
  bunkeredVolumeMt?: number;
  totalEnergyMj?: number;
  energyContentMj?: number;
  certifiedGhgIntensityGco2eqPerMj?: number;
  wtwCarbonIntensity?: number;
  ghgAbatementTco2eqPerTonne?: number;
  avoidedCo2eMt?: number;
  digitalSealHash?: string;
  genesisBlockHash?: string;
  status?: string;
}

interface ApiAllocationRow {
  blockHeight?: number;
  allocationReference?: string;
  allocationRef?: string;
  tokenReference?: string;
  tokenCode?: string;
  shipmentId?: string | null;
  beneficiaryName?: string;
  customerName?: string;
  abatedGhgTco2eq?: number;
  avoidedTco2e?: number;
  allocatedEnergyMj?: number;
  previousBlockHash?: string;
  currentBlockHash?: string;
  allocatedAt?: string;
  createdAt?: string;
  timestamp?: string;
  isVerified?: boolean;
}

export default function CbamLedgerModule() {
  const [activeTab, setActiveTab] =
    useState<CbamLedgerTabId>("CBAM_DECLARATIONS");
  const [declarations, setDeclarations] = useState<CbamDeclarationRecord[]>([]);
  const [vessels, setVessels] = useState<PooledVessel[]>([]);
  const [tokens, setTokens] = useState<InsettingToken[]>([]);
  const [blocks, setBlocks] = useState<InsettingAllocationBlock[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [selectedPeriod, setSelectedPeriod] = useState("ALL");
  const [selectedDeclarationId, setSelectedDeclarationId] = useState<
    string | null
  >(null);

  const [isExecutingPool, setIsExecutingPool] = useState(false);
  const [isVerifyingChain, setIsVerifyingChain] = useState(false);
  const [chainValid, setChainValid] = useState<boolean | null>(null);

  useEffect(() => {
    let active = true;
    const loadComplianceData = async () => {
      setLoadError(null);
      try {
        const [decRes, poolsRes, vesselsRes, tokensRes, allocRes] =
          await Promise.all([
            fetch(resolveApiUrl("/api/cbam/declarations"), {
              credentials: "include",
            }),
            fetch(resolveApiUrl("/api/fueleu/pools"), {
              credentials: "include",
            }),
            fetch(resolveApiUrl("/api/carbon-insetting/fueleu/vessels"), {
              credentials: "include",
            }),
            fetch(resolveApiUrl("/api/carbon-insetting/tokens"), {
              credentials: "include",
            }),
            fetch(resolveApiUrl("/api/carbon-insetting/allocations"), {
              credentials: "include",
            }),
          ]);

        if (!active) return;

        if (!decRes.ok || !poolsRes.ok) {
          const decErr = await decRes.json().catch(() => ({}));
          const poolErr = await poolsRes.json().catch(() => ({}));
          throw new Error(
            decErr?.error ||
              poolErr?.error ||
              "Failed to load CBAM declarations and FuelEU pools.",
          );
        }

        const decRaw = (await decRes.json().catch(() => [])) as Array<
          Partial<CbamDeclarationRecord> & { id: string }
        >;
        const nextDeclarations: CbamDeclarationRecord[] = Array.isArray(decRaw)
          ? decRaw.map((d) => ({
              id: d.id,
              declarationNumber: d.declarationNumber || d.id,
              reportingPeriod: d.reportingPeriod || "",
              declarantName: d.declarantName || "",
              importerName: d.importerName || "",
              totalNetMassTonnes: Number(d.totalNetMassTonnes ?? 0),
              totalDirectEmissionsTco2e: Number(
                d.totalDirectEmissionsTco2e ?? 0,
              ),
              totalIndirectEmissionsTco2e: Number(
                d.totalIndirectEmissionsTco2e ?? 0,
              ),
              totalEmbeddedEmissionsTco2e: Number(
                d.totalEmbeddedEmissionsTco2e ?? 0,
              ),
              euEtsBenchmarkPriceEur: Number(d.euEtsBenchmarkPriceEur ?? 0),
              grossCarbonLiabilityEur: Number(d.grossCarbonLiabilityEur ?? 0),
              carbonPricePaidForeignEur: Number(
                d.carbonPricePaidForeignEur ?? 0,
              ),
              netCarbonLiabilityEur: Number(d.netCarbonLiabilityEur ?? 0),
              status: (d.status || "DRAFT") as CbamDeclarationRecord["status"],
              linesCount: Number(d.linesCount ?? 0),
            }))
          : [];
        setDeclarations(nextDeclarations);
        setSelectedDeclarationId(
          (prev) => prev || nextDeclarations[0]?.id || null,
        );

        const vesselsJson = vesselsRes.ok
          ? await vesselsRes.json().catch(() => ({}))
          : {};
        if (Array.isArray(vesselsJson?.vessels)) {
          setVessels(vesselsJson.vessels as PooledVessel[]);
        } else {
          const poolsJson = await poolsRes.json().catch(() => []);
          if (Array.isArray(poolsJson) && poolsJson.length > 0) {
            setVessels(
              poolsJson.map((p: Record<string, unknown>) => ({
                imoNumber: String(p.poolCode || p.id || ""),
                vesselName: String(p.poolName || p.poolCode || "Pool"),
                carrier: String(p.managingOperatorName || ""),
                actualGhgIntensity: 0,
                targetGhgIntensity: 89.3368,
                totalEnergyMj: 0,
                complianceBalanceMj: Number(
                  p.consolidatedNetComplianceBalanceGco2eq ?? 0,
                ),
                isSurplus:
                  Number(p.consolidatedNetComplianceBalanceGco2eq ?? 0) >= 0,
                poolSharePercent: 0,
              })),
            );
          }
        }

        if (tokensRes.ok) {
          const tokensJson = await tokensRes.json().catch(() => ({}));
          const rawTokens = Array.isArray(tokensJson?.tokens)
            ? (tokensJson.tokens as ApiInsettingTokenRow[])
            : [];
          setTokens(
            rawTokens.map((t) => {
              const vol = Number(
                t.totalVolumeMetricTonnes ?? t.bunkeredVolumeMt ?? 0,
              );
              const abatedPerT = Number(t.ghgAbatementTco2eqPerTonne ?? 0);
              return {
                id: t.id,
                tokenCode: t.tokenReference || t.tokenCode || t.id,
                fuelType: (t.fuelType?.includes("METHANOL")
                  ? "E_METHANOL"
                  : t.fuelType === "HVO100"
                    ? "HVO100"
                    : t.fuelType === "BIO_LNG"
                      ? "BIO_LNG"
                      : "B100_BIODIESEL") as InsettingToken["fuelType"],
                certificationStandard: (t.certificationStandard ||
                  t.sustainabilityRegistry ||
                  "ISCC_EU") as InsettingToken["certificationStandard"],
                certificateNumber:
                  t.certificateNumber || t.isccCertificateNumber || "",
                bunkeredVolumeMt: vol,
                energyContentMj: Number(
                  t.totalEnergyMj ?? t.energyContentMj ?? 0,
                ),
                wtwCarbonIntensity: Number(
                  t.certifiedGhgIntensityGco2eqPerMj ??
                    t.wtwCarbonIntensity ??
                    0,
                ),
                avoidedCo2eMt: Number(
                  t.avoidedCo2eMt ?? Math.round(vol * abatedPerT * 100) / 100,
                ),
                genesisBlockHash: t.digitalSealHash || t.genesisBlockHash || "",
                status: (t.status === "AVAILABLE"
                  ? "ACTIVE"
                  : t.status === "PARTIALLY_ALLOCATED"
                    ? "RESERVED"
                    : t.status === "FULLY_RETIRED"
                      ? "RETIRED"
                      : t.status || "ACTIVE") as InsettingToken["status"],
              };
            }),
          );
        }

        if (allocRes.ok) {
          const allocJson = await allocRes.json().catch(() => ({}));
          const rawBlocks = Array.isArray(allocJson?.allocations)
            ? (allocJson.allocations as ApiAllocationRow[])
            : [];
          setBlocks(
            rawBlocks.map((b, idx) => ({
              blockHeight: Number(b.blockHeight ?? idx + 1),
              allocationRef: b.allocationRef || b.allocationReference || "",
              tokenCode: b.tokenCode || b.tokenReference || "",
              shipmentId: b.shipmentId || "—",
              customerName: b.customerName || b.beneficiaryName || "",
              avoidedTco2e: Number(b.avoidedTco2e ?? b.abatedGhgTco2eq ?? 0),
              allocatedEnergyMj: Number(b.allocatedEnergyMj ?? 0),
              previousBlockHash: b.previousBlockHash || "",
              currentBlockHash: b.currentBlockHash || "",
              timestamp: b.timestamp || b.allocatedAt || b.createdAt || "",
              isVerified: b.isVerified ?? true,
            })),
          );
        }
      } catch (err) {
        if (!active) return;
        setLoadError(
          err instanceof Error
            ? err.message
            : "Error loading CBAM and FuelEU records.",
        );
      }
    };

    void loadComplianceData();
    return () => {
      active = false;
    };
  }, []);

  // KPIs
  const kpis = useMemo(() => {
    const totalNetLiabilityEur = declarations.reduce(
      (acc, d) => acc + d.netCarbonLiabilityEur,
      0,
    );
    const totalEmbeddedEmissionsTco2e = declarations.reduce(
      (acc, d) => acc + d.totalEmbeddedEmissionsTco2e,
      0,
    );
    const fuelEuComplianceBalanceMj = vessels.reduce(
      (acc, v) => acc + v.complianceBalanceMj,
      0,
    );
    const retiredInsettingTco2e = blocks.reduce(
      (acc, b) => acc + b.avoidedTco2e,
      0,
    );

    return {
      totalNetLiabilityEur,
      totalEmbeddedEmissionsTco2e,
      fuelEuComplianceBalanceMj,
      retiredInsettingTco2e,
      activeDeclarationsCount: declarations.length,
      pooledVesselsCount: vessels.length,
    };
  }, [declarations, vessels, blocks]);

  const handleExecutePool = async () => {
    setIsExecutingPool(true);
    setLoadError(null);
    try {
      const res = await fetch(
        resolveApiUrl("/api/carbon-insetting/fueleu/pool"),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            vessels,
            reportingYear: new Date().getFullYear(),
          }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          data?.error || data?.message || "Failed to execute FuelEU pool.",
        );
      }
      if (Array.isArray(data?.pool?.vessels)) {
        setVessels(data.pool.vessels as PooledVessel[]);
      }
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : "Error executing FuelEU pool.",
      );
    } finally {
      setIsExecutingPool(false);
    }
  };

  const handleVerifyChain = async () => {
    setIsVerifyingChain(true);
    setLoadError(null);
    try {
      const res = await fetch(
        resolveApiUrl("/api/carbon-insetting/allocations/verify"),
        { credentials: "include" },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          data?.error ||
            data?.message ||
            "Failed to verify insetting ledger chain.",
        );
      }
      setChainValid(Boolean(data?.report?.isValid ?? data?.isValid ?? false));
    } catch (err) {
      setChainValid(false);
      setLoadError(
        err instanceof Error ? err.message : "Error verifying SHA-256 chain.",
      );
    } finally {
      setIsVerifyingChain(false);
    }
  };

  const handleExportXml = (id: string) => {
    const dec = declarations.find((d) => d.id === id);
    if (!dec) return;
    const xmlPayload = `<?xml version="1.0" encoding="UTF-8"?>
<CBAMDeclaration xmlns="urn:eu:cbam:v1" declarationNumber="${dec.declarationNumber}">
  <ReportingPeriod>${dec.reportingPeriod}</ReportingPeriod>
  <Declarant>${dec.declarantName}</Declarant>
  <Importer>${dec.importerName}</Importer>
  <TotalNetMassTonnes>${dec.totalNetMassTonnes}</TotalNetMassTonnes>
  <TotalEmbeddedEmissionsTco2e>${dec.totalEmbeddedEmissionsTco2e}</TotalEmbeddedEmissionsTco2e>
  <NetCarbonLiabilityEur>${dec.netCarbonLiabilityEur}</NetCarbonLiabilityEur>
</CBAMDeclaration>`;

    const blob = new Blob([xmlPayload], { type: "application/xml" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${dec.declarationNumber}.xml`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="h-full flex flex-col bg-slate-950 text-slate-100 overflow-y-auto font-sans">
      {/* Background Gradients */}
      <div className="absolute top-0 right-1/4 w-[600px] h-[300px] bg-emerald-500/10 blur-[130px] rounded-full pointer-events-none" />
      <div className="absolute bottom-10 left-10 w-[500px] h-[300px] bg-cyan-500/10 blur-[140px] rounded-full pointer-events-none" />

      <Header activeTab={activeTab} setActiveTab={setActiveTab} kpis={kpis} />

      <div className="p-4 md:p-8 pt-0 flex-1">
        {loadError && (
          <div className="mb-4 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{loadError}</span>
          </div>
        )}
        {activeTab === "CBAM_DECLARATIONS" && (
          <Declarations
            declarations={declarations}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            selectedPeriod={selectedPeriod}
            onPeriodChange={setSelectedPeriod}
            onSelectDeclaration={(d) => setSelectedDeclarationId(d.id)}
            selectedDeclarationId={selectedDeclarationId}
            onExportXml={handleExportXml}
          />
        )}

        {activeTab === "FUELEU_POOLING" && (
          <Pooling
            vessels={vessels}
            totalPoolBalanceMj={kpis.fuelEuComplianceBalanceMj}
            statutoryPenaltyRateEurPerTon={2400}
            onExecutePool={handleExecutePool}
            isExecuting={isExecutingPool}
          />
        )}

        {activeTab === "BOOK_AND_CLAIM" && (
          <BookAndClaim
            tokens={tokens}
            blocks={blocks}
            onVerifyChain={handleVerifyChain}
            isVerifying={isVerifyingChain}
            chainValid={chainValid}
          />
        )}
      </div>
    </div>
  );
}
