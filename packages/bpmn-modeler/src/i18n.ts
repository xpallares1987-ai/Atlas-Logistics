/**
 * @file i18n.ts
 * @description Zero-dependency bilingual (EN/ES) localization helper and dictionary
 * for `@atlas/bpmn-modeler`, synchronized with Atlas host locale preferences.
 * @module @atlas/bpmn-modeler/i18n
 */

import type { Language } from "@atlas/shared";

const LOCALE_CHANGE_EVENT = "atlas:locale-change";

const BPMN_TRANSLATIONS = {
  en: {
    "toolbar.new": "New diagram button",
    "toolbar.open": "Open diagram button",
    "toolbar.save": "Save diagram button",
    "toolbar.export": "Export button",
    "toolbar.theme": "Theme button",
    "toolbar.shortcuts": "Shortcuts button",
    "toolbar.cloud": "Cloud button",
    "toolbar.logistics": "Logistics button",
    "toolbar.fit": "Fit viewport button",
    "toolbar.zoomIn": "Zoom in button",
    "toolbar.zoomOut": "Zoom out button",
    "toolbar.properties": "Properties button",
    "toolbar.diff": "Compare button",
    "toolbar.versions": "Versions button",
    "statusbar.statusEl": "status element",
    "statusbar.selectionEl": "selection element",
    "statusbar.ready": "Ready",
    "statusbar.noSelection": "No selection",
    "statusbar.error": "Error",
    "statusbar.warning": "Warning",
    "statusbar.success": "Saved",
  },
  es: {
    "toolbar.new": "botón Nuevo",
    "toolbar.open": "botón Abrir",
    "toolbar.save": "botón Guardar",
    "toolbar.export": "botón Exportar",
    "toolbar.theme": "botón Tema",
    "toolbar.shortcuts": "botón Atajos",
    "toolbar.cloud": "botón Nube",
    "toolbar.logistics": "botón Logística",
    "toolbar.fit": "botón Ajustar",
    "toolbar.zoomIn": "botón Zoom +",
    "toolbar.zoomOut": "botón Zoom -",
    "toolbar.properties": "botón Propiedades",
    "toolbar.diff": "botón Comparar",
    "toolbar.versions": "botón Versiones",
    "statusbar.statusEl": "elemento de estado",
    "statusbar.selectionEl": "elemento de selección",
    "statusbar.ready": "Listo",
    "statusbar.noSelection": "Sin selección",
    "statusbar.error": "Error",
    "statusbar.warning": "Aviso",
    "statusbar.success": "Guardado",
  },
} as const satisfies Record<Language, Record<string, string>>;

export type BpmnTranslationKey = keyof (typeof BPMN_TRANSLATIONS)["en"];

export function getBpmnLocale(): Language {
  try {
    if (typeof globalThis.localStorage !== "undefined") {
      const raw =
        globalThis.localStorage.getItem("i18nextLng") ||
        globalThis.localStorage.getItem("app_lang");
      if (raw && raw.toLowerCase().startsWith("es")) return "es";
      if (raw && raw.toLowerCase().startsWith("en")) return "en";
    }
    if (typeof globalThis.navigator !== "undefined") {
      if (globalThis.navigator.language?.toLowerCase().startsWith("es")) {
        return "es";
      }
    }
  } catch {
    // Ignore storage access failures
  }
  return "en";
}

export function setBpmnLocale(lang: Language): void {
  try {
    if (typeof globalThis.localStorage !== "undefined") {
      globalThis.localStorage.setItem("app_lang", lang);
      globalThis.localStorage.setItem("i18nextLng", lang);
    }
    if (
      typeof globalThis.window !== "undefined" &&
      typeof globalThis.CustomEvent !== "undefined"
    ) {
      globalThis.window.dispatchEvent(
        new globalThis.CustomEvent(LOCALE_CHANGE_EVENT, { detail: { lang } }),
      );
    }
  } catch {
    // Ignore non-browser environments
  }
}

export function bpmnT(
  key: BpmnTranslationKey,
  lang: Language = getBpmnLocale(),
): string {
  return BPMN_TRANSLATIONS[lang]?.[key] ?? BPMN_TRANSLATIONS.en[key] ?? key;
}
