import { create } from "zustand";

export interface QuoteCartItem {
  id?: string;
  [key: string]: unknown;
}

export interface AppState {
  currency: string;
  language: string;
  quoteCart: QuoteCartItem[];
  setCurrency: (currency: string) => void;
  setLanguage: (language: string) => void;
  addToCart: (item: QuoteCartItem) => void;
}

export const useAppStore = create<AppState>((set) => ({
  currency: "USD",
  language: "es",
  quoteCart: [],
  setCurrency: (currency: string) => set({ currency }),
  setLanguage: (language: string) => set({ language }),
  addToCart: (item: QuoteCartItem) =>
    set((state: AppState) => ({ quoteCart: [...state.quoteCart, item] })),
}));
