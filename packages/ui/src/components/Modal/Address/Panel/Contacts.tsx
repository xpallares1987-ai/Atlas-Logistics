/**
 * @file Contacts.tsx
 * @description 1:N contact persons editor of the address modal: add, remove and
 * edit contacts with their role category, and flag the primary contact.
 * @module @atlas/ui/components/Modal/Address/Panel/Contacts
 * @see ../../Address.tsx
 */

import { User, Plus, Trash2 } from "lucide-react";
import { Button } from "../../../Button";
import { CONTACT_ROLES } from "../constants";
import type { ContactFormItem } from "../types";
import type { useAddressForm } from "../useAddressForm";

type AddressForm = ReturnType<typeof useAddressForm>;

export interface ContactsPanelProps {
  contacts: ContactFormItem[];
  handleAddContact: AddressForm["handleAddContact"];
  handleRemoveContact: AddressForm["handleRemoveContact"];
  handleUpdateContact: AddressForm["handleUpdateContact"];
}

export const ContactsPanel = ({
  contacts,
  handleAddContact,
  handleRemoveContact,
  handleUpdateContact,
}: ContactsPanelProps) => (
  <>
    {/* Individual Contacts (1:N) */}
    <div className="bg-slate-50 dark:bg-slate-800/40 p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-500">
          <User className="w-4 h-4 text-purple-500" />
          <span>
            Contactos Individuales en esta Dirección ({contacts.length})
          </span>
        </div>

        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={handleAddContact}
          className="text-xs flex items-center gap-1.5 h-8 text-indigo-600 dark:text-indigo-400"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Agregar Contacto</span>
        </Button>
      </div>

      <div className="space-y-3">
        {contacts.map((contact, idx) => (
          <div
            key={idx}
            className="p-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700/80 rounded-xl space-y-3 shadow-xs"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-slate-500 w-5">
                  #{idx + 1}
                </span>
                <label className="flex items-center gap-1.5 cursor-pointer text-xs text-slate-700 dark:text-slate-300">
                  <input
                    type="radio"
                    name="primaryContactGroup"
                    id={`contact-primary-${idx}`}
                    aria-label={`Contacto ${idx + 1} como principal`}
                    checked={contact.isPrimary}
                    onChange={() => handleUpdateContact(idx, "isPrimary", true)}
                    className="text-indigo-600 focus:ring-indigo-500"
                  />
                  <span className="font-medium">Contacto Principal</span>
                </label>
              </div>

              {contacts.length > 1 && (
                <button
                  type="button"
                  onClick={() => handleRemoveContact(idx)}
                  aria-label={`Eliminar contacto ${idx + 1}`}
                  className="text-rose-500 hover:text-rose-700 p-1 rounded hover:bg-rose-50 dark:hover:bg-rose-950/50"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label
                  htmlFor={`contact-name-${idx}`}
                  className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                >
                  Nombre y Apellidos *
                </label>
                <input
                  id={`contact-name-${idx}`}
                  name={`contactFullName_${idx}`}
                  aria-label={`Nombre del contacto ${idx + 1}`}
                  type="text"
                  placeholder="Ej: Marc Vila"
                  value={contact.fullName}
                  onChange={(e) =>
                    handleUpdateContact(idx, "fullName", e.target.value)
                  }
                  className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-md focus:ring-2 focus:ring-indigo-500 outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor={`contact-email-${idx}`}
                  className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                >
                  Correo Electrónico *
                </label>
                <input
                  id={`contact-email-${idx}`}
                  name={`contactEmail_${idx}`}
                  aria-label={`Email del contacto ${idx + 1}`}
                  type="email"
                  placeholder="m.vila@msc-agency.com"
                  value={contact.email}
                  onChange={(e) =>
                    handleUpdateContact(idx, "email", e.target.value)
                  }
                  className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-md focus:ring-2 focus:ring-indigo-500 outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor={`contact-role-${idx}`}
                  className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                >
                  Área / Rol
                </label>
                <select
                  id={`contact-role-${idx}`}
                  name={`contactRole_${idx}`}
                  aria-label={`Rol o departamento del contacto ${idx + 1}`}
                  value={contact.roleCategory}
                  onChange={(e) =>
                    handleUpdateContact(idx, "roleCategory", e.target.value)
                  }
                  className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-md focus:ring-2 focus:ring-indigo-500 outline-none"
                >
                  {CONTACT_ROLES.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label
                  htmlFor={`contact-phone-${idx}`}
                  className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                >
                  Teléfono Fijo
                </label>
                <input
                  id={`contact-phone-${idx}`}
                  name={`contactPhone_${idx}`}
                  aria-label={`Teléfono fijo del contacto ${idx + 1}`}
                  type="tel"
                  placeholder="+34 934 001 002"
                  value={contact.phone || ""}
                  onChange={(e) =>
                    handleUpdateContact(idx, "phone", e.target.value)
                  }
                  className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-md focus:ring-2 focus:ring-indigo-500 outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor={`contact-mobile-${idx}`}
                  className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                >
                  Móvil / Directo
                </label>
                <input
                  id={`contact-mobile-${idx}`}
                  name={`contactMobile_${idx}`}
                  aria-label={`Teléfono móvil del contacto ${idx + 1}`}
                  type="tel"
                  placeholder="+34 600 123 456"
                  value={contact.mobile || ""}
                  onChange={(e) =>
                    handleUpdateContact(idx, "mobile", e.target.value)
                  }
                  className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-md focus:ring-2 focus:ring-indigo-500 outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor={`contact-job-${idx}`}
                  className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                >
                  Cargo / Job Title
                </label>
                <input
                  id={`contact-job-${idx}`}
                  name={`contactJob_${idx}`}
                  aria-label={`Cargo o puesto del contacto ${idx + 1}`}
                  type="text"
                  placeholder="Head of Maritime Ops"
                  value={contact.jobTitle || ""}
                  onChange={(e) =>
                    handleUpdateContact(idx, "jobTitle", e.target.value)
                  }
                  className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-md focus:ring-2 focus:ring-indigo-500 outline-none"
                />
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  </>
);
