/**
 * @file GeographicLocation.tsx
 * @description Physical geographic address section of AddressModal: smart geocoding
 * autocomplete, geolocation verification banner, UN/LOCODE lookup, street/city fields,
 * and default Bill of Lading party role checkboxes.
 * @module @atlas/ui/components/Modal/Address/Panel/GeographicLocation
 */

import type React from "react";
import {
  MapPin,
  Check,
  AlertCircle,
  Search,
  Loader2,
  ExternalLink,
  Globe,
  Sparkles,
} from "lucide-react";
import type {
  SmartAddressSuggestion,
  UnlocodeSuggestion,
  AddressVerificationStatus,
} from "../types";

export interface GeographicLocationProps {
  smartSearchRef: React.RefObject<HTMLDivElement | null>;
  smartSearchQuery: string;
  handleSmartSearchChange: (q: string) => void;
  smartSuggestions: SmartAddressSuggestion[];
  showSmartDropdown: boolean;
  setShowSmartDropdown: (val: boolean) => void;
  isSearchingSmart: boolean;
  handleSelectSmartSuggestion: (item: SmartAddressSuggestion) => void;
  verificationStatus: AddressVerificationStatus;
  setVerificationStatus: (val: AddressVerificationStatus) => void;
  verificationProvider: string | null;
  lat: number | null;
  lon: number | null;
  formattedAddress: string;
  isValidatingManual: boolean;
  handleValidateCurrentAddress: () => void;
  unlocodeRef: React.RefObject<HTMLDivElement | null>;
  unLocode: string;
  setUnLocode: (val: string) => void;
  handleUnlocodeSearch: (q: string) => void;
  isSearchingUnlocode: boolean;
  showUnlocodeDropdown: boolean;
  unlocodeResults: UnlocodeSuggestion[];
  handleSelectUnlocode: (item: UnlocodeSuggestion) => void;
  street1: string;
  setStreet1: (val: string) => void;
  street2: string;
  setStreet2: (val: string) => void;
  zipCode: string;
  setZipCode: (val: string) => void;
  city: string;
  setCity: (val: string) => void;
  federalState: string;
  setFederalState: (val: string) => void;
  country: string;
  setCountry: (val: string) => void;
  isDefaultShipper: boolean;
  setIsDefaultShipper: (val: boolean) => void;
  isDefaultConsignee: boolean;
  setIsDefaultConsignee: (val: boolean) => void;
  isDefaultNotify: boolean;
  setIsDefaultNotify: (val: boolean) => void;
}

