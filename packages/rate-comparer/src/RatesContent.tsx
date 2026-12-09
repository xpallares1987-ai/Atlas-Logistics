import { useState, useEffect, Suspense, lazy } from "react";
import { useAppStore } from "./store";
import RateTable, { type RateTableItem } from "./components/RateTable";
import LocationAutocomplete, {
  type Location,
} from "./components/LocationAutocomplete";
import type { DrayageRouteQuote } from "./components/Modal/DrayageRoute";
import { drizzleRateService } from "./services/drizzle-rate.service";
import {
  Search,
  Ship,
  Plane,
  CalendarDays,
  Box,
  ArrowRightLeft,
  MapPin,
  Zap,
  Check,
  SlidersHorizontal,
  FileSpreadsheet,
  Compass,
  Truck,
  Warehouse,
} from "lucide-react";
import { useAuth } from "./components";
import { RateIngestionModal } from "@atlas/ui";

const RouteAnalyticsChart = lazy(
  () => import("./components/RouteAnalyticsChart"),
);
const AdvancedFiltersDrawer = lazy(
  () => import("./components/Drawer/AdvancedFilters"),
);

interface WarehouseOption {
  id: string;
  addressType?: string;
  lat?: number | string | null;
  lon?: number | string | null;
  companyName?: string;
  name?: string;
  city?: string;
  country?: string;
}

interface QuoteRateRow extends RateTableItem {
  carrier: string;
  rate: number;
  transit: number;
  co2Emissions: number;
  isDirect: boolean;
}

