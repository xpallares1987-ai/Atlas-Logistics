/**
 * @file Resolve.tsx
 * @description Accessible modal dialog for in-situ operational exception resolution and workflow restoration.
 * @module @atlas/frontend/components/ExceptionCenter/Modal
 */

import React from "react";
import { CheckCircle2, RefreshCw } from "lucide-react";
import { ResolutionJustificationSelect } from "../../common/ResolutionJustificationSelect";

export interface ResolveExceptionTarget {
  exceptionId: string;
  shipmentId: string;
  severity: string;
  title: string;
  description: string;
}

interface ResolveExceptionModalProps {
  exception: ResolveExceptionTarget;
  resolutionNote: string;
  onResolutionNoteChange: (note: string) => void;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (event: React.FormEvent) => void;
}

export function ResolveExceptionModal({
  exception,
  resolutionNote,
  onResolutionNoteChange,
  submitting,
  onClose,
  onSubmit,
}: ResolveExceptionModalProps) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="resolve-exception-modal-title"
        className="w-full max-w-lg rounded-2xl bg-slate-900 border border-slate-700 p-6 shadow-2xl space-y-4"
      >
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <CheckCircle2
              className="w-5 h-5 text-indigo-400"
              aria-hidden="true"
            />
            <h3
              id="resolve-exception-modal-title"
              className="text-base font-bold text-white"
            >
              Resolve Operational Exception
            </h3>
          </div>
          <button
            type="button"
            aria-label="Close modal"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-200 text-sm font-bold px-2 py-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
          >
            ✕
          </button>
        </div>

        {/* Step 1: Explain */}
        <div className="p-3.5 rounded-xl bg-indigo-950/40 border border-indigo-500/30 text-xs space-y-1">
          <div className="text-[10px] font-bold uppercase tracking-wider text-indigo-400">
            1. Context &amp; Gating Impact
          </div>
          <p className="font-semibold text-slate-200">{exception.title}</p>
          <p className="text-slate-400">{exception.description}</p>
          <div className="pt-1 text-[11px] text-slate-500 font-mono">
            Target Shipment: {exception.shipmentId} • Severity:{" "}
            {exception.severity}
          </div>
        </div>

        {/* Step 2: Decide & Act */}
        <form onSubmit={onSubmit} className="space-y-4">
          <ResolutionJustificationSelect
            id="resolve-justification"
            value={resolutionNote}
            onChange={onResolutionNoteChange}
          />

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 text-xs font-bold rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white flex items-center gap-1.5 shadow-md shadow-indigo-600/30 transition disabled:opacity-50"
            >
              {submitting ? (
                <>
                  <RefreshCw
                    className="w-3.5 h-3.5 animate-spin"
                    aria-hidden="true"
                  />{" "}
                  Committing...
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                  Confirm &amp; Restore
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
