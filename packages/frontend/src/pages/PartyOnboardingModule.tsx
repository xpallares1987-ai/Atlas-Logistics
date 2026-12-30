/**
 * @file PartyOnboardingModule.tsx
 * @description Landing for external companies (carrier, forwarder, trader,
 * customs broker, supplier) that have no shipment file yet. `/files` redirects
 * here when the company's file list is empty and no filter is applied.
 * @module @atlas/frontend/pages
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import { useAuth } from "../contexts/AuthContext";

export default function PartyOnboardingModule() {
  const { user } = useAuth();
  const company = user?.companyId ?? "";

  return (
    <div className="min-h-screen bg-slate-950 p-6 text-slate-100">
      <div className="mx-auto max-w-2xl space-y-4 rounded border border-slate-800 bg-slate-900 p-6">
        <h1 className="text-2xl font-black text-white">
          Bienvenido a Atlas Logistics
        </h1>
        <p className="text-sm text-slate-300">
          Tu empresa todavía no tiene expedientes de envío en la plataforma.
          Cuando un cliente, forwarder u operador te asigne un expediente,
          aparecerá en esta pantalla.
        </p>
        <p className="text-sm text-slate-400">
          Si necesitas dar de alta tu empresa para operar, contacta con el
          equipo de Atlas Logistics.{" "}
          {company
            ? "Indica el identificador de tu empresa al contactarnos."
            : ""}
        </p>
      </div>
    </div>
  );
}
