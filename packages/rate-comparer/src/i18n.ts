/**
 * @file i18n.ts
 * @description Shared react-i18next initialization and typed shell/error dictionary
 * helper for `@atlas/rate-comparer`, aligning with host language settings.
 * @module @atlas/rate-comparer/i18n
 */

import i18n from "i18next";
import { initReactI18next, useTranslation } from "react-i18next";
import { LOCALES } from "./locale";

const EXTRA_KEYS = {
  en: {
    main_menu: "Main Menu",
    settings: "Settings",
    ai_error_title: "AI Analysis Interrupted",
    component_error_title: "Component Error",
    ai_error_desc:
      "The AI engine encountered an issue while processing these rates. This is usually due to API limits or network instability.",
    generic_error_desc: "An unexpected error occurred in this section.",
    restart_section: "Restart Section",
  },
  es: {
    main_menu: "Menú Principal",
    settings: "Configuración",
    ai_error_title: "Análisis IA Interrumpido",
    component_error_title: "Error de Componente",
    ai_error_desc:
      "El motor IA encontró un problema al procesar estas tarifas por límites de API o inestabilidad de red.",
    generic_error_desc: "Ocurrió un error inesperado en esta sección.",
    restart_section: "Reiniciar Sección",
  },
};

const resources = {
  en: {
    translation: {
      ...LOCALES.en,
      ...EXTRA_KEYS.en,
      market_rates: "Market Rates",
      analytics: "Analytics",
      freight_comparer: "Freight Comparer",
    },
  },
  es: {
    translation: {
      ...LOCALES.es,
      ...EXTRA_KEYS.es,
      market_rates: "Tarifas de Mercado",
      analytics: "Analíticas",
      freight_comparer: "Comparador de Fletes",
    },
  },
};

if (!i18n.isInitialized) {
  const initialLng =
    typeof globalThis.localStorage !== "undefined"
      ? globalThis.localStorage.getItem("i18nextLng") ||
        globalThis.localStorage.getItem("app_lang") ||
        "en"
      : "en";

  i18n.use(initReactI18next).init({
    resources,
    lng: initialLng.startsWith("es") ? "es" : "en",
    fallbackLng: "en",
    interpolation: { escapeValue: false },
  });
}

export function getRateFallbackTranslation(
  key: keyof (typeof EXTRA_KEYS)["en"],
): string {
  const lang = i18n.language?.startsWith("es") ? "es" : "en";
  return EXTRA_KEYS[lang][key] ?? EXTRA_KEYS.en[key];
}

export { useTranslation };
export default i18n;
