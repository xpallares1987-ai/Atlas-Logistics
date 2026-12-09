/**
 * @file Address.tsx
 * @description Address master-data modal (create / edit) with B/L card preview.
 * State and handlers live in ./Address/useAddressForm.ts; the address type
 * catalog and contracts live in ./Address/constants.ts and ./Address/types.ts.
 * @module @atlas/ui/components/Modal/Address
 * @see ./Address/useAddressForm.ts
 */

import React from "react";
import { Building2, Check, AlertCircle, Loader2, FileText } from "lucide-react";
import { Modal } from "./Base";
import { Button } from "../Button";
import { DuplicateWarningModal } from "./DuplicateWarning";
import { BlCardPreview } from "../BlCardPreview";
import { ContactsPanel } from "./Address/Panel/Contacts";
import { EntityClassification } from "./Address/Panel/EntityClassification";
import { GeographicLocation } from "./Address/Panel/GeographicLocation";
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
              <EntityClassification
                addressType={addressType}
                setAddressType={setAddressType}
                taxId={taxId}
                setTaxId={setTaxId}
                companyName={companyName}
                setCompanyName={setCompanyName}
                tradeName={tradeName}
                setTradeName={setTradeName}
                canManageCorporateGroups={canManageCorporateGroups}
                corporateGroups={corporateGroups}
                selectedCompanyGroupId={selectedCompanyGroupId}
                setSelectedCompanyGroupId={setSelectedCompanyGroupId}
              />

              <GeographicLocation
                smartSearchRef={smartSearchRef}
                smartSearchQuery={smartSearchQuery}
                handleSmartSearchChange={handleSmartSearchChange}
                smartSuggestions={smartSuggestions}
                showSmartDropdown={showSmartDropdown}
                setShowSmartDropdown={setShowSmartDropdown}
                isSearchingSmart={isSearchingSmart}
                handleSelectSmartSuggestion={handleSelectSmartSuggestion}
                verificationStatus={verificationStatus}
                setVerificationStatus={setVerificationStatus}
                verificationProvider={verificationProvider}
                lat={lat}
                lon={lon}
                formattedAddress={formattedAddress}
                isValidatingManual={isValidatingManual}
                handleValidateCurrentAddress={handleValidateCurrentAddress}
                unlocodeRef={unlocodeRef}
                unLocode={unLocode}
                setUnLocode={setUnLocode}
                handleUnlocodeSearch={handleUnlocodeSearch}
                isSearchingUnlocode={isSearchingUnlocode}
                showUnlocodeDropdown={showUnlocodeDropdown}
                unlocodeResults={unlocodeResults}
                handleSelectUnlocode={handleSelectUnlocode}
                street1={street1}
                setStreet1={setStreet1}
                street2={street2}
                setStreet2={setStreet2}
                zipCode={zipCode}
                setZipCode={setZipCode}
                city={city}
                setCity={setCity}
                federalState={federalState}
                setFederalState={setFederalState}
                country={country}
                setCountry={setCountry}
                isDefaultShipper={isDefaultShipper}
                setIsDefaultShipper={setIsDefaultShipper}
                isDefaultConsignee={isDefaultConsignee}
                setIsDefaultConsignee={setIsDefaultConsignee}
                isDefaultNotify={isDefaultNotify}
                setIsDefaultNotify={setIsDefaultNotify}
              />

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
