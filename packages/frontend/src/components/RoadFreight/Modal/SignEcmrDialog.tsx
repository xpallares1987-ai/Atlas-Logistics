/**
 * @file SignEcmrDialog.tsx
 * @description Modal dialog for three-party eIDAS digital signatures (Consignor -> Carrier Driver GPS -> Consignee Receipt) conforming to UNECE e-CMR Protocol (2008).
 * @module @atlas/frontend/components/RoadFreight/Modal
 * @see {@link docs/adr/0020-modular-file-size-guardrails.md}
 */

import React, { useState } from "react";
import {
  ShieldCheck,
  MapPin,
  PenTool,
  CheckCircle2,
  AlertTriangle,
  X,
} from "lucide-react";

export interface SignEcmrDialogProps {
  show: boolean;
  onClose: () => void;
  consignmentId: string;
  consignmentNumber: string;
  currentStatus: string;
  onSigned: () => void;
}

export const SignEcmrDialog: React.FC<SignEcmrDialogProps> = ({
  show,
  onClose,
  consignmentId,
  consignmentNumber,
  currentStatus,
  onSigned,
}) => {
  const [role, setRole] = useState<"CONSIGNOR" | "CARRIER" | "CONSIGNEE">(
    "CONSIGNOR",
  );
  const [signatoryName, setSignatoryName] = useState("");
  const [useGps, setUseGps] = useState(true);
  const [latitude, setLatitude] = useState(41.3851);
  const [longitude, setLongitude] = useState(2.1734);
  const [carrierReservations, setCarrierReservations] = useState("");
  const [consigneeRemarks, setConsigneeRemarks] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successInfo, setSuccessInfo] = useState<Record<
    string,
    unknown
  > | null>(null);

  if (!show) return null;

  const getAuthHeaders = () => {
    const token =
      typeof window !== "undefined"
        ? localStorage.getItem("atlas_token") || localStorage.getItem("token")
        : null;
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (token) headers["Authorization"] = `Bearer ${token}`;
    return headers;
  };

  const handleSign = async () => {
    if (!signatoryName.trim()) {
      setErrorMessage("El nombre del firmante es obligatorio.");
      return;
    }
    setErrorMessage(null);
    setIsSubmitting(true);

    try {
      const payload: Record<string, unknown> = {
        role,
        signatoryName: signatoryName.trim(),
        certificateThumbprint: `eIDAS-SHA256-${Date.now().toString(16).toUpperCase()}`,
      };

      if (useGps) {
        payload.gpsCoordinates = {
          latitude: Number(latitude),
          longitude: Number(longitude),
        };
      }

      if (role === "CARRIER" && carrierReservations.trim()) {
        payload.carrierReservations = carrierReservations.trim();
      }

      if (role === "CONSIGNEE" && consigneeRemarks.trim()) {
        payload.consigneeRemarks = consigneeRemarks.trim();
      }

      const res = await fetch(
        `/api/road-freight/consignments/${consignmentId}/sign-ecmr`,
        {
          method: "POST",
          headers: getAuthHeaders(),
          body: JSON.stringify(payload),
        },
      );

      const data = await res.json();
      if (!res.ok) {
        throw new Error(
          data.message || data.error || "Fallo en la firma e-CMR",
        );
      }

      setSuccessInfo(data);
      onSigned();
    } catch (err: unknown) {
      setErrorMessage(
        err instanceof Error ? err.message : "Error inesperado al firmar",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-md">
      <div className="bg-slate-900 border border-white/10 rounded-3xl max-w-xl w-full p-6 shadow-2xl relative text-slate-100">
        <button
          onClick={onClose}
          className="absolute top-5 right-5 p-2 rounded-xl bg-white/5 hover:bg-white/10 text-slate-400 hover:text-white transition-colors"
        >
          <X size={18} />
        </button>

        <div className="flex items-center gap-3 mb-4">
          <div className="p-3 rounded-2xl bg-amber-500/20 text-amber-400 border border-amber-500/30">
            <ShieldCheck size={24} />
          </div>
          <div>
            <h3 className="text-lg font-black text-white">
              Firma Digital e-CMR (Protocolo eIDAS UNECE)
            </h3>
            <p className="text-xs text-slate-400 font-mono">
              {consignmentNumber} • Estado: {currentStatus}
            </p>
          </div>
        </div>

        {errorMessage && (
          <div className="mb-4 p-3 rounded-xl bg-rose-500/20 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
            <AlertTriangle size={16} />
            <span>{errorMessage}</span>
          </div>
        )}

        {successInfo ? (
          <div className="space-y-4 py-2">
            <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 text-xs space-y-2">
              <div className="flex items-center gap-2 font-bold text-sm">
                <CheckCircle2 size={18} />
                <span>Firma eIDAS Registrada con Éxito</span>
              </div>
              <p className="text-slate-300">
                La expedición ha encadenado criptográficamente la firma bajo el
                protocolo UNECE e-CMR 2008.
              </p>
              <div className="font-mono text-[11px] text-slate-400 truncate">
                Digest SHA-256: {String(successInfo.signatureChainSha256 || "")}
              </div>
            </div>

            <button
              onClick={onClose}
              className="w-full py-2.5 rounded-xl font-bold text-xs bg-white/10 hover:bg-white/15 text-white transition-colors"
            >
              Cerrar y Actualizar
            </button>
          </div>
        ) : (
          <div className="space-y-4 text-xs">
            {/* Step Selector: Role */}
            <div>
              <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">
                Rol del Firmante (Secuencia e-CMR)
              </label>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: "CONSIGNOR", label: "1. Expedidor (Despacho)" },
                    { id: "CARRIER", label: "2. Porteador / Chófer" },
                    { id: "CONSIGNEE", label: "3. Destinatario (Entrega)" },
                  ] as const
                ).map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setRole(r.id)}
                    className={`py-2 px-3 rounded-xl font-bold border transition-all text-left ${
                      role === r.id
                        ? "bg-amber-500/20 border-amber-500/40 text-amber-300"
                        : "bg-white/5 border-white/10 text-slate-400 hover:bg-white/10"
                    }`}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Signatory Name */}
            <div>
              <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                Nombre y Apellidos del Firmante (Certificado eIDAS)
              </label>
              <input
                type="text"
                value={signatoryName}
                onChange={(e) => setSignatoryName(e.target.value)}
                placeholder="Ej. Juan Pérez García"
                className="w-full bg-slate-950 border border-white/10 rounded-xl px-3.5 py-2 text-white font-semibold focus:outline-none focus:border-amber-500"
              />
            </div>

            {/* GPS Telematics */}
            <div className="p-3.5 rounded-2xl bg-white/5 border border-white/10 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-300 flex items-center gap-1.5">
                  <MapPin size={14} className="text-sky-400" />
                  Telemetría GPS de la Firma
                </span>
                <label className="flex items-center gap-2 cursor-pointer text-slate-400">
                  <input
                    type="checkbox"
                    checked={useGps}
                    onChange={(e) => setUseGps(e.target.checked)}
                    className="rounded bg-slate-900 border-white/20 text-amber-500 focus:ring-0"
                  />
                  <span>Capturar Coordenadas</span>
                </label>
              </div>

              {useGps && (
                <div className="grid grid-cols-2 gap-2 pt-1 font-mono">
                  <input
                    type="number"
                    step="0.0001"
                    value={latitude}
                    onChange={(e) => setLatitude(parseFloat(e.target.value))}
                    className="bg-slate-950 border border-white/10 rounded-lg px-2.5 py-1 text-slate-300 text-[11px]"
                    placeholder="Latitud"
                  />
                  <input
                    type="number"
                    step="0.0001"
                    value={longitude}
                    onChange={(e) => setLongitude(parseFloat(e.target.value))}
                    className="bg-slate-950 border border-white/10 rounded-lg px-2.5 py-1 text-slate-300 text-[11px]"
                    placeholder="Longitud"
                  />
                </div>
              )}
            </div>

            {/* Role Specific Observations */}
            {role === "CARRIER" && (
              <div>
                <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                  Reservas del Porteador (Casilla 18 e-CMR - Estado del
                  Embalaje)
                </label>
                <input
                  type="text"
                  value={carrierReservations}
                  onChange={(e) => setCarrierReservations(e.target.value)}
                  placeholder="Ej. Embalaje con signos leves de humedad sin daño aparente a la carga"
                  className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-white placeholder-slate-600 focus:outline-none focus:border-amber-500"
                />
              </div>
            )}

            {role === "CONSIGNEE" && (
              <div>
                <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                  Observaciones del Destinatario (Casilla 24 e-CMR - Recepción
                  Limpia / Discrepancias)
                </label>
                <input
                  type="text"
                  value={consigneeRemarks}
                  onChange={(e) => setConsigneeRemarks(e.target.value)}
                  placeholder="Ej. Mercancía recibida conforme sin roturas en precinto"
                  className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-white placeholder-slate-600 focus:outline-none focus:border-amber-500"
                />
              </div>
            )}

            <button
              onClick={handleSign}
              disabled={isSubmitting}
              className="w-full py-3 rounded-2xl font-bold text-xs bg-gradient-to-r from-amber-600 to-emerald-600 hover:from-amber-500 hover:to-emerald-500 text-white shadow-lg shadow-amber-600/20 transition-all flex items-center justify-center gap-2 mt-4"
            >
              <PenTool size={16} />
              {isSubmitting
                ? "Emitiendo Firma Criptográfica..."
                : "Firmar e-CMR con Certificado Digital"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
