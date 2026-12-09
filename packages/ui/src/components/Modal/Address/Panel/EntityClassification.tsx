/**
 * @file EntityClassification.tsx
 * @description Entity classification section of AddressModal: logistics address type,
 * tax/EORI ID, legal/trade names, and optional corporate group assignment.
 * @module @atlas/ui/components/Modal/Address/Panel/EntityClassification
 */

import { Shield } from "lucide-react";
import {
  ADDRESS_TYPE_CATEGORIES,
  requiresUnLocodeForAddressType,
} from "@atlas/shared";
import { ADDRESS_TYPES } from "../constants";
import type { CorporateGroupOption } from "../types";

export interface EntityClassificationProps {
  addressType: string;
  setAddressType: (val: string) => void;
  taxId: string;
  setTaxId: (val: string) => void;
  companyName: string;
  setCompanyName: (val: string) => void;
  tradeName: string;
  setTradeName: (val: string) => void;
  canManageCorporateGroups: boolean;
  corporateGroups: CorporateGroupOption[];
  selectedCompanyGroupId: string;
  setSelectedCompanyGroupId: (val: string) => void;
}

export function EntityClassification({
  addressType,
  setAddressType,
  taxId,
  setTaxId,
  companyName,
  setCompanyName,
  tradeName,
  setTradeName,
  canManageCorporateGroups,
  corporateGroups,
  selectedCompanyGroupId,
  setSelectedCompanyGroupId,
}: EntityClassificationProps) {
  return (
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
                  const option = ADDRESS_TYPES.find((t) => t.value === code);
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
              UN/LOCODE obligatorio (5 caracteres) para puertos de carga,
              descarga o transbordo ({addressType}).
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
            Corporate Group Consolidation (Accounting / Controlling / Admin
            Only)
          </label>
          <select
            id="corporate-group-select"
            name="companyId"
            aria-label="Corporate Group (Accounting & Controlling)"
            value={selectedCompanyGroupId}
            onChange={(e) => setSelectedCompanyGroupId(e.target.value)}
            className="w-full px-3 py-2 text-sm bg-amber-50/40 dark:bg-amber-950/20 border border-amber-300 dark:border-amber-800/70 rounded-lg focus:ring-2 focus:ring-amber-500 outline-none"
          >
            <option value="">— Auto-assign / Unlinked Corporate Group —</option>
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
  );
}