export function GeographicLocation({
  smartSearchRef,
  smartSearchQuery,
  handleSmartSearchChange,
  smartSuggestions,
  showSmartDropdown,
  setShowSmartDropdown,
  isSearchingSmart,
  handleSelectSmartSuggestion,
  verificationStatus,
  setVerificationStatus,
  verificationProvider,
  lat,
  lon,
  formattedAddress,
  isValidatingManual,
  handleValidateCurrentAddress,
  unlocodeRef,
  unLocode,
  setUnLocode,
  handleUnlocodeSearch,
  isSearchingUnlocode,
  showUnlocodeDropdown,
  unlocodeResults,
  handleSelectUnlocode,
  street1,
  setStreet1,
  street2,
  setStreet2,
  zipCode,
  setZipCode,
  city,
  setCity,
  federalState,
  setFederalState,
  country,
  setCountry,
  isDefaultShipper,
  setIsDefaultShipper,
  isDefaultConsignee,
  setIsDefaultConsignee,
  isDefaultNotify,
  setIsDefaultNotify,
}: GeographicLocationProps) {
  return (
    <div className="bg-slate-50 dark:bg-slate-800/40 p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-4">
      <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-500">
        <div className="flex items-center gap-2">
          <MapPin className="w-4 h-4 text-emerald-500" />
          <span>Ubicación Geográfica y Normalización Postal</span>
        </div>
        <span className="text-[11px] font-normal normal-case text-slate-400 flex items-center gap-1">
          <Sparkles className="w-3.5 h-3.5 text-indigo-400" />
          Google Maps & OpenStreetMap
        </span>
      </div>

      {/* Smart Autocomplete Search Input */}
      <div className="relative" ref={smartSearchRef}>
        <label
          htmlFor="smart-address-search-input"
          className="block text-xs font-medium text-indigo-600 dark:text-indigo-400 mb-1"
        >
          Buscador Inteligente (Autocompleta Calle, CP, Ciudad y Coordenadas)
        </label>
        <div className="relative flex items-center">
          <input
            id="smart-address-search-input"
            name="smartAddressSearch"
            aria-label="Buscar dirección con Google Maps u OpenStreetMap"
            type="text"
            placeholder="Buscar por calle, muelle, polígono o lugar (ej: Moll de Ponent, Barcelona)..."
            value={smartSearchQuery}
            onChange={(e) => handleSmartSearchChange(e.target.value)}
            onFocus={() => {
              if (smartSuggestions.length > 0) setShowSmartDropdown(true);
            }}
            className="w-full px-3 py-2 pl-9 pr-10 text-sm bg-indigo-50/50 dark:bg-indigo-950/20 border border-indigo-200 dark:border-indigo-800/60 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none text-slate-800 dark:text-slate-100 placeholder:text-slate-400"
          />
          <div className="absolute left-3 text-indigo-500">
            <Sparkles className="w-4 h-4" />
          </div>
          <div className="absolute right-3 text-slate-400">
            {isSearchingSmart ? (
              <Loader2 className="w-4 h-4 animate-spin text-indigo-500" />
            ) : (
              <Search className="w-4 h-4" />
            )}
          </div>
        </div>

        {/* Dropdown Suggestions */}
        {showSmartDropdown && smartSuggestions.length > 0 && (
          <div className="absolute left-0 right-0 mt-1 max-h-60 overflow-y-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-2xl z-30 text-sm">
            {smartSuggestions.map((item, idx) => (
              <button
                key={`${item.id}-${idx}`}
                type="button"
                onClick={() => handleSelectSmartSuggestion(item)}
                className="w-full text-left px-3 py-2.5 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 flex items-start justify-between border-b border-slate-100 dark:border-slate-800 last:border-b-0 gap-3"
              >
                <div className="flex-1 min-w-0">
                  <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {item.title}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {item.subtitle || item.formattedAddress}
                  </div>
                </div>
                <span
                  className={`text-[10px] font-mono uppercase px-2 py-0.5 rounded shrink-0 font-medium ${
                    item.provider === "GOOGLE_MAPS"
                      ? "bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800"
                      : "bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800"
                  }`}
                >
                  {item.provider === "GOOGLE_MAPS"
                    ? "Google Maps"
                    : "OpenStreetMap"}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Geolocation Verification Status Banner */}
      <div
        className={`p-3 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-3 ${
          verificationStatus === "VERIFIED"
            ? "bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60 text-emerald-900 dark:text-emerald-200"
            : verificationStatus === "MANUAL_UNVERIFIED"
              ? "bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800/60 text-amber-900 dark:text-amber-200"
              : "bg-slate-100 dark:bg-slate-900/50 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300"
        }`}
      >
        <div className="flex items-center gap-2">
          {verificationStatus === "VERIFIED" ? (
            <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          ) : verificationStatus === "MANUAL_UNVERIFIED" ? (
            <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
          ) : (
            <Globe className="w-4 h-4 text-slate-400 shrink-0" />
          )}
          <div>
            <div className="font-semibold flex items-center gap-1.5">
              <span>
                {verificationStatus === "VERIFIED"
                  ? `Dirección Verificada (${
                      verificationProvider === "GOOGLE_MAPS"
                        ? "Google Maps"
                        : "OpenStreetMap"
                    })`
                  : verificationStatus === "MANUAL_UNVERIFIED"
                    ? "Dirección Manual / No Verificada"
                    : "Ubicación sin verificar en mapa"}
              </span>
            </div>
            {lat !== null && lon !== null ? (
              <div className="font-mono text-[11px] opacity-80">
                Lat: {lat.toFixed(5)}, Lon: {lon.toFixed(5)}
                {formattedAddress ? ` — ${formattedAddress}` : ""}
              </div>
            ) : (
              <div className="text-[11px] opacity-75">
                Sin coordenadas geográficas asignadas
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {lat !== null && lon !== null && (
            <a
              href={`https://www.google.com/maps/search/?api=1&query=${lat},${lon}`}
              target="_blank"
              rel="noopener noreferrer"
              className="px-2.5 py-1 text-[11px] bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-50 dark:hover:bg-slate-700 transition flex items-center gap-1 font-medium text-slate-700 dark:text-slate-200"
            >
              <ExternalLink className="w-3 h-3 text-indigo-500" />
              <span>Ver en Mapa</span>
            </a>
          )}
          <button
            type="button"
            onClick={handleValidateCurrentAddress}
            disabled={isValidatingManual}
            className="px-2.5 py-1 text-[11px] bg-indigo-600 text-white rounded hover:bg-indigo-700 disabled:opacity-50 transition flex items-center gap-1 font-medium"
          >
            {isValidatingManual ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <Sparkles className="w-3 h-3" />
            )}
            <span>Validar en Mapa</span>
          </button>
        </div>
      </div>

      {/* UN/LOCODE Autocomplete */}
      <div className="relative" ref={unlocodeRef}>
        <label
          htmlFor="unlocode-search-input"
          className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
        >
          Código UN/LOCODE (Autocompleta Ciudad y País)
        </label>
        <div className="relative flex items-center">
          <input
            id="unlocode-search-input"
            name="unLocode"
            aria-label="Código de puerto o ciudad UN/LOCODE"
            type="text"
            placeholder="Escriba puerto o código, ej: ESBCN, NLRTM, Valencia..."
            value={unLocode}
            onChange={(e) => {
              const val = e.target.value.toUpperCase();
              setUnLocode(val);
              handleUnlocodeSearch(val);
            }}
            onFocus={() => {
              if (unLocode) handleUnlocodeSearch(unLocode);
            }}
            className="w-full px-3 py-2 pr-10 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none font-mono"
          />
          <div className="absolute right-3 text-slate-400">
            {isSearchingUnlocode ? (
              <Loader2 className="w-4 h-4 animate-spin text-indigo-500" />
            ) : (
              <Search className="w-4 h-4" />
            )}
          </div>
        </div>

        {/* Dropdown Suggestions */}
        {showUnlocodeDropdown && unlocodeResults.length > 0 && (
          <div className="absolute left-0 right-0 mt-1 max-h-56 overflow-y-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-xl z-20 text-sm">
            {unlocodeResults.map((item, idx) => (
              <button
                key={`${item.location}-${idx}`}
                type="button"
                onClick={() => handleSelectUnlocode(item)}
                className="w-full text-left px-3 py-2 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 flex items-center justify-between border-b border-slate-100 dark:border-slate-800 last:border-b-0"
              >
                <div className="flex items-center gap-2">
                  <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">
                    {item.location}
                  </span>
                  <span className="text-slate-800 dark:text-slate-200 font-medium">
                    {item.name}
                  </span>
                </div>
                <span className="text-xs bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded text-slate-600 dark:text-slate-400 font-mono">
                  {item.country}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Street 1 & Street 2 */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label
            htmlFor="address-street1-input"
            className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
          >
            Calle y Número (Línea 1) *
          </label>
          <input
            id="address-street1-input"
            name="street1"
            aria-label="Calle y Número Línea 1"
            type="text"
            required
            placeholder="Ej: Moll de Ponent s/n, Terminal Port"
            value={street1}
            onChange={(e) => {
              setStreet1(e.target.value);
              if (verificationStatus === "VERIFIED") {
                setVerificationStatus("MANUAL_UNVERIFIED");
              }
            }}
            className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none"
          />
        </div>

        <div>
          <label
            htmlFor="address-street2-input"
            className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
          >
            Piso / Edificio / Puerta (Línea 2)
          </label>
          <input
            id="address-street2-input"
            name="street2"
            aria-label="Piso, Edificio o Puerta Línea 2"
            type="text"
            placeholder="Ej: Edificio Nova Bocana, Muelle Sur, Planta 3"
            value={street2}
            onChange={(e) => setStreet2(e.target.value)}
            className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none"
          />
        </div>
      </div>

      {/* ZipCode, City, State, Country */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div>
          <label
            htmlFor="address-zip-input"
            className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
          >
            Código Postal *
          </label>
          <input
            id="address-zip-input"
            name="zipCode"
            aria-label="Código Postal"
            type="text"
            required
            placeholder="08039"
            value={zipCode}
            onChange={(e) => {
              setZipCode(e.target.value);
              if (verificationStatus === "VERIFIED") {
                setVerificationStatus("MANUAL_UNVERIFIED");
              }
            }}
            className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none"
          />
        </div>

        <div>
          <label
            htmlFor="address-city-input"
            className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
          >
            Ciudad *
          </label>
          <input
            id="address-city-input"
            name="city"
            aria-label="Ciudad"
            type="text"
            required
            placeholder="Barcelona"
            value={city}
            onChange={(e) => {
              setCity(e.target.value);
              if (verificationStatus === "VERIFIED") {
                setVerificationStatus("MANUAL_UNVERIFIED");
              }
            }}
            className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none"
          />
        </div>

        <div>
          <label
            htmlFor="address-state-input"
            className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
          >
            Provincia / Estado
          </label>
          <input
            id="address-state-input"
            name="federalState"
            aria-label="Provincia o Estado"
            type="text"
            placeholder="Cataluña"
            value={federalState}
            onChange={(e) => setFederalState(e.target.value)}
            className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none"
          />
        </div>

        <div>
          <label
            htmlFor="address-country-input"
            className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
          >
            País (ISO-2) *
          </label>
          <input
            id="address-country-input"
            name="country"
            aria-label="Código de País ISO-2"
            type="text"
            required
            maxLength={2}
            placeholder="ES"
            value={country}
            onChange={(e) => setCountry(e.target.value.toUpperCase())}
            className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none font-mono"
          />
        </div>
      </div>

      {/* Default Maritime B/L Party Roles */}
      <div className="pt-2 border-t border-slate-200 dark:border-slate-700/60">
        <div className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
          Preasignación en Documentación de Embarque (B/L)
        </div>
        <div className="flex flex-wrap items-center gap-6 text-sm text-slate-700 dark:text-slate-300">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              id="default-shipper-checkbox"
              name="isDefaultShipper"
              aria-label="Por defecto como Shipper / Embarcador"
              checked={isDefaultShipper}
              onChange={(e) => setIsDefaultShipper(e.target.checked)}
              className="rounded text-indigo-600 focus:ring-indigo-500 w-4 h-4"
            />
            <span className="text-xs">Shipper Habitual</span>
          </label>

          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              id="default-consignee-checkbox"
              name="isDefaultConsignee"
              aria-label="Por defecto como Consignee / Consignatario"
              checked={isDefaultConsignee}
              onChange={(e) => setIsDefaultConsignee(e.target.checked)}
              className="rounded text-indigo-600 focus:ring-indigo-500 w-4 h-4"
            />
            <span className="text-xs">Consignee Habitual</span>
          </label>

          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              id="default-notify-checkbox"
              name="isDefaultNotify"
              aria-label="Por defecto como Notify Party"
              checked={isDefaultNotify}
              onChange={(e) => setIsDefaultNotify(e.target.checked)}
              className="rounded text-indigo-600 focus:ring-indigo-500 w-4 h-4"
            />
            <span className="text-xs">Notify Party Habitual</span>
          </label>
        </div>
      </div>
    </div>
  );
}
