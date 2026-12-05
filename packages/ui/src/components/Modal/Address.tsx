/**
 * @file Address.tsx
 * @description Address master-data modal (create / edit) with B/L card preview.
 * State and handlers live in ./Address/useAddressForm.ts; the address type
 * catalog and contracts live in ./Address/constants.ts and ./Address/types.ts.
 * @module @atlas/ui/components/Modal/Address
 * @see ./Address/useAddressForm.ts
 */

import React from "react";
import {
  Building2,
  MapPin,
  Check,
  AlertCircle,
  Search,
  Loader2,
  FileText,
  Shield,
  ExternalLink,
  Globe,
  Sparkles,
} from "lucide-react";
import { Modal } from "./Base";
import { Button } from "../Button";
import { DuplicateWarningModal } from "./DuplicateWarning";
import { BlCardPreview } from "../BlCardPreview";
import {
  ADDRESS_TYPE_CATEGORIES,
  requiresUnLocodeForAddressType,
} from "@atlas/shared";
import { ADDRESS_TYPES } from "./Address/constants";
import { ContactsPanel } from "./Address/Panel/Contacts";
import type { AddressModalProps } from "./Address/types";
import { useAddressForm } from "./Address/useAddressForm";

export * from "./Address/constants";
export type * from "./Address/types";

