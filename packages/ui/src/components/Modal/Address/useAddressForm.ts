/**
 * @file useAddressForm.ts
 * @description Address modal state and behaviour: edit-mode hydration, smart geocoding search, manual address verification, UN/LOCODE lookup, 1:N contacts and save with duplicate-warning override.
 * @module @atlas/ui/components/Modal/Address/useAddressForm
 * @see ../Address.tsx
 */

import { useState, useEffect, useRef } from "react";
import type { ContactFormItem, AddressModalProps } from "./types";
import type { DuplicateWarningModalProps } from "../DuplicateWarning";

interface SmartAddressSuggestion {
  id?: string;
  subtitle?: string;
  street1?: string;
  title?: string;
  zipCode?: string;
  city?: string;
  federalState?: string;
  country?: string;
  lat?: number | null;
  lon?: number | null;
  formattedAddress?: string;
  provider?: string;
}

interface UnlocodeSuggestion {
  location: string;
  name?: string;
  country?: string;
}

/**
 * Owns every piece of AddressModal state and its handlers so the modal component
 * only renders. Returns the values and callbacks the modal markup binds to.
 */
export function useAddressForm({
  isOpen,
  onClose,
  addressToEdit,
  onSuccess,
  companyId,
  canManageCorporateGroups,
}: Pick<
  AddressModalProps,
  | "isOpen"
  | "onClose"
  | "addressToEdit"
  | "onSuccess"
  | "companyId"
  | "canManageCorporateGroups"
>) {
  // Main form state
  const [addressType, setAddressType] = useState<string>("MCC");
  const [selectedCompanyGroupId, setSelectedCompanyGroupId] = useState<string>(
    companyId || "",
  );
  const [companyName, setCompanyName] = useState<string>("");
  const [tradeName, setTradeName] = useState<string>("");
  const [taxId, setTaxId] = useState<string>("");
  const [street1, setStreet1] = useState<string>("");
  const [street2, setStreet2] = useState<string>("");
  const [zipCode, setZipCode] = useState<string>("");
  const [city, setCity] = useState<string>("");
  const [federalState, setFederalState] = useState<string>("");
  const [country, setCountry] = useState<string>("ES");
  const [unLocode, setUnLocode] = useState<string>("");
  const [isDefaultShipper, setIsDefaultShipper] = useState<boolean>(false);
  const [isDefaultConsignee, setIsDefaultConsignee] = useState<boolean>(false);
  const [isDefaultNotify, setIsDefaultNotify] = useState<boolean>(false);
  const [notes, setNotes] = useState<string>("");

  // Geolocation & Verification State
  const [lat, setLat] = useState<number | null>(null);
  const [lon, setLon] = useState<number | null>(null);
  const [formattedAddress, setFormattedAddress] = useState<string>("");
  const [verificationStatus, setVerificationStatus] = useState<
    "VERIFIED" | "MANUAL_UNVERIFIED" | "NOT_CHECKED"
  >("NOT_CHECKED");
  const [verificationProvider, setVerificationProvider] = useState<
    string | null
  >(null);

  // Smart Search Autocomplete State
  const [smartSearchQuery, setSmartSearchQuery] = useState("");
  const [smartSuggestions, setSmartSuggestions] = useState<
    SmartAddressSuggestion[]
  >([]);
  const [isSearchingSmart, setIsSearchingSmart] = useState(false);
  const [showSmartDropdown, setShowSmartDropdown] = useState(false);
  const [isValidatingManual, setIsValidatingManual] = useState(false);
  const smartSearchRef = useRef<HTMLDivElement>(null);
  const smartSearchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  // Contacts (1:N)
  const [contacts, setContacts] = useState<ContactFormItem[]>([
    {
      fullName: "",
      email: "",
      phone: "",
      roleCategory: "OPERATIONS",
      jobTitle: "",
      isPrimary: true,
    },
  ]);

  // UN/LOCODE search autocomplete
  const [unlocodeResults, setUnlocodeResults] = useState<UnlocodeSuggestion[]>(
    [],
  );
  const [isSearchingUnlocode, setIsSearchingUnlocode] = useState(false);
  const [showUnlocodeDropdown, setShowUnlocodeDropdown] = useState(false);
  const unlocodeRef = useRef<HTMLDivElement>(null);

  // Duplicate Warning Modal state
  const [duplicateWarning, setDuplicateWarning] =
    useState<DuplicateWarningModalProps["duplicateInfo"]>(null);
  const [isDuplicateModalOpen, setIsDuplicateModalOpen] = useState(false);

  // Active view tab in modal (Form vs B/L Preview)
  const [activeTab, setActiveTab] = useState<"FORM" | "BL_PREVIEW">("FORM");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Populate state when editing
  useEffect(() => {
    if (addressToEdit) {
      setAddressType(addressToEdit.addressType || "MCC");
      setSelectedCompanyGroupId(addressToEdit.companyId || companyId || "");
      setCompanyName(addressToEdit.companyName || "");
      setTradeName(addressToEdit.tradeName || "");
      setTaxId(addressToEdit.taxId || "");
      setStreet1(addressToEdit.street1 || "");
      setStreet2(addressToEdit.street2 || "");
      setZipCode(addressToEdit.zipCode || "");
      setCity(addressToEdit.city || "");
      setFederalState(addressToEdit.federalState || "");
      setCountry(addressToEdit.country || "ES");
      setUnLocode(addressToEdit.unLocode || "");
      setIsDefaultShipper(!!addressToEdit.isDefaultShipper);
      setIsDefaultConsignee(!!addressToEdit.isDefaultConsignee);
      setIsDefaultNotify(!!addressToEdit.isDefaultNotify);
      setNotes(addressToEdit.notes || "");
      setLat(addressToEdit.lat ?? null);
      setLon(addressToEdit.lon ?? null);
      setFormattedAddress(addressToEdit.formattedAddress || "");
      setVerificationStatus(
        (addressToEdit.verificationStatus as
          "VERIFIED" | "MANUAL_UNVERIFIED" | "NOT_CHECKED") ||
          (addressToEdit.lat ? "VERIFIED" : "NOT_CHECKED"),
      );
      setVerificationProvider(addressToEdit.verificationProvider || null);
      setSmartSearchQuery("");
      setSmartSuggestions([]);
      setShowSmartDropdown(false);
      if (addressToEdit.contacts && addressToEdit.contacts.length > 0) {
        setContacts(
          addressToEdit.contacts.map((c) => ({
            ...c,
            roleCategory: c.roleCategory || "OPERATIONS",
            isPrimary: !!c.isPrimary,
          })),
        );
      } else {
        setContacts([
          {
            fullName: "",
            email: "",
            phone: "",
            roleCategory: "OPERATIONS",
            jobTitle: "",
            isPrimary: true,
          },
        ]);
      }
    } else {
      // Reset form
      setAddressType("CUS");
      setSelectedCompanyGroupId(companyId || "");
      setCompanyName("");
      setTradeName("");
      setTaxId("");
      setStreet1("");
      setStreet2("");
      setZipCode("");
      setCity("");
      setFederalState("");
      setCountry("ES");
      setUnLocode("");
      setIsDefaultShipper(false);
      setIsDefaultConsignee(false);
      setIsDefaultNotify(false);
      setNotes("");
      setLat(null);
      setLon(null);
      setFormattedAddress("");
      setVerificationStatus("NOT_CHECKED");
      setVerificationProvider(null);
      setSmartSearchQuery("");
      setSmartSuggestions([]);
      setShowSmartDropdown(false);
      setContacts([
        {
          fullName: "",
          email: "",
          phone: "",
          roleCategory: "OPERATIONS",
          jobTitle: "",
          isPrimary: true,
        },
      ]);
    }
    setErrorMessage(null);
    setDuplicateWarning(null);
    setIsDuplicateModalOpen(false);
    setActiveTab("FORM");
  }, [addressToEdit, isOpen]);

  // Handle outside click for UN/LOCODE and Smart Search dropdowns
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        unlocodeRef.current &&
        !unlocodeRef.current.contains(event.target as Node)
      ) {
        setShowUnlocodeDropdown(false);
      }
      if (
        smartSearchRef.current &&
        !smartSearchRef.current.contains(event.target as Node)
      ) {
        setShowSmartDropdown(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Smart Search Autocomplete (Google Maps + OSM) with Debounce
  const handleSmartSearchChange = (val: string) => {
    setSmartSearchQuery(val);
    if (smartSearchTimerRef.current) {
      clearTimeout(smartSearchTimerRef.current);
    }

    if (!val || val.trim().length < 2) {
      setSmartSuggestions([]);
      setShowSmartDropdown(false);
      return;
    }

    smartSearchTimerRef.current = setTimeout(async () => {
      try {
        setIsSearchingSmart(true);
        const countryParam = country
          ? `&country=${encodeURIComponent(country)}`
          : "";
        const res = await fetch(
          `/api/addresses/autocomplete?q=${encodeURIComponent(val)}${countryParam}`,
        );
        if (res.ok) {
          const data = await res.json();
          setSmartSuggestions(Array.isArray(data) ? data : []);
          setShowSmartDropdown(true);
        }
      } catch (err) {
        console.error("Error fetching smart address suggestions:", err);
      } finally {
        setIsSearchingSmart(false);
      }
    }, 350);
  };

  // Select Smart Suggestion and auto-distribute fields
  const handleSelectSmartSuggestion = (item: SmartAddressSuggestion) => {
    if (item.street1) setStreet1(item.street1);
    else if (item.title) setStreet1(item.title);

    if (item.zipCode) setZipCode(item.zipCode);
    if (item.city) setCity(item.city);
    if (item.federalState) setFederalState(item.federalState);
    if (item.country) setCountry(item.country);

    setLat(item.lat ?? null);
    setLon(item.lon ?? null);
    setFormattedAddress(item.formattedAddress || item.title || "");
    setVerificationStatus("VERIFIED");
    setVerificationProvider(item.provider || "NOMINATIM");
    setShowSmartDropdown(false);
    setSmartSearchQuery("");
  };

  // On-demand validation for current manual fields
  const handleValidateCurrentAddress = async () => {
    if (!street1.trim() && !city.trim()) {
      setErrorMessage(
        "Introduzca al menos Calle y Ciudad para validar en el mapa.",
      );
      return;
    }
    try {
      setIsValidatingManual(true);
      const res = await fetch("/api/addresses/geocode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          street1,
          zipCode,
          city,
          federalState,
          country,
        }),
      });

      if (res.ok) {
        const data = await res.json();
        if (data && data.lat && data.lon) {
          setLat(data.lat);
          setLon(data.lon);
          setFormattedAddress(data.formattedAddress || "");
          setVerificationStatus("VERIFIED");
          setVerificationProvider(data.provider || "NOMINATIM");
        } else {
          setVerificationStatus("MANUAL_UNVERIFIED");
          setVerificationProvider("MANUAL");
        }
      } else {
        setVerificationStatus("MANUAL_UNVERIFIED");
      }
    } catch {
      setVerificationStatus("MANUAL_UNVERIFIED");
    } finally {
      setIsValidatingManual(false);
    }
  };

  // Search UN/LOCODE
  const handleUnlocodeSearch = async (term: string) => {
    if (!term.trim()) {
      setUnlocodeResults([]);
      setShowUnlocodeDropdown(false);
      return;
    }

    try {
      setIsSearchingUnlocode(true);
      const res = await fetch(
        `/api/addresses/unlocode-lookup?q=${encodeURIComponent(term)}`,
      );
      if (res.ok) {
        const data = await res.json();
        setUnlocodeResults(data);
        setShowUnlocodeDropdown(true);
      }
    } catch (err) {
      console.error("Error searching UN/LOCODE:", err);
    } finally {
      setIsSearchingUnlocode(false);
    }
  };

  // Select UN/LOCODE auto-fill
  const handleSelectUnlocode = (item: UnlocodeSuggestion) => {
    setUnLocode(item.location);
    if (item.name) setCity(item.name);
    if (item.country) setCountry(item.country);
    setShowUnlocodeDropdown(false);
  };

  // Add / Remove contact row
  const handleAddContact = () => {
    setContacts((prev) => [
      ...prev,
      {
        fullName: "",
        email: "",
        phone: "",
        roleCategory: "OPERATIONS",
        jobTitle: "",
        isPrimary: prev.length === 0,
      },
    ]);
  };

  const handleRemoveContact = (index: number) => {
    setContacts((prev) => prev.filter((_, i) => i !== index));
  };

  const handleUpdateContact = <K extends keyof ContactFormItem>(
    index: number,
    field: K,
    value: ContactFormItem[K],
  ) => {
    setContacts((prev) => {
      const updated = [...prev];
      if (field === "isPrimary" && value === true) {
        // Only one primary contact
        return updated.map((c, i) => ({
          ...c,
          isPrimary: i === index,
        }));
      }
      updated[index] = { ...updated[index], [field]: value };
      return updated;
    });
  };

  // Save address handler (with duplicate detection & override)
  const handleSave = async (overrideWarning = false) => {
    setErrorMessage(null);

    // Basic validation
    if (!companyName.trim()) {
      setErrorMessage("La Razón Social / Nombre de Empresa es obligatorio.");
      return;
    }
    if (!street1.trim()) {
      setErrorMessage("La Calle / Dirección Línea 1 es obligatoria.");
      return;
    }
    if (!zipCode.trim()) {
      setErrorMessage("El Código Postal es obligatorio.");
      return;
    }
    if (!city.trim()) {
      setErrorMessage("La Ciudad es obligatoria.");
      return;
    }
    if (!country.trim()) {
      setErrorMessage("El País es obligatorio.");
      return;
    }

    // Clean contacts: filter out empty rows
    const validContacts = contacts.filter(
      (c) => c.fullName.trim() && c.email.trim(),
    );

    const payload = {
      companyId:
        canManageCorporateGroups && selectedCompanyGroupId
          ? selectedCompanyGroupId
          : companyId || undefined,
      addressType,
      companyName: companyName.trim(),
      tradeName: tradeName.trim() || undefined,
      taxId: taxId.trim() || undefined,
      street1: street1.trim(),
      street2: street2.trim() || undefined,
      zipCode: zipCode.trim(),
      city: city.trim(),
      federalState: federalState.trim() || undefined,
      country: country.trim().toUpperCase(),
      unLocode: unLocode.trim() ? unLocode.trim().toUpperCase() : undefined,
      isDefaultShipper,
      isDefaultConsignee,
      isDefaultNotify,
      notes: notes.trim() || undefined,
      lat,
      lon,
      formattedAddress: formattedAddress || undefined,
      verificationStatus,
      verificationProvider: verificationProvider || undefined,
      contacts: validContacts,
      overrideWarning,
    };

    try {
      setIsSubmitting(true);
      const isEdit = !!addressToEdit?.id;
      const url = isEdit
        ? `/api/addresses/${addressToEdit.id}`
        : "/api/addresses";
      const method = isEdit ? "PUT" : "POST";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json();

      if (res.status === 409 && data.duplicateWarning) {
        // Potential duplicate detected
        setDuplicateWarning(data);
        setIsDuplicateModalOpen(true);
        return;
      }

      if (!res.ok) {
        throw new Error(data.error || "Error al guardar la dirección");
      }

      // Success
      if (onSuccess) onSuccess(data);
      onClose();
    } catch (err: unknown) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Error inesperado al guardar la dirección.",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const currentPreviewAddress = {
    companyName: companyName || "Razón Social de Ejemplo S.A.",
    tradeName: tradeName || null,
    taxId: taxId || null,
    street1: street1 || "Calle Principal 123",
    street2: street2 || null,
    zipCode: zipCode || "08001",
    city: city || "Barcelona",
    federalState: federalState || null,
    country: country || "ES",
    unLocode: unLocode || "ESBCN",
    addressType,
  };

  return {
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
  };
}
