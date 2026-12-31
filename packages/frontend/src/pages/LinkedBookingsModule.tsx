/**
 * @file LinkedBookingsModule.tsx
 * @description Read-only list of the bookings linked to the caller's shipment
 * files, for external file parties (carrier, forwarder, trader, customs broker,
 * supplier). The API already limits the list to the caller's own bookings and
 * the bookings tied to their files; this screen never offers write actions.
 * @module @atlas/frontend/pages
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import { useTranslation } from "react-i18next";
import { useApiQuery } from "../hooks/useApiQuery";

interface LinkedBookingRow {
  id: string;
  referenceNumber: string | null;
  origin: string | null;
  destination: string | null;
  status: string | null;
}

export default function LinkedBookingsModule() {
  const { t } = useTranslation();
  const { data, isLoading, isError } = useApiQuery<LinkedBookingRow[]>(
    ["/api/bookings", "file-parties"],
    "/bookings",
  );

  const rows = Array.isArray(data) ? data : [];

  return (
    <div className="min-h-screen bg-slate-950 p-6 text-slate-100">
      <div className="mx-auto max-w-4xl space-y-4 rounded border border-slate-800 bg-slate-900 p-6">
        <h1 className="text-2xl font-black text-white">
          {t("linkedBookings.title")}
        </h1>
        <p className="text-sm text-slate-400">{t("linkedBookings.readOnly")}</p>

        {isLoading && (
          <p className="text-sm text-slate-300">
            {t("linkedBookings.loading")}
          </p>
        )}
        {isError && (
          <p className="text-sm text-red-300">{t("linkedBookings.error")}</p>
        )}
        {!isLoading && !isError && rows.length === 0 && (
          <p className="text-sm text-slate-300">{t("linkedBookings.empty")}</p>
        )}

        {rows.length > 0 && (
          <table className="w-full text-left text-sm">
            <thead className="text-slate-400">
              <tr>
                <th className="py-2">{t("linkedBookings.reference")}</th>
                <th className="py-2">{t("linkedBookings.origin")}</th>
                <th className="py-2">{t("linkedBookings.destination")}</th>
                <th className="py-2">{t("linkedBookings.status")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-t border-slate-800">
                  <td className="py-2 font-mono">
                    {row.referenceNumber ?? row.id}
                  </td>
                  <td className="py-2">{row.origin ?? "—"}</td>
                  <td className="py-2">{row.destination ?? "—"}</td>
                  <td className="py-2">{row.status ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
