/**
 * @file i18n.ts
 * @description Freight-forwarding terms used by `@atlas/ui` components. The
 * i18next instance is a singleton shared with the host app, so this module
 * merges its keys into the existing resources instead of re-initializing:
 * an unconditional `init` here replaced the host's en/es/de/fr bundles and
 * reset the language on every page that imported the `@atlas/ui` barrel.
 * @module @atlas/ui/components/i18n
 * @see packages/rate-comparer/src/i18n.ts
 */
import i18n from "i18next";
import { initReactI18next } from "react-i18next";

// Spanish and English Freight Forwarding Terms
const resources = {
  en: {
    translation: {
      shipments: "Shipments",
      analytics: "Analytics",
      market_rates: "Market Rates",
      freight_comparer: "Freight Comparer",
      book_now: "Book Now",
      booked: "Booked",
      average_rate: "Average Rate",
      cheapest_route: "Cheapest Route",
      surcharge_avg: "Surcharge Avg %",
      surcharges: "Surcharges",
      total_net: "Total Net",
    },
  },
  es: {
    translation: {
      shipments: "Embarques",
      analytics: "Analíticas",
      market_rates: "Tarifas de Mercado",
      freight_comparer: "Comparador de Fletes",
      book_now: "Reservar Ahora",
      booked: "Reservado",
      average_rate: "Tarifa Promedio",
      cheapest_route: "Ruta Más Económica",
      surcharge_avg: "Promedio Recargos %",
      surcharges: "Recargos",
      total_net: "Total Neto",
    },
  },
};

/** Adds this package's keys without overwriting keys the host defines. */
function mergeUiBundles(): void {
  for (const [lng, bundle] of Object.entries(resources)) {
    i18n.addResourceBundle(lng, "translation", bundle.translation, true, false);
  }
}

if (i18n.isInitialized) {
  mergeUiBundles();
} else {
  // Standalone use (Storybook, tests): no host has initialized i18next yet.
  void i18n.use(initReactI18next).init({
    resources,
    lng: "en", // default language
    fallbackLng: "en",
    interpolation: {
      escapeValue: false,
    },
  });
}
// A host `init` that runs after this module replaces the resource store;
// merge again so these keys survive whichever side initializes first.
i18n.on("initialized", mergeUiBundles);

export default i18n;