export default function RatesContent() {
  const { currency, setCurrency } = useAppStore();
  const { tenantId: _tenantId } = useAuth();

  // Search state
  const [transportMode, setTransportMode] = useState<"FCL" | "LCL" | "AIR">(
    "FCL",
  );
  const [origin, setOrigin] = useState<Location | null>(null);
  const [destination, setDestination] = useState<Location | null>(null);
  const [date, setDate] = useState<string>("");
  const [equipment, setEquipment] = useState<string>("40HC");
  const [ingestionOpen, setIngestionOpen] = useState(false);

  // Port Drayage Integration State
  const [includeDrayage, setIncludeDrayage] = useState<boolean>(false);
  const [warehouses, setWarehouses] = useState<WarehouseOption[]>([]);
  const [selectedWarehouseId, setSelectedWarehouseId] = useState<string>("");
  const [drayageQuote, setDrayageQuote] = useState<DrayageRouteQuote | null>(
    null,
  );
  const [_isDrayageLoading, setIsDrayageLoading] = useState<boolean>(false);
  const [_drayageError, setDrayageError] = useState<string | null>(null);

  // Load destination warehouses from Addresses Hub
  useEffect(() => {
    async function loadWarehouses() {
      try {
        const list = await drizzleRateService.fetchAddresses("OEW,DEW,OWO,DWO");
        if (list && list.length > 0) {
          setWarehouses(list);
          setSelectedWarehouseId(list[0].id);
        } else {
          const all = await drizzleRateService.fetchAddresses();
          const deliveryTypes = new Set([
            "MCC",
            "OEW",
            "DEW",
            "OWO",
            "DWO",
            "PLL",
            "PDL",
          ]);
          const filtered = all.filter(
            (a: WarehouseOption) =>
              a.addressType !== undefined && deliveryTypes.has(a.addressType),
          );
          setWarehouses(filtered.length > 0 ? filtered : all);
          if (filtered.length > 0) setSelectedWarehouseId(filtered[0].id);
        }
      } catch (e) {
        console.error("Error loading warehouses for drayage:", e);
      }
    }
    loadWarehouses();
  }, []);

  // Reactively calculate Drayage Quote via OSRM + GLEC v3.0
  useEffect(() => {
    if (!includeDrayage) {
      setDrayageQuote(null);
      return;
    }

    async function calcDrayage() {
      setIsDrayageLoading(true);
      setDrayageError(null);
      try {
        const destWarehouse = warehouses.find(
          (w) => w.id === selectedWarehouseId,
        );
        const quote = await drizzleRateService.fetchDrayageQuote({
          destinationAddressId: selectedWarehouseId || undefined,
          destinationCoords:
            destWarehouse?.lat && destWarehouse?.lon
              ? {
                  lat: Number(destWarehouse.lat),
                  lon: Number(destWarehouse.lon),
                }
              : undefined,
          containerType: equipment || "40HC",
        });
        setDrayageQuote(quote);
      } catch (err: unknown) {
        setDrayageError(
          (err instanceof Error ? err.message : "") ||
            "No se pudo calcular el drayage portuario",
        );
      } finally {
        setIsDrayageLoading(false);
      }
    }

    calcDrayage();
  }, [includeDrayage, destination, selectedWarehouseId, equipment, warehouses]);

  // Camunda Backend API State
  const [quotes, setQuotes] = useState<QuoteRateRow[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Filter State
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [selectedCarriers, setSelectedCarriers] = useState<string[]>([]);
  const [maxTransitTime, setMaxTransitTime] = useState<number | null>(null);
  const [maxCO2, setMaxCO2] = useState<number | null>(null);
  const [requireDirect, setRequireDirect] = useState<boolean>(false);
  const [maxPrice, setMaxPrice] = useState<number | null>(null);

  // Derived filter logic
  const availableCarriers = Array.from(new Set(quotes.map((q) => q.carrier)));
  const maxAvailableTransit =
    quotes.length > 0 ? Math.max(...quotes.map((q) => q.transit)) : 60;
  const maxAvailableCO2 =
    quotes.length > 0 ? Math.max(...quotes.map((q) => q.co2Emissions)) : 5000;
  const maxAvailablePrice =
    quotes.length > 0 ? Math.max(...quotes.map((q) => q.rate)) : 10000;

  const currentMaxTransit =
    maxTransitTime !== null ? maxTransitTime : maxAvailableTransit;
  const currentMaxCO2 = maxCO2 !== null ? maxCO2 : maxAvailableCO2;
  const currentMaxPrice = maxPrice !== null ? maxPrice : maxAvailablePrice;

  const filteredQuotes = quotes.filter((q) => {
    if (selectedCarriers.length > 0 && !selectedCarriers.includes(q.carrier))
      return false;
    if (q.transit > currentMaxTransit) return false;
    if (q.co2Emissions > currentMaxCO2) return false;
    if (requireDirect && !q.isDirect) return false;
    if (q.rate > currentMaxPrice) return false;
    return true;
  });

  const POPULAR_CORRIDORS: Array<{
    label: string;
    origin: Location;
    destination: Location;
  }> = [
    {
      label: "Barcelona (ESBCN) → Rotterdam (NLRTM)",
      origin: {
        locode: "ESBCN",
        name: "Barcelona (ESBCN), Spain",
        countryCode: "ES",
        countryName: "Spain",
        type: "SEAPORT",
      },
      destination: {
        locode: "NLRTM",
        name: "Rotterdam (NLRTM), Netherlands",
        countryCode: "NL",
        countryName: "Netherlands",
        type: "SEAPORT",
      },
    },
    {
      label: "Shanghai (CNSHA) → Rotterdam (NLRTM)",
      origin: {
        locode: "CNSHA",
        name: "Shanghai (CNSHA), China",
        countryCode: "CN",
        countryName: "China",
        type: "SEAPORT",
      },
      destination: {
        locode: "NLRTM",
        name: "Rotterdam (NLRTM), Netherlands",
        countryCode: "NL",
        countryName: "Netherlands",
        type: "SEAPORT",
      },
    },
    {
      label: "Valencia (ESVLC) → New York (USNYC)",
      origin: {
        locode: "ESVLC",
        name: "Valencia (ESVLC), Spain",
        countryCode: "ES",
        countryName: "Spain",
        type: "SEAPORT",
      },
      destination: {
        locode: "USNYC",
        name: "New York (USNYC), USA",
        countryCode: "US",
        countryName: "USA",
        type: "SEAPORT",
      },
    },
    {
      label: "Ningbo (CNNGB) → Barcelona (ESBCN)",
      origin: {
        locode: "CNNGB",
        name: "Ningbo (CNNGB), China",
        countryCode: "CN",
        countryName: "China",
        type: "SEAPORT",
      },
      destination: {
        locode: "ESBCN",
        name: "Barcelona (ESBCN), Spain",
        countryCode: "ES",
        countryName: "Spain",
        type: "SEAPORT",
      },
    },
  ];

  const loadRates = async (
    targetOrigin = origin,
    targetDestination = destination,
    targetEquipment = equipment,
  ) => {
    setIsLoading(true);
    setError(null);
    setSelectedCarriers([]);
    setMaxTransitTime(null);

    try {
      const origCode = targetOrigin?.locode || targetOrigin?.name || "";
      const destCode =
        targetDestination?.locode || targetDestination?.name || "";
      const rates = await drizzleRateService.fetchRates(
        origCode,
        destCode,
        targetEquipment,
      );

      if (rates && rates.length > 0) {
        const drayageEuro =
          includeDrayage && drayageQuote
            ? Number(
                drayageQuote.totalGrossCost ?? drayageQuote.totalGross ?? 0,
              )
            : 0;
        const drayageUsd = Math.round(drayageEuro / 0.92);
        const drayageCo2 =
          includeDrayage && drayageQuote?.co2WtwKg
            ? Number(drayageQuote.co2WtwKg)
            : 0;

        const mappedQuotes: QuoteRateRow[] = rates.map((r) => {
          const numId = parseInt(r.id?.substring(0, 8) || "0", 16) || 0;
          const oceanBase = r.baseOceanFreight;
          const oceanSurcharges = (r.baf || 0) + (r.pss || 0) + (r.thc || 0);
          const oceanTotal = oceanBase + oceanSurcharges;
          const totalRate = oceanTotal + drayageUsd;

          return {
            id: r.id,
            carrier: r.carrier || "Unknown",
            rate: totalRate,
            transit: r.transitTime,
            currency: "USD",
            origin: r.originLocode || origCode || "Global",
            destination: r.destinationLocode || destCode || "Global",
            containerType: r.containerType,
            baseOceanFreight: oceanBase,
            baseFreightCost: oceanBase,
            oceanTotalCost: oceanTotal,
            totalCost: totalRate,
            isDirect: numId % 3 === 0,
            co2Emissions: 1000 + (numId % 2000) + drayageCo2,
            hasDrayage: includeDrayage && !!drayageQuote,
            drayageQuote: includeDrayage ? drayageQuote : null,
            drayageCostEuro: drayageEuro,
            drayageCostUsd: drayageUsd,
            destinationAddressId: selectedWarehouseId,
          };
        });
        setQuotes(mappedQuotes);
      } else {
        setQuotes([]);
        if (origCode && destCode) {
          setError("No se encontraron tarifas para la ruta seleccionada.");
        }
      }
    } catch (err: unknown) {
      setError(
        (err instanceof Error ? err.message : "") ||
          "Error al conectar con el motor de tarifas",
      );
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadRates();
  }, []);

  useEffect(() => {
    if (origin || destination) {
      loadRates(origin, destination, equipment);
    }
  }, [includeDrayage, drayageQuote]);

  const handleSearch = () => {
    loadRates(origin, destination, equipment);
  };

  const selectCorridor = (c: (typeof POPULAR_CORRIDORS)[0]) => {
    setOrigin(c.origin);
    setDestination(c.destination);
    loadRates(c.origin, c.destination, equipment);
  };

  const swapLocations = () => {
    const temp = origin;
    setOrigin(destination);
    setDestination(temp);
  };

  return (
    <div className="flex flex-col h-full bg-slate-950 text-slate-200 relative overflow-hidden">
      {/* Decorative background gradients (Dark Premium) */}
      <div className="absolute top-0 left-0 w-full h-full overflow-hidden pointer-events-none z-0">
        <div className="absolute top-[-10%] right-[-5%] w-[600px] h-[600px] rounded-full bg-indigo-500/10 blur-[120px]" />
        <div className="absolute bottom-[-10%] left-[10%] w-[800px] h-[800px] rounded-full bg-blue-500/10 blur-[140px]" />
      </div>

      {/* Toolbar */}
      <header className="h-[75px] bg-slate-900/60 backdrop-blur-xl border-b border-slate-800 flex items-center justify-between px-8 shrink-0 z-10 relative">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-indigo-500/20 rounded-xl border border-indigo-500/30">
            <Zap className="w-5 h-5 text-indigo-400" />
          </div>
          <h2 className="text-xl font-black text-white tracking-tight">
            Freight Comparer
          </h2>
        </div>
        <div className="flex items-center gap-2 bg-slate-800/80 p-1.5 rounded-xl border border-slate-700 shadow-xl backdrop-blur-md">
          <button
            onClick={() => setCurrency("USD")}
            className={`px-4 py-1.5 text-xs font-bold uppercase tracking-wider rounded-lg transition-all duration-300 ${currency === "USD" ? "bg-indigo-600 text-white shadow-[0_0_15px_rgba(79,70,229,0.4)]" : "text-slate-400 hover:text-slate-200 hover:bg-slate-700/50"}`}
          >
            USD
          </button>
          <button
            onClick={() => setCurrency("EUR")}
            className={`px-4 py-1.5 text-xs font-bold uppercase tracking-wider rounded-lg transition-all duration-300 ${currency === "EUR" ? "bg-indigo-600 text-white shadow-[0_0_15px_rgba(79,70,229,0.4)]" : "text-slate-400 hover:text-slate-200 hover:bg-slate-700/50"}`}
          >
            EUR
          </button>
        </div>
      </header>

      {/* Skyscanner-like Search Header */}
      <div className="relative z-20 pt-8 pb-6 px-4 md:px-8 flex justify-center">
        <div className="w-full">
          <div className="bg-slate-900/80 backdrop-blur-3xl border border-slate-700/50 rounded-[2rem] p-6 md:p-8 shadow-2xl flex flex-col gap-6">
            {/* Transport Mode Tabs */}
            <div className="flex items-center gap-2 mb-2">
              <button
                onClick={() => setTransportMode("FCL")}
                className={`flex items-center gap-2 px-5 py-2.5 rounded-full text-sm font-bold tracking-wide transition-all ${transportMode === "FCL" ? "bg-indigo-600 text-white" : "bg-slate-800 text-slate-400 hover:bg-slate-700 hover:text-slate-200"}`}
              >
                <Ship className="w-4 h-4" />
                Ocean FCL
              </button>
              <button
                onClick={() => setTransportMode("LCL")}
                className={`flex items-center gap-2 px-5 py-2.5 rounded-full text-sm font-bold tracking-wide transition-all ${transportMode === "LCL" ? "bg-indigo-600 text-white" : "bg-slate-800 text-slate-400 hover:bg-slate-700 hover:text-slate-200"}`}
              >
                <Ship className="w-4 h-4" />
                Ocean LCL
              </button>
              <button
                onClick={() => setTransportMode("AIR")}
                className={`flex items-center gap-2 px-5 py-2.5 rounded-full text-sm font-bold tracking-wide transition-all ${transportMode === "AIR" ? "bg-indigo-600 text-white" : "bg-slate-800 text-slate-400 hover:bg-slate-700 hover:text-slate-200"}`}
              >
                <Plane className="w-4 h-4" />
                Air Freight
              </button>

              <button
                onClick={() => setIngestionOpen(true)}
                className="ml-auto flex items-center gap-2 px-4 py-2 bg-indigo-950/70 hover:bg-indigo-900 text-indigo-300 hover:text-white rounded-full text-xs font-bold border border-indigo-500/30 transition-all shadow-sm"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-indigo-400" />
                Importar Tarifario Excel
              </button>
            </div>

            {/* Main Search Row */}
            <div className="flex flex-col xl:flex-row items-end gap-6">
              {/* Origin and Destination Group */}
              <div className="flex flex-col md:flex-row items-center w-full xl:w-[55%] gap-4 relative z-30 bg-slate-900/60 p-3 rounded-3xl border border-slate-700/50 shadow-[inset_0_2px_20px_rgba(0,0,0,0.5)] backdrop-blur-md transition-all duration-300 hover:border-slate-600/60">
                <div className="flex-1 w-full relative z-40 group">
                  <div className="absolute inset-0 bg-indigo-500/0 group-focus-within:bg-indigo-500/10 rounded-2xl transition-colors duration-300 pointer-events-none" />
                  <LocationAutocomplete
                    label="Origin"
                    placeholder="Where from? (e.g. Shanghai)"
                    value={origin}
                    onChange={setOrigin}
                  />
                </div>

                {/* Swap Button */}
                <button
                  type="button"
                  onClick={swapLocations}
                  aria-label="Swap origin and destination"
                  className="z-40 h-12 w-12 shrink-0 rounded-full bg-slate-800 border border-slate-600 flex items-center justify-center hover:bg-slate-700 hover:scale-110 transition-all duration-300 shadow-xl mx-auto md:absolute md:left-1/2 md:-ml-6 group"
                >
                  <ArrowRightLeft className="w-5 h-5 text-slate-400 group-hover:text-indigo-400 transition-colors" />
                </button>

                <div className="flex-1 w-full relative z-20 group">
                  <div className="absolute inset-0 bg-indigo-500/0 group-focus-within:bg-indigo-500/10 rounded-2xl transition-colors duration-300 pointer-events-none" />
                  <LocationAutocomplete
                    label="Destination"
                    placeholder="Where to? (e.g. Rotterdam)"
                    value={destination}
                    onChange={setDestination}
                    icon={<MapPin className="w-5 h-5" />}
                  />
                </div>
              </div>

              {/* Date & Equipment Group */}
              <div className="flex flex-row items-center w-full xl:w-auto gap-4 relative z-20">
                <div className="flex-1 bg-slate-900/60 p-3 rounded-3xl border border-slate-700/50 shadow-[inset_0_2px_20px_rgba(0,0,0,0.5)] backdrop-blur-md flex items-center h-[76px] transition-all duration-300 hover:border-slate-600/60">
                  <div className="px-4 flex items-center gap-3 w-full border-r border-slate-700/60 group">
                    <CalendarDays className="w-5 h-5 text-slate-400 group-focus-within:text-indigo-400 transition-colors" />
                    <div className="flex flex-col w-full relative">
                      <label
                        htmlFor="rate-departure-date"
                        className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1 cursor-pointer"
                      >
                        Departure
                      </label>
                      <input
                        id="rate-departure-date"
                        name="departureDate"
                        aria-label="Departure Date"
                        type="date"
                        value={date}
                        onChange={(e) => setDate(e.target.value)}
                        className="bg-transparent text-sm text-slate-200 outline-none w-full placeholder-slate-600 font-medium cursor-pointer transition-colors"
                      />
                    </div>
                  </div>

                  <div className="px-4 flex items-center gap-3 w-full group">
                    <Box className="w-5 h-5 text-slate-400 group-focus-within:text-indigo-400 transition-colors" />
                    <div className="flex flex-col w-full">
                      <label
                        htmlFor="rate-equipment-type"
                        className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1 cursor-pointer"
                      >
                        Equipment
                      </label>
                      <select
                        id="rate-equipment-type"
                        name="equipmentType"
                        aria-label="Equipment Type"
                        value={equipment}
                        onChange={(e) => setEquipment(e.target.value)}
                        className="bg-transparent text-sm text-slate-200 outline-none w-full appearance-none cursor-pointer font-medium transition-colors"
                      >
                        {transportMode === "FCL" ? (
                          <>
                            <option value="20GP" className="bg-slate-900">
                              1 x 20' Standard
                            </option>
                            <option value="40GP" className="bg-slate-900">
                              1 x 40' Standard
                            </option>
                            <option value="40HC" className="bg-slate-900">
                              1 x 40' High Cube
                            </option>
                            <option value="45HC" className="bg-slate-900">
                              1 x 45' High Cube
                            </option>
                            <option value="20RF" className="bg-slate-900">
                              1 x 20' Reefer
                            </option>
                            <option value="40RF" className="bg-slate-900">
                              1 x 40' Reefer
                            </option>
                          </>
                        ) : transportMode === "LCL" ? (
                          <option value="CBM" className="bg-slate-900">
                            Volume (CBM)
                          </option>
                        ) : (
                          <option value="KG" className="bg-slate-900">
                            Weight (KG)
                          </option>
                        )}
                      </select>
                    </div>
                  </div>
                </div>

                <button
                  onClick={handleSearch}
                  className="h-[76px] px-10 bg-gradient-to-r from-indigo-500 via-indigo-600 to-blue-600 hover:from-indigo-400 hover:via-indigo-500 hover:to-blue-500 text-white rounded-[1.5rem] font-black uppercase tracking-widest text-lg shadow-[0_0_25px_rgba(79,70,229,0.5)] hover:shadow-[0_0_35px_rgba(79,70,229,0.8)] hover:-translate-y-1 hover:scale-105 active:scale-95 transition-all duration-300 flex items-center justify-center gap-3 shrink-0 ring-1 ring-white/20"
                >
                  <Search className="w-6 h-6 animate-pulse" />
                  Search
                </button>
              </div>
            </div>

            {/* Port Drayage (Port-to-Door / Última Milla) Integration Bar */}
            <div className="bg-slate-950/70 p-4 rounded-2xl border border-slate-700/60 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div
                  className={`p-2.5 rounded-xl border transition-colors ${
                    includeDrayage
                      ? "bg-indigo-500/20 text-indigo-400 border-indigo-500/40"
                      : "bg-slate-800 text-slate-400 border-slate-700"
                  }`}
                >
                  <Truck className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-white">
                      Añadir Drayage Portuario (Port-to-Door / Última Milla)
                    </span>
                    <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                      ISO 14083 / GLEC v3.0
                    </span>
                  </div>
                  <p className="text-xs text-slate-400">
                    Acarreo terrestre desde terminal de descarga al almacén del
                    cliente con OSRM y huella de carbono.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-4 w-full md:w-auto justify-end">
                {includeDrayage && (
                  <div className="flex items-center gap-2 bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-200">
                    <Warehouse className="w-4 h-4 text-indigo-400 shrink-0" />
                    <select
                      value={selectedWarehouseId}
                      onChange={(e) => setSelectedWarehouseId(e.target.value)}
                      className="bg-transparent text-xs text-slate-200 outline-none font-medium cursor-pointer"
                    >
                      {warehouses.map((w) => (
                        <option
                          key={w.id}
                          value={w.id}
                          className="bg-slate-900"
                        >
                          {w.companyName || w.name} ({w.city || w.country})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setIncludeDrayage(!includeDrayage)}
                  className={`px-4 py-2 rounded-xl text-xs font-black uppercase tracking-wider transition-all duration-300 flex items-center gap-2 shrink-0 ${
                    includeDrayage
                      ? "bg-indigo-600 text-white shadow-[0_0_15px_rgba(79,70,229,0.5)]"
                      : "bg-slate-800 text-slate-400 hover:text-white hover:bg-slate-700"
                  }`}
                >
                  {includeDrayage ? (
                    <>
                      <Check className="w-4 h-4 text-white" />
                      Drayage Activo
                    </>
                  ) : (
                    "Activar Drayage"
                  )}
                </button>
              </div>
            </div>

            {/* Drayage Route Calculation Feedback Banner */}
            {includeDrayage && drayageQuote && (
              <div className="bg-indigo-950/40 border border-indigo-500/40 rounded-2xl px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-3">
                  <div className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                  <span className="font-bold text-white">
                    Ruta Terrestre: {destination?.locode || "ESBCN"} ➔{" "}
                    {drayageQuote.destinationName ||
                      drayageQuote.destinationCity ||
                      "Almacén Interior"}
                  </span>
                  <span className="text-slate-400">
                    ({drayageQuote.distanceKm} km · ~
                    {drayageQuote.estimatedTransitMinutes || 48} min)
                  </span>
                </div>
                <div className="flex items-center gap-4">
                  <span className="text-emerald-400 font-mono font-bold">
                    +€{drayageQuote.totalGrossCost || drayageQuote.totalGross}{" "}
                    EUR
                  </span>
                  <span className="text-slate-400 font-mono">
                    {drayageQuote.co2WtwKg ??
                      drayageQuote.conventionalDieselKgCO2e}{" "}
                    kg CO₂e
                  </span>
                </div>
              </div>
            )}

            {/* Quick-Access Popular Corridors */}
            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800">
              <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1.5 mr-1">
                <Compass className="w-3.5 h-3.5 text-indigo-400" /> Corredores
                Frecuentes:
              </span>
              {POPULAR_CORRIDORS.map((c) => (
                <button
                  key={c.label}
                  onClick={() => selectCorridor(c)}
                  className="px-3 py-1 rounded-full text-xs font-semibold bg-slate-800/80 hover:bg-indigo-600/30 text-slate-300 hover:text-indigo-200 border border-slate-700/60 hover:border-indigo-500/50 transition-all flex items-center gap-1.5"
                >
                  {c.label}
                </button>
              ))}
              {(origin || destination) && (
                <button
                  onClick={() => {
                    setOrigin(null);
                    setDestination(null);
                    loadRates(null, null, equipment);
                  }}
                  className="ml-auto text-xs text-indigo-400 hover:text-indigo-300 underline font-semibold"
                >
                  Ver todas las tarifas del mercado
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Content Area */}
      <div className="flex-1 overflow-y-auto px-4 md:px-8 pb-8 relative z-10 space-y-6 w-full">
        {quotes.length > 0 && (
          <Suspense fallback={null}>
            <RouteAnalyticsChart
              origin={origin?.name || origin?.locode || ""}
              destination={destination?.name || destination?.locode || ""}
              currentLowestRate={
                filteredQuotes.length > 0
                  ? Math.min(...filteredQuotes.map((q) => q.rate))
                  : 0
              }
            />
          </Suspense>
        )}

        {/* Filters Bar */}
        {quotes.length > 0 && (
          <div className="bg-slate-900/40 backdrop-blur-md border border-slate-700/50 rounded-2xl p-4 flex flex-col xl:flex-row items-center justify-between gap-6 shadow-lg relative z-20">
            <div className="flex items-center gap-2 text-slate-300 shrink-0">
              <SlidersHorizontal className="w-5 h-5 text-indigo-400" />
              <span className="font-bold tracking-wide">Filters</span>
            </div>

            <div className="flex flex-col md:flex-row items-center gap-6 w-full xl:w-auto flex-1 justify-end">
              <button
                onClick={() => setIsDrawerOpen(true)}
                className="px-6 py-2.5 bg-indigo-500/20 hover:bg-indigo-500/30 text-indigo-400 border border-indigo-500/30 rounded-xl font-bold transition-colors flex items-center gap-2 shadow-lg"
              >
                <SlidersHorizontal className="w-4 h-4" />
                Advanced Filters
                {(selectedCarriers.length > 0 ||
                  maxTransitTime !== null ||
                  maxCO2 !== null ||
                  requireDirect ||
                  maxPrice !== null) && (
                  <span className="w-2 h-2 rounded-full bg-emerald-500" />
                )}
              </button>
            </div>

            {/* Results Count Pill */}
            <div className="shrink-0 text-sm font-medium text-slate-400 flex items-center gap-2 bg-slate-800/80 border border-slate-700 px-4 py-2.5 rounded-xl shadow-[inset_0_2px_10px_rgba(0,0,0,0.2)] w-full xl:w-auto justify-center">
              <span className="text-white font-black text-base">
                {filteredQuotes.length}
              </span>{" "}
              / {quotes.length} Results
            </div>
          </div>
        )}

        <RateTable
          rates={filteredQuotes}
          includeDrayage={includeDrayage}
          drayageQuote={includeDrayage ? drayageQuote : null}
          isLoading={isLoading}
          error={error}
        />
      </div>
      {/* Content Area */}
      {isDrawerOpen && (
        <Suspense fallback={null}>
          <AdvancedFiltersDrawer
            isOpen={isDrawerOpen}
            onClose={() => setIsDrawerOpen(false)}
            availableCarriers={availableCarriers}
            selectedCarriers={selectedCarriers}
            maxAvailableTransit={maxAvailableTransit}
            maxTransitTime={maxTransitTime}
            maxAvailableCO2={maxAvailableCO2}
            maxCO2={maxCO2}
            requireDirect={requireDirect}
            maxAvailablePrice={maxAvailablePrice}
            maxPrice={maxPrice}
            onApplyFilters={(filters) => {
              setSelectedCarriers(filters.selectedCarriers);
              setMaxTransitTime(filters.maxTransitTime);
              setMaxCO2(filters.maxCO2);
              setRequireDirect(filters.requireDirect);
              setMaxPrice(filters.maxPrice);
            }}
          />
        </Suspense>
      )}

      <RateIngestionModal
        isOpen={ingestionOpen}
        onClose={() => setIngestionOpen(false)}
        onSuccess={() => handleSearch()}
        defaultCarrier="Maersk"
        apiUrl="/api/rates"
      />
    </div>
  );
}
