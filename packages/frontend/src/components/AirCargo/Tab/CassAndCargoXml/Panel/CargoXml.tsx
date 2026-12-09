/**
 * @file CargoXml.tsx
 * @description IATA Cargo-XML XFWB v3.0 generator form and W3C payload inspector.
 * @module @atlas/frontend/components/AirCargo/Tab/CassAndCargoXml/Panel/CargoXml
 */

import React from "react";
import { FileText, Send, FileCode2, Check, Copy } from "lucide-react";

export interface CargoXmlPanelProps {
  xmlAwb: string;
  setXmlAwb: (val: string) => void;
  xmlOrigin: string;
  setXmlOrigin: (val: string) => void;
  xmlDest: string;
  setXmlDest: (val: string) => void;
  xmlPieces: number;
  setXmlPieces: (val: number) => void;
  xmlGrossKg: number;
  setXmlGrossKg: (val: number) => void;
  xmlVolumeCbm: number;
  setXmlVolumeCbm: (val: number) => void;
  xmlFlightNum: string;
  setXmlFlightNum: (val: string) => void;
  xmlGoods: string;
  setXmlGoods: (val: string) => void;
  volumetricWeightKg: number;
  chargeableWeightKg: number;
  isGeneratingXml: boolean;
  generatedXml: string;
  copiedHash: string | null;
  onGenerateXml: (e: React.FormEvent) => void;
  onCopyXml: (text: string, id: string) => void;
}

export function CargoXmlGatewayView({
  xmlAwb,
  setXmlAwb,
  xmlOrigin,
  setXmlOrigin,
  xmlDest,
  setXmlDest,
  xmlPieces,
  setXmlPieces,
  xmlGrossKg,
  setXmlGrossKg,
  xmlVolumeCbm,
  setXmlVolumeCbm,
  xmlFlightNum,
  setXmlFlightNum,
  xmlGoods,
  setXmlGoods,
  volumetricWeightKg,
  chargeableWeightKg,
  isGeneratingXml,
  generatedXml,
  copiedHash,
  onGenerateXml,
  onCopyXml,
}: CargoXmlPanelProps) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      {/* XML Form (5 cols) */}
      <div className="lg:col-span-5 space-y-4">
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-sm space-y-4">
          <h3 className="text-sm font-semibold text-white uppercase tracking-wider flex items-center gap-2">
            <FileCode2 className="w-4 h-4 text-sky-400" />
            Synthesize IATA Cargo-XML XFWB v3.0
          </h3>
          <p className="text-xs text-slate-400">
            Produces W3C-compliant XML messages according to IATA Resolution
            670, with Modulo-7 check digit validation and TACT volumetric
            calculation.
          </p>

          <form onSubmit={onGenerateXml} className="space-y-3 text-xs">
            <div>
              <label className="block text-slate-300 font-medium mb-1">
                Master AWB Number (PPP-NNNNNNNC)
              </label>
              <input
                type="text"
                required
                placeholder="074-88192031"
                value={xmlAwb}
                onChange={(e) => setXmlAwb(e.target.value)}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-200 font-mono"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-300 font-medium mb-1">
                  Origin Airport
                </label>
                <input
                  type="text"
                  required
                  placeholder="MAD"
                  value={xmlOrigin}
                  onChange={(e) => setXmlOrigin(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-200 font-mono"
                />
              </div>

              <div>
                <label className="block text-slate-300 font-medium mb-1">
                  Dest Airport
                </label>
                <input
                  type="text"
                  required
                  placeholder="JFK"
                  value={xmlDest}
                  onChange={(e) => setXmlDest(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-200 font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-slate-300 font-medium mb-1">
                  Pieces
                </label>
                <input
                  type="number"
                  required
                  value={xmlPieces}
                  onChange={(e) => setXmlPieces(parseInt(e.target.value, 10))}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-200 font-mono"
                />
              </div>

              <div>
                <label className="block text-slate-300 font-medium mb-1">
                  Gross (kg)
                </label>
                <input
                  type="number"
                  required
                  value={xmlGrossKg}
                  onChange={(e) => setXmlGrossKg(parseFloat(e.target.value))}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-200 font-mono"
                />
              </div>

              <div>
                <label className="block text-slate-300 font-medium mb-1">
                  Volume (m³)
                </label>
                <input
                  type="number"
                  step="0.1"
                  required
                  value={xmlVolumeCbm}
                  onChange={(e) => setXmlVolumeCbm(parseFloat(e.target.value))}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-200 font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-300 font-medium mb-1">
                  Flight Number
                </label>
                <input
                  type="text"
                  required
                  placeholder="IB6251"
                  value={xmlFlightNum}
                  onChange={(e) => setXmlFlightNum(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-200 font-mono"
                />
              </div>

              <div>
                <label className="block text-slate-300 font-medium mb-1">
                  Nature of Goods
                </label>
                <input
                  type="text"
                  required
                  value={xmlGoods}
                  onChange={(e) => setXmlGoods(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-200"
                />
              </div>
            </div>

            <div className="p-3 bg-slate-950/60 border border-slate-800 rounded-lg text-[11px] space-y-1">
              <div className="flex justify-between text-slate-400">
                <span>TACT Volumetric Mass:</span>
                <span className="text-slate-200 font-mono">
                  {volumetricWeightKg.toFixed(2)} kg
                </span>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>Chargeable Basis:</span>
                <span className="text-sky-400 font-bold font-mono">
                  {chargeableWeightKg.toFixed(2)} kg
                </span>
              </div>
            </div>

            <button
              type="submit"
              disabled={isGeneratingXml}
              className="w-full py-2.5 bg-sky-600 hover:bg-sky-500 text-white rounded-lg font-bold transition flex items-center justify-center gap-2 shadow-md shadow-sky-500/20 disabled:opacity-50"
            >
              <Send
                className={`w-3.5 h-3.5 ${isGeneratingXml ? "animate-spin" : ""}`}
              />
              {isGeneratingXml
                ? "Synthesizing XML..."
                : "Generate XFWB v3.0 XML"}
            </button>
          </form>
        </div>
      </div>

      {/* XML Inspector (7 cols) */}
      <div className="lg:col-span-7 space-y-4">
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-sm space-y-3">
          <div className="flex items-center justify-between pb-3 border-b border-slate-800">
            <h3 className="text-sm font-semibold text-white uppercase tracking-wider flex items-center gap-2">
              <FileText className="w-4 h-4 text-sky-400" />
              Cargo-XML Payload Inspector
            </h3>
            {generatedXml && (
              <button
                onClick={() => onCopyXml(generatedXml, "xml")}
                className="flex items-center gap-1 px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded text-xs transition"
              >
                {copiedHash === "xml" ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                Copy XML
              </button>
            )}
          </div>

          {generatedXml ? (
            <pre className="p-4 bg-slate-950 rounded-lg border border-slate-800 text-xs font-mono text-sky-300 overflow-x-auto max-h-[500px]">
              {generatedXml}
            </pre>
          ) : (
            <div className="p-16 text-center text-slate-500 text-xs">
              <FileCode2 className="w-8 h-8 mx-auto mb-2 text-slate-600" />
              Click "Generate XFWB v3.0 XML" on the left to preview the W3C XML
              payload.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
