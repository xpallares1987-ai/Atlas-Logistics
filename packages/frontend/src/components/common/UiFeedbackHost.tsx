/**
 * @file UiFeedbackHost.tsx
 * @description Global accessible Toast viewport and modal Confirmation Dialog replacing native browser alert/confirm prompts.
 * @module Frontend/Components/Common
 */

import React, { useEffect, useRef } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Info,
  X,
} from "lucide-react";
import {
  type UiToastVariant,
  useUiFeedbackStore,
} from "../../store/useUiFeedbackStore";

const TOAST_AUTO_DISMISS_MS = 5000;

const VARIANT_STYLES: Record<
  UiToastVariant,
  { container: string; icon: React.ReactNode }
> = {
  info: {
    container:
      "border-sky-500/40 bg-slate-900/95 text-slate-100 shadow-sky-950/50",
    icon: <Info className="h-4 w-4 text-sky-400 shrink-0" aria-hidden="true" />,
  },
  success: {
    container:
      "border-emerald-500/40 bg-slate-900/95 text-slate-100 shadow-emerald-950/50",
    icon: (
      <CheckCircle2
        className="h-4 w-4 text-emerald-400 shrink-0"
        aria-hidden="true"
      />
    ),
  },
  warning: {
    container:
      "border-amber-500/40 bg-slate-900/95 text-slate-100 shadow-amber-950/50",
    icon: (
      <AlertTriangle
        className="h-4 w-4 text-amber-400 shrink-0"
        aria-hidden="true"
      />
    ),
  },
  error: {
    container:
      "border-rose-500/40 bg-slate-900/95 text-slate-100 shadow-rose-950/50",
    icon: (
      <AlertCircle
        className="h-4 w-4 text-rose-400 shrink-0"
        aria-hidden="true"
      />
    ),
  },
};

export function UiFeedbackHost() {
  const toasts = useUiFeedbackStore((s) => s.toasts);
  const dismissToast = useUiFeedbackStore((s) => s.dismissToast);
  const activeConfirm = useUiFeedbackStore((s) => s.activeConfirm);
  const resolveConfirm = useUiFeedbackStore((s) => s.resolveConfirm);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);
  const confirmBtnRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (toasts.length === 0) return;
    const timers = toasts.map((toast) =>
      window.setTimeout(() => {
        dismissToast(toast.id);
      }, TOAST_AUTO_DISMISS_MS),
    );
    return () => {
      for (const timer of timers) {
        window.clearTimeout(timer);
      }
    };
  }, [toasts, dismissToast]);

  useEffect(() => {
    if (!activeConfirm) {
      if (
        previousFocusRef.current &&
        typeof previousFocusRef.current.focus === "function"
      ) {
        previousFocusRef.current.focus();
      }
      previousFocusRef.current = null;
      return;
    }

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    const focusTimer = window.setTimeout(() => {
      cancelBtnRef.current?.focus();
    }, 10);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        resolveConfirm(false);
        return;
      }

      if (event.key === "Tab" && dialogRef.current) {
        const focusables = [cancelBtnRef.current, confirmBtnRef.current].filter(
          (el): el is HTMLButtonElement => Boolean(el && !el.disabled),
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [activeConfirm, resolveConfirm]);

  const confirmToneClass =
    activeConfirm?.tone === "danger"
      ? "bg-rose-600 hover:bg-rose-500 focus-visible:ring-rose-400"
      : activeConfirm?.tone === "warning"
        ? "bg-amber-600 hover:bg-amber-500 focus-visible:ring-amber-400"
        : "bg-indigo-600 hover:bg-indigo-500 focus-visible:ring-indigo-400";

  return (
    <>
      <section
        aria-label="Application notifications"
        className="fixed bottom-4 right-4 z-[90] flex flex-col gap-2 max-w-sm w-full pointer-events-none px-4 sm:px-0"
      >
        {toasts.map((toast) => {
          const style = VARIANT_STYLES[toast.variant];
          const isUrgent =
            toast.variant === "error" || toast.variant === "warning";
          return (
            <div
              key={toast.id}
              role={isUrgent ? "alert" : "status"}
              aria-live={isUrgent ? "assertive" : "polite"}
              className={`pointer-events-auto flex items-start gap-3 rounded-xl border px-4 py-3 shadow-xl backdrop-blur-md transition-all ${style.container}`}
            >
              <div className="pt-0.5">{style.icon}</div>
              <div className="flex-1 min-w-0 text-xs leading-relaxed">
                {toast.title && (
                  <div className="font-semibold text-slate-100 mb-0.5">
                    {toast.title}
                  </div>
                )}
                <p className="text-slate-200 break-words whitespace-pre-line">
                  {toast.message}
                </p>
              </div>
              <button
                type="button"
                onClick={() => dismissToast(toast.id)}
                aria-label="Dismiss notification"
                className="text-slate-400 hover:text-slate-100 rounded p-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </section>

      {activeConfirm && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/75 backdrop-blur-xs p-4"
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              resolveConfirm(false);
            }
          }}
        >
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="ui-confirm-dialog-title"
            aria-describedby="ui-confirm-dialog-desc"
            className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl text-slate-100"
          >
            <h2
              id="ui-confirm-dialog-title"
              className="text-base font-semibold text-slate-100"
            >
              {activeConfirm.title}
            </h2>
            <p
              id="ui-confirm-dialog-desc"
              className="mt-2 text-sm text-slate-300 leading-relaxed whitespace-pre-line"
            >
              {activeConfirm.message}
            </p>
            <div className="mt-6 flex items-center justify-end gap-3">
              <button
                ref={cancelBtnRef}
                type="button"
                onClick={() => resolveConfirm(false)}
                className="rounded-lg border border-slate-600 bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
              >
                {activeConfirm.cancelLabel || "Cancel"}
              </button>
              <button
                ref={confirmBtnRef}
                type="button"
                onClick={() => resolveConfirm(true)}
                className={`rounded-lg px-4 py-2 text-xs font-semibold text-white focus-visible:outline-none focus-visible:ring-2 ${confirmToneClass}`}
              >
                {activeConfirm.confirmLabel || "Confirm"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
