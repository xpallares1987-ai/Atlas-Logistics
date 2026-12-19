/**
 * @file i18n.test.ts
 * @description Importing the `@atlas/ui` i18n module must merge its keys into
 * the host's shared i18next instance, not re-initialize it: the host's
 * bundles (including languages `@atlas/ui` does not ship), its own values for
 * shared keys and its active language all survive.
 * @module @atlas/ui/components/i18n.test
 * @see packages/ui/src/components/i18n.ts
 */
import { describe, it, expect, beforeAll } from "vitest";
import i18n from "i18next";

describe("@atlas/ui i18n on a host-initialized instance", () => {
  beforeAll(async () => {
    await i18n.init({
      lng: "de",
      fallbackLng: "en",
      resources: {
        en: { translation: { shipments: "Host shipments", hostOnly: "Host" } },
        de: { translation: { hostOnly: "Gastgeber" } },
      },
    });
    await import("./i18n");
  });

  it("keeps the host language and its extra language bundle", () => {
    expect(i18n.language).toBe("de");
    expect(i18n.getResource("de", "translation", "hostOnly")).toBe("Gastgeber");
  });

  it("never overwrites a key the host defines", () => {
    expect(i18n.getResource("en", "translation", "shipments")).toBe(
      "Host shipments",
    );
  });

  it("adds the keys the host lacks", () => {
    expect(i18n.getResource("en", "translation", "book_now")).toBe("Book Now");
    expect(i18n.getResource("es", "translation", "book_now")).toBe(
      "Reservar Ahora",
    );
  });

  it("re-merges its keys after a later host init", async () => {
    await i18n.init({
      lng: "fr",
      resources: { fr: { translation: { hostOnly: "Hôte" } } },
    });
    expect(i18n.getResource("en", "translation", "book_now")).toBe("Book Now");
    expect(i18n.getResource("fr", "translation", "hostOnly")).toBe("Hôte");
  });
});
