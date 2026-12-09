/**
 * @file Declarations.tsx
 * @description Multimodal dangerous goods declarations (IMO DGD, IATA DGD, EmS, Packing Cert) tab panel.
 * @module @atlas/frontend/components/DangerousGoods/Tab
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

import { Flame, Ship, Plane, Download } from "lucide-react";
import { Card, CardHeader, CardTitle, CardContent } from "../../ui/Card";
import { Button } from "../../ui/Button";
import type { DgShipmentRecord } from "../types";

export interface DeclarationsProps {
  shipments: DgShipmentRecord[];
  selectedShipment: DgShipmentRecord | null;
  isLoading: boolean;
  onSelectShipment: (shipment: DgShipmentRecord) => void;
}

export function Declarations({
  shipments,
  selectedShipment,
  isLoading,
  onSelectShipment,
}: DeclarationsProps) {
  if (isLoading) {
    return (
      <div className="p-6 text-xs text-slate-400">
        Cargando expedientes de mercancías peligrosas...
      </div>
    );
  }

  if (shipments.length === 0 || !selectedShipment) {
    return (
      <div className="p-6 rounded-xl border border-slate-800 bg-slate-900/40 text-xs text-slate-400 text-center">
        No hay declaraciones de mercancías peligrosas registradas.
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      <div className="lg:col-span-1 space-y-4">
        <h3 className="text-sm font-semibold text-slate-300">
          Expedientes de Mercancías Peligrosas
        </h3>
        <div className="space-y-3">
          {shipments.map((s) => (
            <div
              key={s.id}
              role="button"
              tabIndex={0}
              onClick={() => onSelectShipment(s)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelectShipment(s);
                }
              }}
              className={`p-4 rounded-xl border cursor-pointer transition-all ${
                selectedShipment.id === s.id
                  ? "bg-amber-500/10 border-amber-500/40 shadow-lg shadow-amber-500/5"
                  : "bg-slate-900/40 border-slate-800 hover:border-slate-700"
              }`}
            >
              <div className="flex justify-between items-start">
                <span className="font-bold text-sm text-slate-100">
                  {s.shipmentReference}
                </span>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-800 text-amber-300 border border-slate-700 font-mono">
                  {s.transportMode}
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-1 flex items-center gap-1.5">
                {s.transportMode === "AIR_CARGO" ? (
                  <Plane className="w-3.5 h-3.5 text-amber-400" />
                ) : (
                  <Ship className="w-3.5 h-3.5 text-amber-400" />
                )}
                {s.vesselOrFlightOrVehiclePlate}
              </p>
              <div className="mt-3 pt-3 border-t border-slate-800/80 flex justify-between text-xs text-slate-400">
                <span>
                  {s.totalPackages} bultos ({s.totalGrossMassKg} kg)
                </span>
                <span className="font-semibold text-emerald-400">
                  {s.segregationStatus}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="lg:col-span-2">
        <Card className="bg-slate-900/50 border-slate-800">
          <CardHeader className="pb-3 border-b border-slate-800">
            <div className="flex justify-between items-center">
              <CardTitle className="text-base text-slate-100 flex items-center gap-2">
                <Flame className="w-4 h-4 text-amber-400" />
                Expedición: {selectedShipment.shipmentReference} (
                {selectedShipment.transportMode})
              </CardTitle>
              <span className="text-xs px-2.5 py-1 rounded-md bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                {selectedShipment.status}
              </span>
            </div>
          </CardHeader>
          <CardContent className="p-5 space-y-5">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-xs">
              <div>
                <span className="text-slate-500 block">
                  Expedidor / Shipper
                </span>
                <span className="font-semibold text-slate-200">
                  {selectedShipment.shipperName}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">
                  Destinatario / Consignee
                </span>
                <span className="font-semibold text-slate-200">
                  {selectedShipment.consigneeName}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">
                  Contacto Emergencia 24h
                </span>
                <span className="font-semibold text-amber-400">
                  {selectedShipment.emergencyContactPhone}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Origen ➔ Destino</span>
                <span className="font-semibold text-slate-200">
                  {selectedShipment.originPortOrLocation} ➔{" "}
                  {selectedShipment.destinationPortOrLocation}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">
                  Transportista & Vehículo
                </span>
                <span className="font-semibold text-slate-200">
                  {selectedShipment.carrierName} (
                  {selectedShipment.vesselOrFlightOrVehiclePlate})
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Carga Total</span>
                <span className="font-semibold text-slate-200">
                  {selectedShipment.totalPackages} bultos /{" "}
                  {selectedShipment.totalGrossMassKg} kg
                </span>
              </div>
            </div>

            <div className="space-y-2">
              <h4 className="text-xs font-bold text-slate-300">
                Descarga de Documentación Oficial de Mercancías Peligrosas en
                PDF:
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <Button
                  onClick={() =>
                    window.open(
                      `/api/dangerous-goods/shipments/${selectedShipment.id}/dgd-pdf`,
                      "_blank",
                    )
                  }
                  className="bg-amber-600 hover:bg-amber-500 text-white text-xs flex items-center justify-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  Declaración Multimodal IMO DGD PDF
                </Button>
                <Button
                  onClick={() =>
                    window.open(
                      `/api/dangerous-goods/shipments/${selectedShipment.id}/iata-dgd-pdf`,
                      "_blank",
                    )
                  }
                  className="bg-rose-600 hover:bg-rose-500 text-white text-xs flex items-center justify-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  Declaración Aérea IATA Shipper&apos;s DGD PDF
                </Button>
                <Button
                  onClick={() =>
                    window.open(
                      `/api/dangerous-goods/shipments/${selectedShipment.id}/emergency-card-pdf`,
                      "_blank",
                    )
                  }
                  className="bg-slate-800 hover:bg-slate-700 text-white text-xs flex items-center justify-center gap-1.5 border border-slate-700"
                >
                  <Download className="w-3.5 h-3.5" />
                  Ficha de Emergencia EmS PDF
                </Button>
                <Button
                  onClick={() =>
                    window.open(
                      `/api/dangerous-goods/shipments/${selectedShipment.id}/packing-cert-pdf`,
                      "_blank",
                    )
                  }
                  className="bg-indigo-600 hover:bg-indigo-500 text-white text-xs flex items-center justify-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  Certificado de Estiba de Contenedor PDF
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
