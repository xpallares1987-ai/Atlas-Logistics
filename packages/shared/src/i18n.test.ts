import { describe, it, expect, vi, afterEach } from "vitest";
import {
  normalizeLocale,
  getActiveLocale,
  createDictionaryTranslator,
} from "./i18n.js";

describe("@atlas/shared i18n helpers", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("normalizes BCP-47 language tags to es or en with fallback", () => {
    expect(normalizeLocale("es-ES")).toBe("es");
    expect(normalizeLocale("ES")).toBe("es");
    expect(normalizeLocale("en-US")).toBe("en");
    expect(normalizeLocale("fr-FR", "en")).toBe("en");
    expect(normalizeLocale(undefined, "es")).toBe("es");
  });

  it("interpolates typed translation templates with fallback to en", () => {
    const t = createDictionaryTranslator(
      {
        en: { greeting: "Hello {{name}}, {{count}} shipments" },
        es: { greeting: "Hola {{name}}, {{count}} embarques" },
      },
      "es",
    );
    expect(t("greeting", { name: "Barcelona", count: 4 })).toBe(
      "Hola Barcelona, 4 embarques",
    );
  });

  it("returns fallback locale cleanly when browser storage is absent", () => {
    vi.stubGlobal("navigator", { language: "fr-FR" });
    expect(getActiveLocale("app_lang", "en")).toBe("en");
    vi.stubGlobal("navigator", { language: "es-ES" });
    expect(getActiveLocale("app_lang", "en")).toBe("es");
  });
});
