/**
 * @file useDialogFocus.ts
 * @description Focus handling of a modal dialog or drawer: focuses the given control on open, traps Tab, closes on Escape and gives focus back on close.
 * @module @atlas/frontend/components/ShipmentFile/hooks/useDialogFocus
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { useEffect, useRef } from "react";
import { trapTarget } from "../lib/index";

const FOCUSABLE =
  "button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])";

export interface DialogFocusOptions {
  onClose: () => void;
  /** Id of the element focused on close when the opener no longer exists. */
  returnFocusId?: string;
  /** Another dialog is on top and owns the keyboard. */
  suspended?: boolean;
}

/**
 * `panelRef` goes on the dialog element and `initialRef` on the control that
 * takes focus when it opens.
 */
export function useDialogFocus<T extends HTMLElement>({
  onClose,
  returnFocusId,
  suspended = false,
}: DialogFocusOptions) {
  const panelRef = useRef<T>(null);
  const initialRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  const suspendedRef = useRef(suspended);
  useEffect(() => {
    onCloseRef.current = onClose;
    suspendedRef.current = suspended;
  }, [onClose, suspended]);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    initialRef.current?.focus();
    return () => {
      // An action can remove the button that opened the dialog.
      if (opener?.isConnected) opener.focus();
      else if (returnFocusId) document.getElementById(returnFocusId)?.focus();
    };
  }, [returnFocusId]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (suspendedRef.current) return;
      if (e.key === "Escape") {
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      const panel = panelRef.current;
      if (e.key !== "Tab" || !panel) return;
      const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE));
      const active = document.activeElement;
      const activeIndex =
        active instanceof HTMLElement ? items.indexOf(active) : -1;
      const target = trapTarget(items.length, activeIndex, e.shiftKey);
      if (target === null) return;
      e.preventDefault();
      items[target].focus();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  return { panelRef, initialRef };
}