export const AddressModal: React.FC<AddressModalProps> = ({
  isOpen,
  onClose,
  addressToEdit,
  onSuccess,
  companyId,
  canManageCorporateGroups = false,
  corporateGroups = [],
}) => {
  const {
    addressType,
    setAddressType,
    selectedCompanyGroupId,
    setSelectedCompanyGroupId,
    companyName,
    setCompanyName,
    tradeName,
    setTradeName,
    taxId,
    setTaxId,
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
    unLocode,
    setUnLocode,
    isDefaultShipper,
    setIsDefaultShipper,
    isDefaultConsignee,
    setIsDefaultConsignee,
    isDefaultNotify,
    setIsDefaultNotify,
    notes,
    setNotes,
    lat,
    lon,
    formattedAddress,
    verificationStatus,
    setVerificationStatus,
    verificationProvider,
    smartSearchQuery,
    smartSuggestions,
    isSearchingSmart,
    showSmartDropdown,
    setShowSmartDropdown,
    isValidatingManual,
    smartSearchRef,
    contacts,
    unlocodeResults,
    isSearchingUnlocode,
    showUnlocodeDropdown,
    unlocodeRef,
    duplicateWarning,
    isDuplicateModalOpen,
    setIsDuplicateModalOpen,
    activeTab,
    setActiveTab,
    isSubmitting,
    errorMessage,
    handleSmartSearchChange,
    handleSelectSmartSuggestion,
    handleValidateCurrentAddress,
    handleUnlocodeSearch,
    handleSelectUnlocode,
    handleAddContact,
    handleRemoveContact,
    handleUpdateContact,
    handleSave,
    currentPreviewAddress,
  } = useAddressForm({
    isOpen,
    onClose,
    addressToEdit,
    onSuccess,
    companyId,
    canManageCorporateGroups,
  });

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={onClose}
        size="xl"
        title={
          <div className="flex items-center justify-between w-full pr-6">
            <div className="flex items-center gap-2">
              <Building2 className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
              <span className="font-bold text-slate-900 dark:text-slate-100">
                {addressToEdit
                  ? "Editar Dirección y Contactos"
                  : "Registrar Nueva Dirección en Directorio"}
              </span>
            </div>

            <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-lg">
              <button
                type="button"
                onClick={() => setActiveTab("FORM")}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-all ${
                  activeTab === "FORM"
                    ? "bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-sm"
                    : "text-slate-600 dark:text-slate-400 hover:text-slate-900"
                }`}
              >
                Formulario de Datos
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("BL_PREVIEW")}
                className={`flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-md transition-all ${
                  activeTab === "BL_PREVIEW"
                    ? "bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-sm"
                    : "text-slate-600 dark:text-slate-400 hover:text-slate-900"
                }`}
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Vista Previa B/L</span>
              </button>
            </div>
          </div>
        }
      >
        <div className="space-y-6">
          {errorMessage && (
            <div className="bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-xl p-3 text-rose-700 dark:text-rose-300 text-sm flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          {activeTab === "BL_PREVIEW" ? (
            <div className="space-y-4">
              <div className="bg-indigo-50/50 dark:bg-indigo-950/20 p-3 rounded-lg border border-indigo-100 dark:border-indigo-900/40 text-xs text-indigo-700 dark:text-indigo-300">
                Esta es la representación canónica de 4 a 5 líneas con un límite
                de 40 caracteres por línea que se estampará en los conocimientos
                de embarque (Bill of Lading) o instrucciones de despacho.
              </div>
              <BlCardPreview
                address={currentPreviewAddress}
                contacts={contacts.filter((c) => c.fullName && c.email)}
              />
            </div>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSave(false);
              }}
              className="space-y-6"
            >
              {/* Entity Classification */}
              <div className="bg-slate-50 dark:bg-slate-800/40 p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-4">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-500">
                  <Shield className="w-4 h-4 text-indigo-500" />
                  <span>Clasificación y Tipo de Dirección</span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="address-type-select"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Tipo de Entidad Logística *
                    </label>
                    <select
                      id="address-type-select"
                      name="addressType"
                      aria-label="Tipo de Entidad Logística"
                      value={addressType}
                      onChange={(e) => setAddressType(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none"
                    >
                      {ADDRESS_TYPE_CATEGORIES.map((category) => (
                        <optgroup key={category.id} label={category.label}>
                          {category.codes.map((code) => {
                            const option = ADDRESS_TYPES.find(
                              (t) => t.value === code,
                            );
                            return (
                              <option key={code} value={code}>
                                {option?.label || code}
                              </option>
                            );
                          })}
                        </optgroup>
                      ))}
                    </select>
                    {requiresUnLocodeForAddressType(addressType) && (
                      <p className="mt-1 text-[11px] text-amber-600 dark:text-amber-400">
                        UN/LOCODE obligatorio (5 caracteres) para puertos de
                        carga, descarga o transbordo ({addressType}).
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="company-tax-id-input"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      CIF / NIF / Tax ID / EORI
                    </label>
                    <input
                      id="company-tax-id-input"
                      name="taxId"
                      aria-label="CIF o Tax ID de la empresa"
                      type="text"
                      placeholder="Ej: ESB12345678 o NL847291039B01"
                      value={taxId}
                      onChange={(e) => setTaxId(e.target.value.toUpperCase())}
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="company-legal-name-input"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Razón Social / Legal Company Name *
                    </label>
                    <input
                      id="company-legal-name-input"
                      name="companyName"
                      aria-label="Razón Social o Legal Company Name"
                      type="text"
                      required
                      placeholder="Ej: Mediterranean Shipping Agency S.L."
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="company-trade-name-input"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Nombre Comercial / Trade Name (Opcional)
                    </label>
                    <input
                      id="company-trade-name-input"
                      name="tradeName"
                      aria-label="Nombre comercial o de fantasía"
                      type="text"
                      placeholder="Ej: MSC Barcelona Port Terminal"
                      value={tradeName}
                      onChange={(e) => setTradeName(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none"
                    />
                  </div>
                </div>

                {canManageCorporateGroups && corporateGroups.length > 0 && (
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-700/70">
                    <label
                      htmlFor="corporate-group-select"
                      className="block text-xs font-semibold text-amber-700 dark:text-amber-400 mb-1"
                    >
                      Corporate Group Consolidation (Accounting / Controlling /
                      Admin Only)
                    </label>
                    <select
                      id="corporate-group-select"
                      name="companyId"
                      aria-label="Corporate Group (Accounting & Controlling)"
                      value={selectedCompanyGroupId}
                      onChange={(e) =>
                        setSelectedCompanyGroupId(e.target.value)
                      }
                      className="w-full px-3 py-2 text-sm bg-amber-50/40 dark:bg-amber-950/20 border border-amber-300 dark:border-amber-800/70 rounded-lg focus:ring-2 focus:ring-amber-500 outline-none"
                    >
                      <option value="">
                        — Auto-assign / Unlinked Corporate Group —
                      </option>
                      {corporateGroups.map((grp) => (
                        <option key={grp.id} value={grp.id}>
                          {grp.name}
                          {grp.groupCode ? ` (${grp.groupCode})` : ""}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {/* Physical Geographic Address */}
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
                    Buscador Inteligente (Autocompleta Calle, CP, Ciudad y
                    Coordenadas)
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
                        if (smartSuggestions.length > 0)
                          setShowSmartDropdown(true);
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
                        onChange={(e) =>
                          setIsDefaultConsignee(e.target.checked)
                        }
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

              <ContactsPanel
                contacts={contacts}
                handleAddContact={handleAddContact}
                handleRemoveContact={handleRemoveContact}
                handleUpdateContact={handleUpdateContact}
              />

              {/* Notes */}
              <div>
                <label
                  htmlFor="address-notes-textarea"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Instrucciones Especiales / Observaciones de Despacho
                </label>
                <textarea
                  id="address-notes-textarea"
                  name="notes"
                  aria-label="Instrucciones especiales u observaciones"
                  rows={2}
                  placeholder="Horarios de recepción documental, restricciones de atraque o entrega..."
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none"
                />
              </div>

              {/* Form Action Buttons */}
              <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200 dark:border-slate-800">
                <Button
                  type="button"
                  variant="outline"
                  onClick={onClose}
                  disabled={isSubmitting}
                >
                  Cancelar
                </Button>

                <Button
                  type="submit"
                  disabled={isSubmitting}
                  className="bg-indigo-600 hover:bg-indigo-700 text-white flex items-center gap-2"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Validando y Guardando...</span>
                    </>
                  ) : (
                    <>
                      <Check className="w-4 h-4" />
                      <span>
                        {addressToEdit
                          ? "Actualizar Dirección"
                          : "Guardar en Directorio"}
                      </span>
                    </>
                  )}
                </Button>
              </div>
            </form>
          )}
        </div>
      </Modal>

      {/* Duplicate Override Warning Modal */}
      <DuplicateWarningModal
        isOpen={isDuplicateModalOpen}
        onClose={() => setIsDuplicateModalOpen(false)}
        duplicateInfo={duplicateWarning}
        isSubmitting={isSubmitting}
        onConfirmOverride={() => {
          setIsDuplicateModalOpen(false);
          handleSave(true);
        }}
      />
    </>
  );
};
