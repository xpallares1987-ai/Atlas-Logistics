/**
 * @file useUiFeedbackStore.ts
 * @description Global Zustand store providing accessible non-blocking toast notifications and promise-based confirmation dialogs to replace native browser alert/confirm calls.
 * @module Frontend/Store/UiFeedback
 */

import { create } from "zustand";
import { useAppStore } from "./useAppStore";

export type UiToastVariant = "info" | "success" | "warning" | "error";

export interface UiToastItem {
  id: string;
  title?: string;
  message: string;
  variant: UiToastVariant;
  createdAt: number;
}

export interface UiConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "primary" | "danger" | "warning";
}

interface PendingConfirmRequest extends UiConfirmOptions {
  id: string;
  resolve: (accepted: boolean) => void;
}

interface UiFeedbackState {
  toasts: UiToastItem[];
  activeConfirm: PendingConfirmRequest | null;
  confirmQueue: PendingConfirmRequest[];
  pushToast: (
    message: string,
    variant?: UiToastVariant,
    title?: string,
  ) => string;
  dismissToast: (id: string) => void;
  clearToasts: () => void;
  openConfirm: (options: UiConfirmOptions) => Promise<boolean>;
  resolveConfirm: (accepted: boolean) => void;
}

const DEFAULT_TITLES: Record<UiToastVariant, string> = {
  info: "Information",
  success: "Success",
  warning: "Warning",
  error: "Error",
};

const MAX_VISIBLE_TOASTS = 5;

function createFeedbackId(prefix: string): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export const useUiFeedbackStore = create<UiFeedbackState>((set, get) => ({
  toasts: [],
  activeConfirm: null,
  confirmQueue: [],

  pushToast: (message, variant = "info", title) => {
    const id = createFeedbackId("toast");
    const toast: UiToastItem = {
      id,
      title,
      message,
      variant,
      createdAt: Date.now(),
    };

    set((state) => ({
      toasts: [...state.toasts.slice(-(MAX_VISIBLE_TOASTS - 1)), toast],
    }));

    useAppStore.getState().addNotification({
      id,
      title: title || DEFAULT_TITLES[variant],
      message,
      type: variant,
      timestamp: new Date().toISOString(),
      read: false,
    });

    return id;
  },

  dismissToast: (id) =>
    set((state) => ({
      toasts: state.toasts.filter((item) => item.id !== id),
    })),

  clearToasts: () => set({ toasts: [] }),

  openConfirm: (options) =>
    new Promise<boolean>((resolve) => {
      const request: PendingConfirmRequest = {
        id: createFeedbackId("confirm"),
        ...options,
        resolve,
      };
      const current = get().activeConfirm;
      if (!current) {
        set({ activeConfirm: request });
      } else {
        set((state) => ({ confirmQueue: [...state.confirmQueue, request] }));
      }
    }),

  resolveConfirm: (accepted) => {
    const { activeConfirm, confirmQueue } = get();
    if (!activeConfirm) return;
    const [nextConfirm, ...remainingQueue] = confirmQueue;
    set({
      activeConfirm: nextConfirm ?? null,
      confirmQueue: remainingQueue,
    });
    activeConfirm.resolve(accepted);
  },
}));

/**
 * Imperative non-blocking notification helpers suitable for hooks, services, and event handlers.
 */
export const notify = {
  info: (message: string, title?: string): string =>
    useUiFeedbackStore.getState().pushToast(message, "info", title),
  success: (message: string, title?: string): string =>
    useUiFeedbackStore.getState().pushToast(message, "success", title),
  warning: (message: string, title?: string): string =>
    useUiFeedbackStore.getState().pushToast(message, "warning", title),
  error: (message: string, title?: string): string =>
    useUiFeedbackStore.getState().pushToast(message, "error", title),
};

/**
 * Imperative promise-based replacement for window.confirm() backed by an accessible modal dialog.
 */
export function requestConfirm(options: UiConfirmOptions): Promise<boolean> {
  return useUiFeedbackStore.getState().openConfirm(options);
}
