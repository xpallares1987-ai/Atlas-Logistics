import { useState, useEffect, useMemo, useCallback } from "react";
import {
  Building2,
  Plus,
  Search,
  Filter,
  Shield,
  Loader2,
  FileText,
} from "lucide-react";
import {
  Button,
  AddressModal,
  BlCardPreview,
  DrayageCalculatorModal,
  Modal,
  Toast,
  ADDRESS_TYPES,
  type AddressFormData,
} from "@atlas/ui";
import { authFetch } from "../lib/api";
import { useAuth } from "../contexts/AuthContext";
import { useAppStore, canManageCorporateGroups } from "../store/useAppStore";
import { requestConfirm } from "../store/useUiFeedbackStore";
import {
  AddressCard,
  type AddressRecord,
  type CorporateGroupRecord,
  type LinkedAddressSummary,
} from "../components/Addresses/index.js";
import { ADDRESS_TYPE_CATEGORIES, type AddressCategoryId } from "@atlas/shared";

export default function AddressesHubModule() {
  const { user: authUser } = useAuth();
  const { user: storeUser } = useAppStore();
  const effectiveRole = authUser?.role || storeUser?.role || "ADMIN";
  const hasCorporateGroupAccess = canManageCorporateGroups(effectiveRole);

  const [addresses, setAddresses] = useState<AddressRecord[]>([]);
  const [corporateGroups, setCorporateGroups] = useState<
    CorporateGroupRecord[]
  >([]);
  const [showCorporateGroupsPanel, setShowCorporateGroupsPanel] =
    useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [selectedCategory, setSelectedCategory] = useState<
    "ALL" | AddressCategoryId
  >("ALL");
  const [selectedType, setSelectedType] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState<string>("");

  const activeCategoryGroup = ADDRESS_TYPE_CATEGORIES.find(
    (c) => c.id === selectedCategory,
  );

  // Modals state
  const [isAddressModalOpen, setIsAddressModalOpen] = useState(false);
  const [addressToEdit, setAddressToEdit] = useState<AddressFormData | null>(
    null,
  );
  const [previewBlAddress, setPreviewBlAddress] =
    useState<AddressRecord | null>(null);
  const [isDrayageModalOpen, setIsDrayageModalOpen] = useState(false);
  const [selectedDrayageOriginId, setSelectedDrayageOriginId] = useState<
    string | undefined
  >(undefined);

  // Fetch addresses from backend
  const fetchAddresses = useCallback(async () => {
    try {
      setIsLoading(true);
      const params = new URLSearchParams();
      if (selectedType !== "ALL") {
        params.append("type", selectedType);
      } else if (selectedCategory !== "ALL") {
        params.append("type", selectedCategory);
      }
      if (searchQuery.trim()) params.append("search", searchQuery.trim());

      const res = await authFetch(`/api/addresses?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        setAddresses(data);
      }
      if (hasCorporateGroupAccess) {
        const grpRes = await authFetch("/api/addresses/groups");
        if (grpRes.ok) {
          const grpData = await grpRes.json();
          setCorporateGroups(grpData);
        }
      }
    } catch (err) {
      console.error("Failed to load addresses directory:", err);
    } finally {
      setIsLoading(false);
    }
  }, [selectedCategory, selectedType, searchQuery, hasCorporateGroupAccess]);

  useEffect(() => {
    fetchAddresses();
  }, [fetchAddresses]);

  const handleLinkAddressToCorporateGroup = async (
    addressId: string,
    targetGroupId: string,
  ) => {
    if (!hasCorporateGroupAccess) return;
    try {
      const res = await authFetch(
        `/api/addresses/${addressId}/corporate-group`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ companyId: targetGroupId }),
        },
      );
      if (res.ok) {
        Toast.show("Address linked to Corporate Group", "success");
        fetchAddresses();
      } else {
        Toast.show("Failed to link Corporate Group", "error");
      }
    } catch {
      Toast.show("Connection error while linking group", "error");
    }
  };

  // Delete address
  const handleDeleteAddress = async (id: string, name: string) => {
    const confirmed = await requestConfirm({
      title: "Eliminar dirección",
      message: `¿Está seguro de que desea eliminar la dirección de "${name}" y todos sus contactos asociados?`,
      confirmLabel: "Eliminar",
      cancelLabel: "Cancelar",
      tone: "danger",
    });
    if (!confirmed) {
      return;
    }

    try {
      const res = await authFetch(`/api/addresses/${id}`, { method: "DELETE" });
      if (res.ok) {
        Toast.show("Dirección eliminada correctamente", "success");
        fetchAddresses();
      } else {
        Toast.show("No se pudo eliminar la dirección", "error");
      }
    } catch (err) {
      console.error("Error deleting address:", err);
      Toast.show("Error de conexión al eliminar", "error");
    }
  };

  // Directory stats
  const stats = useMemo(() => {
    const total = addresses.length;
    const customers = addresses.filter(
      (a) =>
        a.addressType === "MCC" ||
        a.addressType === "CUS" ||
        a.addressType === "FFC" ||
        a.addressType === "FW",
    ).length;
    const carriers = addresses.filter(
      (a) =>
        a.addressType === "OCA" ||
        a.addressType === "ACA" ||
        a.addressType === "RCA" ||
        a.addressType === "CLA" ||
        a.addressType === "CAA" ||
        a.addressType === "OAG" ||
        a.addressType === "DAG" ||
        a.addressType === "AG" ||
        a.addressType === "CAR",
    ).length;
    const infrastructure = addresses.filter(
      (a) =>
        a.addressType === "SPT" ||
        a.addressType === "RST" ||
        a.addressType === "OIC" ||
        a.addressType === "DIC" ||
        a.addressType === "OEW" ||
        a.addressType === "DEW" ||
        a.addressType === "OWO" ||
        a.addressType === "DWO" ||
        a.addressType === "OHA" ||
        a.addressType === "DHA" ||
        a.addressType === "PLL" ||
        a.addressType === "PDL" ||
        a.addressType === "POL" ||
        a.addressType === "POD" ||
        a.addressType === "TSP" ||
        a.addressType === "TRM" ||
        a.addressType === "WH" ||
        a.addressType === "HAU",
    ).length;
    return { total, customers, carriers, infrastructure };
  }, [addresses]);

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-slate-200 dark:border-slate-800">
        <div>
          <div className="flex items-center gap-3 mb-1">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-indigo-600 to-indigo-500 flex items-center justify-center text-white shadow-lg shadow-indigo-500/25">
              <Building2 className="w-5 h-5" />
            </div>
            <h1 className="text-2xl font-black tracking-tight text-slate-900 dark:text-slate-100">
              Addresses Hub & Maritime Directory
            </h1>
          </div>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Directorio maestro multi-entidad con validación de duplicados,
            resolución UN/LOCODE y estandarización B/L (BIMCO / FIATA / DCSA).
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {hasCorporateGroupAccess && (
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowCorporateGroupsPanel((prev) => !prev)}
              className="border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40 flex items-center gap-2 text-xs"
            >
              <Shield className="w-4 h-4" />
              <span>
                {showCorporateGroupsPanel
                  ? "Ocultar Corporate Groups"
                  : `Corporate Groups (${corporateGroups.length})`}
              </span>
            </Button>
          )}

          <Button
            onClick={() => {
              setAddressToEdit(null);
              setIsAddressModalOpen(true);
            }}
            className="bg-indigo-600 hover:bg-indigo-700 text-white flex items-center gap-2 shadow-sm shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Registrar Nueva Dirección</span>
          </Button>
        </div>
      </div>

      {/* Accounting / Controlling / Admin Exclusive Corporate Groups Consolidation Panel */}
      {hasCorporateGroupAccess && showCorporateGroupsPanel && (
        <div className="p-5 rounded-2xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/40 dark:bg-amber-950/20 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400">
                <Shield className="w-4 h-4" />
                <span>
                  Corporate Groups Consolidation — Restricted to Accounting,
                  Controlling & Admin ({effectiveRole})
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                Corporate Groups group multiple global operational addresses for
                credit control and accounting consolidation. They are never
                selectable as operational shipping addresses.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {corporateGroups.map((grp) => (
              <div
                key={grp.id}
                className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-amber-200/80 dark:border-slate-800 flex flex-col justify-between gap-2 shadow-xs"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-sm text-slate-900 dark:text-slate-100 truncate">
                      {grp.name}
                    </span>
                    <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 font-semibold">
                      {grp.groupCode || grp.id}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    {grp.sector || "Global Logistics"} · HQ:{" "}
                    {grp.headquartersCountry || "GLOBAL"}
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
                  <span className="text-slate-600 dark:text-slate-300 font-medium">
                    Linked Addresses: <strong>{grp.addressCount ?? 0}</strong>
                  </span>
                  {grp.creditLimit && (
                    <span className="font-mono text-[11px] text-emerald-600 dark:text-emerald-400">
                      Credit: €{Number(grp.creditLimit).toLocaleString()}
                    </span>
                  )}
                </div>

                {Array.isArray(grp.linkedAddresses) &&
                  grp.linkedAddresses.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-1">
                      {grp.linkedAddresses
                        .slice(0, 4)
                        .map((la: LinkedAddressSummary) => (
                          <span
                            key={la.id}
                            className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 truncate max-w-[180px]"
                            title={`${la.companyName} (${la.city}, ${la.country})`}
                          >
                            {la.addressType}: {la.city} ({la.country})
                          </span>
                        ))}
                      {grp.linkedAddresses.length > 4 && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 font-medium">
                          +{grp.linkedAddresses.length - 4} more
                        </span>
                      )}
                    </div>
                  )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Directory Stats Row */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs">
          <div className="text-xs font-medium text-slate-500 uppercase tracking-wider">
            Total Entidades
          </div>
          <div className="text-2xl font-black text-slate-900 dark:text-slate-100 mt-1">
            {stats.total}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            En el directorio tenant
          </div>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs">
          <div className="text-xs font-medium text-indigo-500 uppercase tracking-wider">
            Clientes & Consignees
          </div>
          <div className="text-2xl font-black text-indigo-600 dark:text-indigo-400 mt-1">
            {stats.customers}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            Shippers, buyers & notify
          </div>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs">
          <div className="text-xs font-medium text-blue-500 uppercase tracking-wider">
            Navieras & Agentes
          </div>
          <div className="text-2xl font-black text-blue-600 dark:text-blue-400 mt-1">
            {stats.carriers}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            Carriers & carrier agents
          </div>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs">
          <div className="text-xs font-medium text-emerald-500 uppercase tracking-wider">
            Nodos Portuarios & ICD
          </div>
          <div className="text-2xl font-black text-emerald-600 dark:text-emerald-400 mt-1">
            {stats.infrastructure}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            Puertos, terminales & depósitos
          </div>
        </div>
      </div>

      {/* Search & Role Filters Bar */}
      <div className="p-4 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 space-y-4 shadow-xs">
        {/* Search Input */}
        <div className="relative">
          <input
            id="search-addresses-input"
            name="searchQuery"
            aria-label="Buscar direcciones por razón social, CIF, ciudad o UN/LOCODE"
            type="text"
            placeholder="Buscar por Razón Social, CIF / NIF / Tax ID, Ciudad o UN/LOCODE (ej. Barcelona, ESBCN)..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-10 pr-4 py-2 text-sm bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none text-slate-900 dark:text-slate-100 placeholder-slate-400"
          />
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
        </div>

        {/* Tier 1: 7 Semantic Category Tabs */}
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 text-xs">
            <span className="text-slate-400 font-medium px-2 flex items-center gap-1 shrink-0">
              <Filter className="w-3.5 h-3.5" />
              <span>Categoría:</span>
            </span>

            <button
              type="button"
              onClick={() => {
                setSelectedCategory("ALL");
                setSelectedType("ALL");
              }}
              className={`px-3 py-1.5 rounded-lg font-medium whitespace-nowrap transition-colors ${
                selectedCategory === "ALL"
                  ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900"
                  : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700"
              }`}
            >
              Todos ({stats.total})
            </button>

            {ADDRESS_TYPE_CATEGORIES.map((category) => {
              const isSelected = selectedCategory === category.id;
              return (
                <button
                  key={category.id}
                  type="button"
                  onClick={() => {
                    setSelectedCategory(category.id);
                    setSelectedType("ALL");
                  }}
                  className={`px-3 py-1.5 rounded-lg font-medium whitespace-nowrap transition-colors ${
                    isSelected
                      ? "bg-indigo-600 text-white shadow-sm"
                      : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700"
                  }`}
                >
                  {category.shortLabel} ({category.codes.length})
                </button>
              );
            })}
          </div>

          {/* Tier 2: Sub-Code Chips for Active Category */}
          {activeCategoryGroup && (
            <div className="flex items-center gap-1.5 overflow-x-auto pl-2 pb-1 text-xs border-t border-slate-100 dark:border-slate-800 pt-2">
              <span className="text-slate-400 font-medium shrink-0">
                Código ({activeCategoryGroup.shortLabel}):
              </span>
              <button
                type="button"
                onClick={() => setSelectedType("ALL")}
                className={`px-2.5 py-1 rounded-md font-medium whitespace-nowrap transition-colors ${
                  selectedType === "ALL"
                    ? "bg-indigo-100 text-indigo-800 dark:bg-indigo-900/50 dark:text-indigo-200 border border-indigo-300 dark:border-indigo-700"
                    : "bg-slate-50 dark:bg-slate-800/60 text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700"
                }`}
              >
                Todos en grupo
              </button>
              {activeCategoryGroup.codes.map((code) => {
                const typeDef = ADDRESS_TYPES.find((t) => t.value === code);
                const count = addresses.filter(
                  (a) => a.addressType === code,
                ).length;
                const isSelected = selectedType === code;
                return (
                  <button
                    key={code}
                    type="button"
                    onClick={() => setSelectedType(code)}
                    className={`px-2.5 py-1 rounded-md font-medium whitespace-nowrap transition-colors ${
                      isSelected
                        ? "bg-indigo-600 text-white shadow-sm"
                        : "bg-slate-50 dark:bg-slate-800/60 text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700"
                    }`}
                  >
                    {typeDef ? typeDef.label.split("(")[0].trim() : code}{" "}
                    {count > 0 && `(${count})`}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Directory Grid */}
      {isLoading ? (
        <div className="flex flex-col items-center justify-center p-16 text-slate-400">
          <Loader2 className="w-8 h-8 animate-spin text-indigo-500 mb-2" />
          <span className="text-sm">Cargando directorio de direcciones...</span>
        </div>
      ) : addresses.length === 0 ? (
        <div className="text-center py-16 px-4 border border-dashed border-slate-300 dark:border-slate-800 rounded-2xl bg-white dark:bg-slate-900 space-y-4">
          <div className="w-12 h-12 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center mx-auto text-slate-400">
            <Building2 className="w-6 h-6" />
          </div>
          <div>
            <h3 className="font-semibold text-slate-900 dark:text-slate-100 text-base">
              No se encontraron direcciones registradas
            </h3>
            <p className="text-xs text-slate-500 max-w-md mx-auto mt-1">
              {searchQuery || selectedType !== "ALL"
                ? "No hay direcciones que coincidan con los filtros seleccionados."
                : "Comience registrando clientes, agentes navieros, almacenes o transportistas en este hub."}
            </p>
          </div>
          <Button
            onClick={() => {
              setAddressToEdit(null);
              setIsAddressModalOpen(true);
            }}
            className="bg-indigo-600 hover:bg-indigo-700 text-white text-xs"
          >
            <Plus className="w-4 h-4 mr-1.5" />
            <span>Registrar Primera Dirección</span>
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {addresses.map((item) => (
            <AddressCard
              key={item.id}
              item={item}
              hasCorporateGroupAccess={hasCorporateGroupAccess}
              showCorporateGroupsPanel={showCorporateGroupsPanel}
              corporateGroups={corporateGroups}
              onLinkCorporateGroup={handleLinkAddressToCorporateGroup}
              onPreviewBl={setPreviewBlAddress}
              onOpenDrayage={(addressId) => {
                setSelectedDrayageOriginId(addressId);
                setIsDrayageModalOpen(true);
              }}
              onEdit={(address) => {
                setAddressToEdit(address as unknown as AddressFormData);
                setIsAddressModalOpen(true);
              }}
              onDelete={handleDeleteAddress}
            />
          ))}
        </div>
      )}

      {/* Address Form Modal (Add / Edit) */}
      <AddressModal
        isOpen={isAddressModalOpen}
        onClose={() => setIsAddressModalOpen(false)}
        addressToEdit={addressToEdit}
        canManageCorporateGroups={hasCorporateGroupAccess}
        corporateGroups={corporateGroups}
        onSuccess={() => {
          Toast.show(
            addressToEdit
              ? "Dirección actualizada con éxito"
              : "Dirección guardada en directorio",
            "success",
          );
          fetchAddresses();
        }}
      />

      {/* Dedicated B/L Preview Modal */}
      {previewBlAddress && (
        <Modal
          isOpen={!!previewBlAddress}
          onClose={() => setPreviewBlAddress(null)}
          size="lg"
          title={
            <div className="flex items-center gap-2">
              <FileText className="w-5 h-5 text-indigo-600" />
              <span>Formato B/L para: {previewBlAddress.companyName}</span>
            </div>
          }
        >
          <div className="space-y-4">
            <BlCardPreview
              address={previewBlAddress as unknown as AddressFormData}
              contacts={
                (previewBlAddress.contacts || []) as unknown as {
                  fullName: string;
                  email: string;
                  phone?: string | null;
                  mobile?: string | null;
                  roleCategory?: string | null;
                  isPrimary?: boolean | null;
                }[]
              }
            />
            <div className="flex justify-end pt-3">
              <Button
                type="button"
                variant="outline"
                onClick={() => setPreviewBlAddress(null)}
              >
                Cerrar
              </Button>
            </div>
          </div>
        </Modal>
      )}
      {/* Drayage Road Haulage Calculator Modal */}
      <DrayageCalculatorModal
        isOpen={isDrayageModalOpen}
        onClose={() => {
          setIsDrayageModalOpen(false);
          setSelectedDrayageOriginId(undefined);
        }}
        preSelectedOriginId={selectedDrayageOriginId}
      />
    </div>
  );
}
