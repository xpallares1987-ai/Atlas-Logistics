/**
 * @file i18n.ts
 * @description Zero-dependency bilingual (EN/ES) translation dictionary and hook
 * for `@atlas/warehouse-ops`, synchronized with Atlas host locale preferences.
 * @module @atlas/warehouse-ops/i18n
 */

import { useEffect, useState } from "react";

export type WarehouseLocale = "en" | "es";

const WAREHOUSE_TRANSLATIONS = {
  en: {
    pageTitle: "Warehouse & Terminal Ops",
    pageSubtitle:
      "Real-time Traffic Control, Cross-Docking Management, and Live Inventory Tracking.",
    activeVehicles: "Active Vehicles",
    expected1h: "+3 expected in 1h",
    totalInventory: "Total Inventory",
    palletsSkus: "Pallets / SKUs",
    docksAvailable: "Docks Available",
    moderateCongestion: "Moderate congestion",
    loadEfficiency: "Load Efficiency",
    optimizedAi: "Optimized via AI",
    tabTraffic: "Traffic Control",
    tabInventory: "Live Inventory",
    tabMap: "Terminal Map",
    tabFulfillment: "Fulfillment",
    inboundOutbound: "Inbound & Outbound Traffic",
    colVehicleDriver: "Vehicle / Driver",
    colType: "Type",
    colStatus: "Status",
    colEtaDock: "ETA / Assigned Dock",
    colCargoExpected: "Cargo Expected",
    unknown: "Unknown",
    pending: "PENDING",
    units: "Units",
    noTraffic: "No active traffic recorded.",
    unknownCustomer: "Unknown Customer",
    quantity: "Quantity",
    weight: "Weight",
    terminalIsometricTitle: "Terminal Isometric View",
    terminalIsometricSubtitle:
      "Live visualization of dock utilization and warehouse zoning.",
    fulfillmentTitle: "Order Fulfillment Workflow",
    noTasks: "No tasks",
    orderPrefix: "Order:",
  },
  es: {
    pageTitle: "Operaciones de Almacén y Terminal",
    pageSubtitle:
      "Control de Tráfico en tiempo real, Gestión Cross-Docking y Seguimiento de Inventario.",
    activeVehicles: "Vehículos Activos",
    expected1h: "+3 esperados en 1h",
    totalInventory: "Inventario Total",
    palletsSkus: "Palés / SKUs",
    docksAvailable: "Muelles Disponibles",
    moderateCongestion: "Congestión moderada",
    loadEfficiency: "Eficiencia de Carga",
    optimizedAi: "Optimizado mediante IA",
    tabTraffic: "Control de Tráfico",
    tabInventory: "Inventario en Vivo",
    tabMap: "Mapa de Terminal",
    tabFulfillment: "Preparación",
    inboundOutbound: "Tráfico Entrante y Saliente",
    colVehicleDriver: "Vehículo / Conductor",
    colType: "Tipo",
    colStatus: "Estado",
    colEtaDock: "ETA / Muelle Asignado",
    colCargoExpected: "Carga Esperada",
    unknown: "Desconocido",
    pending: "PENDIENTE",
    units: "Unidades",
    noTraffic: "Sin tráfico activo registrado.",
    unknownCustomer: "Cliente Desconocido",
    quantity: "Cantidad",
    weight: "Peso",
    terminalIsometricTitle: "Vista Isométrica de Terminal",
    terminalIsometricSubtitle:
      "Visualización en vivo del uso de muelles y zonificación del almacén.",
    fulfillmentTitle: "Flujo de Preparación de Pedidos",
    noTasks: "Sin tareas",
    orderPrefix: "Orden:",
  },
} as const satisfies Record<WarehouseLocale, Record<string, string>>;

export type WarehouseTranslationKey =
  keyof (typeof WAREHOUSE_TRANSLATIONS)["en"];

function resolveLocale(): WarehouseLocale {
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
    // Fallback cleanly in headless environments
  }
  return "en";
}

export function useTranslation() {
  const [locale, setLocale] = useState<WarehouseLocale>(resolveLocale);

  useEffect(() => {
    const sync = () => setLocale(resolveLocale());
    window.addEventListener("atlas:locale-change", sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("atlas:locale-change", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const t = (key: WarehouseTranslationKey): string =>
    WAREHOUSE_TRANSLATIONS[locale]?.[key] ?? WAREHOUSE_TRANSLATIONS.en[key];

  return { t, locale };
}
