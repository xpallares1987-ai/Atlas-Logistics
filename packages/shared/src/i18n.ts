/**
 * @file i18n.ts
 * @description Zero-dependency internationalization helpers, reactive locale detection
 * (`i18nextLng` / `app_lang` / `navigator.language`), and typed dictionary translators
 * shared across Atlas-Logistics sibling packages and micro-frontends.
 * @module @atlas/shared/i18n
 */

export type Language = "es" | "en";

export const LOCALE_CHANGE_EVENT = "atlas:locale-change";

export interface I18nConfig<T> {
  translations: Record<Language, T>;
  storageKey?: string;
  defaultLang?: Language;
}

/**
 * Normalizes an arbitrary BCP-47 language tag to `"es"` or `"en"`.
 */
export function normalizeLocale(
  raw: string | null | undefined,
  fallback: Language = "en",
): Language {
  if (!raw || typeof raw !== "string") return fallback;
  const lower = raw.trim().toLowerCase();
  if (lower.startsWith("es")) return "es";
  if (lower.startsWith("en")) return "en";
  return fallback;
}

/**
 * Safely reads the active UI locale in browser or SSR/Node environments.
 */
export function getActiveLocale(
  storageKey: string = "app_lang",
  fallback: Language = "en",
): Language {
  try {
    if (typeof globalThis.localStorage !== "undefined") {
      const stored =
        globalThis.localStorage.getItem("i18nextLng") ||
        globalThis.localStorage.getItem(storageKey) ||
        globalThis.localStorage.getItem("app_lang");
      if (stored) {
        return normalizeLocale(stored, fallback);
      }
    }
    if (typeof globalThis.navigator !== "undefined") {
      return normalizeLocale(globalThis.navigator.language, fallback);
    }
  } catch {
    // Restricted storage contexts fall back to default
  }
  return fallback;
}

/**
 * Persists the active locale and notifies subscribers without reloading the page.
 */
export function setActiveLocale(
  lang: Language,
  storageKey: string = "app_lang",
): void {
  const normalized = normalizeLocale(lang, "en");
  try {
    if (typeof globalThis.localStorage !== "undefined") {
      globalThis.localStorage.setItem(storageKey, normalized);
      globalThis.localStorage.setItem("i18nextLng", normalized);
    }
    if (
      typeof globalThis.window !== "undefined" &&
      typeof globalThis.CustomEvent !== "undefined"
    ) {
      globalThis.window.dispatchEvent(
        new globalThis.CustomEvent(LOCALE_CHANGE_EVENT, {
          detail: { lang: normalized },
        }),
      );
    }
  } catch {
    // Ignore storage/window errors in non-browser tests
  }
}

/**
 * Subscribes to cross-package locale updates via custom events or storage changes.
 */
export function subscribeLocale(
  listener: (lang: Language) => void,
  storageKey: string = "app_lang",
): () => void {
  if (typeof globalThis.window === "undefined") {
    return () => {};
  }
  const handleCustom = (ev: Event) => {
    const customEv = ev as CustomEvent<{ lang?: string }>;
    listener(
      normalizeLocale(customEv.detail?.lang, getActiveLocale(storageKey)),
    );
  };
  const handleStorage = (ev: StorageEvent) => {
    if (ev.key === "i18nextLng" || ev.key === storageKey || ev.key === null) {
      listener(getActiveLocale(storageKey));
    }
  };
  globalThis.window.addEventListener(LOCALE_CHANGE_EVENT, handleCustom);
  globalThis.window.addEventListener("storage", handleStorage);
  return () => {
    globalThis.window.removeEventListener(LOCALE_CHANGE_EVENT, handleCustom);
    globalThis.window.removeEventListener("storage", handleStorage);
  };
}

/**
 * Builds a type-safe translator `t(key, params)` over a flat EN/ES dictionary.
 */
export function createDictionaryTranslator<T extends Record<string, string>>(
  dictionaries: Record<Language, T>,
  langOverride?: Language,
) {
  return function translate(
    key: keyof T,
    params?: Record<string, string | number>,
  ): string {
    const lang = langOverride ?? getActiveLocale();
    const dict = dictionaries[lang] ?? dictionaries.en;
    const raw = dict[key] ?? dictionaries.en[key] ?? String(key);
    if (!params) return raw;
    return raw.replace(/\{\{(\w+)\}\}/g, (_, token: string) =>
      params[token] !== undefined ? String(params[token]) : `{{${token}}}`,
    );
  };
}

export class I18nEngine<T> {
  private currentLang: Language;
  private translations: Record<Language, T>;
  private storageKey: string;

  constructor(config: I18nConfig<T>) {
    this.translations = config.translations;
    this.storageKey = config.storageKey || "app_lang";
    this.currentLang = getActiveLocale(
      this.storageKey,
      config.defaultLang || "es",
    );
  }

  get t(): T {
    return this.translations[this.currentLang];
  }

  get lang(): Language {
    return this.currentLang;
  }

  setLang(lang: Language) {
    this.currentLang = normalizeLocale(lang, "en");
    setActiveLocale(this.currentLang, this.storageKey);
  }
}
