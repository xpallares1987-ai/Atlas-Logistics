/**
 * @file AddressCard.tsx
 * @description Directory card displaying entity metadata, geolocation verification, corporate group linkage, contacts, and B/L actions.
 * @module @atlas/frontend/components/Addresses
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

import {
  Building2,
  MapPin,
  Phone,
  Mail,
  FileText,
  Edit,
  Trash2,
  Truck,
  Star,
  Check,
  ExternalLink,
  AlertCircle,
} from "lucide-react";
import { Button } from "@atlas/ui";
import { TYPE_CONFIG } from "./config";
import type {
  AddressContact,
  AddressRecord,
  CorporateGroupRecord,
} from "./types";

export interface AddressCardProps {
  item: AddressRecord;
  hasCorporateGroupAccess: boolean;
  showCorporateGroupsPanel: boolean;
  corporateGroups: CorporateGroupRecord[];
  onLinkCorporateGroup: (addressId: string, groupId: string) => void;
  onPreviewBl: (address: AddressRecord) => void;
  onOpenDrayage: (addressId: string) => void;
  onEdit: (address: AddressRecord) => void;
  onDelete: (addressId: string, companyName: string) => void;
}

export function AddressCard({
  item,
  hasCorporateGroupAccess,
  showCorporateGroupsPanel,
  corporateGroups,
  onLinkCorporateGroup,
  onPreviewBl,
  onOpenDrayage,
  onEdit,
  onDelete,
}: AddressCardProps) {
  const config = TYPE_CONFIG[item.addressType] || {
    label: item.addressType,
    icon: Building2,
    badgeClass: "bg-slate-100 text-slate-700 border-slate-200",
  };
  const IconComponent = config.icon;
  const contacts = item.contacts || [];
  const primaryContact =
    contacts.find((c: AddressContact) => c.isPrimary) || contacts[0];

  return (
    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs hover:shadow-md transition-shadow flex flex-col justify-between overflow-hidden content-visibility-auto">
      <div className="p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border ${config.badgeClass}`}
          >
            <IconComponent className="w-3.5 h-3.5" />
            <span>{config.label}</span>
          </span>

          {item.unLocode && (
            <span className="font-mono text-xs font-semibold px-2 py-0.5 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded border border-slate-200 dark:border-slate-700">
              {item.unLocode}
            </span>
          )}
        </div>

        <div>
          <h3 className="font-bold text-slate-900 dark:text-slate-100 text-base leading-snug">
            {item.companyName}
          </h3>
          {item.tradeName && (
            <p className="text-xs text-indigo-600 dark:text-indigo-400 font-medium">
              {item.tradeName}
            </p>
          )}
          {item.taxId && (
            <p className="text-xs text-slate-500 font-mono mt-0.5">
              CIF / Tax ID:{" "}
              <strong className="text-slate-700 dark:text-slate-300">
                {item.taxId}
              </strong>
            </p>
          )}
        </div>

        <div className="text-xs text-slate-600 dark:text-slate-400 bg-slate-50 dark:bg-slate-800/50 p-2.5 rounded-lg border border-slate-100 dark:border-slate-800 space-y-2">
          <div className="flex items-start gap-2">
            <MapPin className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
            <div>
              <div>{item.street1}</div>
              {item.street2 && <div>{item.street2}</div>}
              <div className="font-medium text-slate-800 dark:text-slate-200">
                {item.zipCode} {item.city}
                {item.federalState ? `, ${item.federalState}` : ""},{" "}
                {item.country}
              </div>
            </div>
          </div>

          <div className="pt-1.5 border-t border-slate-200/60 dark:border-slate-700/60 flex items-center justify-between text-[11px]">
            {item.verificationStatus === "VERIFIED" ? (
              <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-medium">
                <Check className="w-3.5 h-3.5" />
                <span>
                  {item.verificationProvider === "GOOGLE_MAPS"
                    ? "Google Maps"
                    : "OpenStreetMap"}
                </span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400 font-medium">
                <AlertCircle className="w-3.5 h-3.5" />
                <span>Manual</span>
              </span>
            )}

            {item.lat && item.lon ? (
              <a
                href={`https://www.google.com/maps/search/?api=1&query=${item.lat},${item.lon}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 hover:underline font-mono"
                title={`Lat: ${item.lat}, Lon: ${item.lon}`}
              >
                <span>
                  {Number(item.lat).toFixed(3)}, {Number(item.lon).toFixed(3)}
                </span>
                <ExternalLink className="w-3 h-3" />
              </a>
            ) : (
              <span className="text-slate-400 italic">Sin coords</span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap gap-1 text-[10px]">
          {item.isDefaultShipper && (
            <span className="px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 font-medium">
              Shipper Habitual
            </span>
          )}
          {item.isDefaultConsignee && (
            <span className="px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 font-medium">
              Consignee Habitual
            </span>
          )}
          {item.isDefaultNotify && (
            <span className="px-2 py-0.5 rounded bg-purple-50 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-800 font-medium">
              Notify Habitual
            </span>
          )}
        </div>

        {hasCorporateGroupAccess && showCorporateGroupsPanel && (
          <div className="pt-2 border-t border-amber-200/70 dark:border-amber-900/50 flex items-center justify-between gap-2 text-xs">
            <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-400 shrink-0">
              Corporate Group:
            </span>
            <select
              aria-label={`Corporate Group for ${item.companyName}`}
              value={item.companyId || ""}
              onChange={(e) => onLinkCorporateGroup(item.id, e.target.value)}
              className="flex-1 min-w-0 px-2 py-1 text-xs rounded border border-amber-300 dark:border-amber-800 bg-amber-50/50 dark:bg-slate-900 text-slate-800 dark:text-slate-200 outline-none"
            >
              {corporateGroups.map((grp) => (
                <option key={grp.id} value={grp.id}>
                  {grp.name} ({grp.groupCode || grp.id})
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span className="font-semibold uppercase text-[10px] tracking-wider">
              Contactos ({contacts.length})
            </span>
            {primaryContact && (
              <span className="text-[10px] text-indigo-600 dark:text-indigo-400 flex items-center gap-1 font-medium">
                <Star className="w-3 h-3 fill-indigo-600 dark:fill-indigo-400" />
                <span>{primaryContact.fullName}</span>
              </span>
            )}
          </div>

          {primaryContact && (
            <div className="text-xs text-slate-600 dark:text-slate-400 space-y-0.5">
              <div className="flex items-center gap-1.5 truncate">
                <Mail className="w-3 h-3 text-slate-400 shrink-0" />
                <span className="truncate">{primaryContact.email}</span>
              </div>
              {primaryContact.phone && (
                <div className="flex items-center gap-1.5">
                  <Phone className="w-3 h-3 text-slate-400 shrink-0" />
                  <span>{primaryContact.phone}</span>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="p-3 bg-slate-50 dark:bg-slate-800/60 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onPreviewBl(item)}
            className="text-xs flex items-center gap-1 h-8 text-indigo-600 dark:text-indigo-400 hover:text-indigo-700"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Ver B/L</span>
          </Button>

          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onOpenDrayage(item.id)}
            className="text-xs flex items-center gap-1 h-8 text-emerald-600 dark:text-emerald-400 hover:text-emerald-700 border-emerald-200 dark:border-emerald-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
          >
            <Truck className="w-3.5 h-3.5" />
            <span>Acarreo</span>
          </Button>
        </div>

        <div className="flex items-center gap-1">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => onEdit(item)}
            className="text-xs h-8 px-2 text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
            aria-label={`Editar dirección de ${item.companyName}`}
          >
            <Edit className="w-3.5 h-3.5 mr-1" />
            <span>Editar</span>
          </Button>

          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => onDelete(item.id, item.companyName)}
            className="text-xs h-8 px-2 text-rose-500 hover:text-rose-700 hover:bg-rose-50 dark:hover:bg-rose-950/40"
            aria-label={`Eliminar dirección de ${item.companyName}`}
          >
            <Trash2 className="w-3.5 h-3.5" />
          </Button>
        </div>
      </div>
    </div>
  );
}
