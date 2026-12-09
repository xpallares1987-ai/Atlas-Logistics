/**
 * @file Raise.tsx
 * @description Accessible modal dialog for logging new cross-shipment operational exceptions and blocking impediments.
 * @module @atlas/frontend/components/ExceptionCenter/Modal
 */

import React from "react";
import { AlertCircle, AlertTriangle, RefreshCw } from "lucide-react";

interface RaiseExceptionModalProps {
  shipmentId: string;
  onShipmentIdChange: (value: string) => void;
  category: string;
  onCategoryChange: (value: string) => void;
  severity: string;
  onSeverityChange: (value: string) => void;
  title: string;
  onTitleChange: (value: string) => void;
  description: string;
  onDescriptionChange: (value: string) => void;
  isBlocking: boolean;
  onIsBlockingChange: (value: boolean) => void;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (event: React.FormEvent) => void;
}

export function RaiseExceptionModal({
  shipmentId,
  onShipmentIdChange,
  category,
  onCategoryChange,
  severity,
  onSeverityChange,
  title,
  onTitleChange,
  description,
  onDescriptionChange,
  isBlocking,
  onIsBlockingChange,
  submitting,
  onClose,
  onSubmit,
}: RaiseExceptionModalProps) {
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
        aria-labelledby="raise-exception-modal-title"
        className="w-full max-w-lg rounded-2xl bg-slate-900 border border-slate-700 p-6 shadow-2xl space-y-4"
      >
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-5 h-5 text-rose-400" aria-hidden="true" />
            <h3
              id="raise-exception-modal-title"
              className="text-base font-bold text-white"
            >
              Raise Operational Exception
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

        <form onSubmit={onSubmit} className="space-y-3">
          <div>
            <label
              htmlFor="raise-target-shipment"
              className="block text-xs font-semibold text-slate-300 mb-1"
            >
              Target Shipment ID
            </label>
            <input
              id="raise-target-shipment"
              name="shipmentId"
              aria-label="Target Shipment ID"
              type="text"
              required
              value={shipmentId}
              onChange={(e) => onShipmentIdChange(e.target.value)}
              placeholder="E.g., SHP-TEST-001 or UUID"
              className="w-full p-2 text-xs rounded-lg bg-slate-800 border border-slate-700 text-slate-200 placeholder-slate-500 focus:outline-none focus:border-indigo-500 font-mono"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="raise-category"
                className="block text-xs font-semibold text-slate-300 mb-1"
              >
                Category
              </label>
              <select
                id="raise-category"
                name="category"
                aria-label="Category"
                value={category}
                onChange={(e) => onCategoryChange(e.target.value)}
                className="w-full p-2 text-xs rounded-lg bg-slate-800 border border-slate-700 text-slate-200 focus:outline-none focus:border-indigo-500"
              >
                <option value="CARRIER">CARRIER</option>
                <option value="DOCUMENTATION">DOCUMENTATION</option>
                <option value="CUSTOMS">CUSTOMS</option>
                <option value="EQUIPMENT">EQUIPMENT</option>
                <option value="OPERATIONAL">OPERATIONAL</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="raise-severity"
                className="block text-xs font-semibold text-slate-300 mb-1"
              >
                Severity
              </label>
              <select
                id="raise-severity"
                name="severity"
                aria-label="Severity"
                value={severity}
                onChange={(e) => onSeverityChange(e.target.value)}
                className="w-full p-2 text-xs rounded-lg bg-slate-800 border border-slate-700 text-slate-200 focus:outline-none focus:border-indigo-500"
              >
                <option value="LOW">LOW</option>
                <option value="MEDIUM">MEDIUM</option>
                <option value="HIGH">HIGH</option>
                <option value="CRITICAL">CRITICAL</option>
              </select>
            </div>
          </div>

          <div>
            <label
              htmlFor="raise-title"
              className="block text-xs font-semibold text-slate-300 mb-1"
            >
              Title
            </label>
            <input
              id="raise-title"
              name="title"
              aria-label="Title"
              type="text"
              required
              value={title}
              onChange={(e) => onTitleChange(e.target.value)}
              placeholder="E.g., Missing export customs release at terminal gate"
              className="w-full p-2 text-xs rounded-lg bg-slate-800 border border-slate-700 text-slate-200 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div>
            <label
              htmlFor="raise-description"
              className="block text-xs font-semibold text-slate-300 mb-1"
            >
              Description
            </label>
            <textarea
              id="raise-description"
              name="description"
              aria-label="Description"
              rows={3}
              value={description}
              onChange={(e) => onDescriptionChange(e.target.value)}
              placeholder="Operational details, affected milestone deadlines, contact person..."
              className="w-full p-2 text-xs rounded-lg bg-slate-800 border border-slate-700 text-slate-200 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div className="flex items-center gap-2 pt-1">
            <input
              id="blockingCheckCenter"
              name="isBlocking"
              type="checkbox"
              aria-label="Mark as Blocking Exception"
              checked={isBlocking}
              onChange={(e) => onIsBlockingChange(e.target.checked)}
              className="rounded bg-slate-800 border-slate-700 text-rose-500 focus:ring-0"
            />
            <label
              htmlFor="blockingCheckCenter"
              className="text-xs text-slate-300 font-semibold cursor-pointer"
            >
              Mark as Blocking (Directly halts task execution in the DAG)
            </label>
          </div>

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
              className="px-5 py-2 text-xs font-bold rounded-lg bg-rose-600 hover:bg-rose-500 text-white flex items-center gap-1.5 shadow-md shadow-rose-600/30 transition disabled:opacity-50"
            >
              {submitting ? (
                <>
                  <RefreshCw
                    className="w-3.5 h-3.5 animate-spin"
                    aria-hidden="true"
                  />{" "}
                  Emitting...
                </>
              ) : (
                <>
                  <AlertTriangle className="w-4 h-4" aria-hidden="true" />
                  Raise Exception
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
