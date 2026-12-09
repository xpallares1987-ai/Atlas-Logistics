/**
 * @file i18n.ts
 * @description Zero-dependency bilingual (EN/ES) translation dictionary and hook
 * for `@atlas/dashboard`, synchronized with Atlas host locale preferences.
 * @module @atlas/dashboard/i18n
 */

import { useEffect, useState } from "react";

export type DashboardLocale = "en" | "es";

const DASHBOARD_TRANSLATIONS = {
  en: {
    activeShipmentsTitle: "Active Shipments",
    activeShipmentsDelta: "+2 since yesterday",
    pendingQuotesTitle: "Pending Quotes",
    pendingQuotesNote: "Requires attention",
    exceptionsTitle: "Exceptions",
    exceptionsSample: "Customs hold on HBL-1029",
  },
  es: {
    activeShipmentsTitle: "Embarques Activos",
    activeShipmentsDelta: "+2 desde ayer",
    pendingQuotesTitle: "Cotizaciones Pendientes",
    pendingQuotesNote: "Requiere atención",
    exceptionsTitle: "Excepciones",
    exceptionsSample: "Retención aduanera en HBL-1029",
  },
} as const satisfies Record<DashboardLocale, Record<string, string>>;

export type DashboardTranslationKey =
  keyof (typeof DASHBOARD_TRANSLATIONS)["en"];

function resolveLocale(): DashboardLocale {
  try {
    if (typeof globalThis.localStorage !== "undefined") {
      const raw =
        globalThis.localStorage.getItem("i18nextLng") ||
        globalThis.localStorage.getItem("app_lang");
      if (raw?.toLowerCase().startsWith("es")) return "es";
      if (raw?.toLowerCase().startsWith("en")) return "en";
    }
    if (typeof globalThis.navigator !== "undefined") {
      if (globalThis.navigator.language?.toLowerCase().startsWith("es")) {
        return "es";
      }
    }
  } catch {
    // Fallback to English in restricted contexts
  }
  return "en";
}

export function useTranslation() {
  const [locale, setLocale] = useState<DashboardLocale>(resolveLocale);

  useEffect(() => {
    const sync = () => setLocale(resolveLocale());
    window.addEventListener("atlas:locale-change", sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("atlas:locale-change", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const t = (key: DashboardTranslationKey): string =>
    DASHBOARD_TRANSLATIONS[locale]?.[key] ?? DASHBOARD_TRANSLATIONS.en[key];

  return { t, locale };
}
