/**
 * @file engine-domain-links.test.ts
 * @description Unit tests verifying canonical 24-engine deep-link mapping,
 * `?tab=` / `?shipmentId=` query hydration, and SSR/Node safety (ADR 0077).
 * @module @atlas/frontend/utils/engine-domain-links.test
 */

import { describe, it, expect, afterEach } from "vitest";
import {
  ENGINE_DOMAIN_LINK_MAP,
  buildEngineModuleHref,
  getEngineDomainMeta,
  getInitialUrlParam,
  getInitialUrlTab,
} from "./engine-domain-links";

describe("engine-domain-links (ADR 0077 Phase 2)", () => {
  const originalWindow = globalThis.window;

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      Object.defineProperty(globalThis, "window", {
        value: originalWindow,
        configurable: true,
        writable: true,
      });
    }
  });

  it("maps all 24 sovereign engine domains across Waves 1-3 with non-empty routes and tabs", () => {
    const entries = Object.entries(ENGINE_DOMAIN_LINK_MAP);
    expect(entries.length).toBe(24);
    for (const [domain, meta] of entries) {
      expect(domain.length).toBeGreaterThan(0);
      expect(meta.label.length).toBeGreaterThan(0);
      expect([1, 2, 3]).toContain(meta.wave);
      expect(meta.route.startsWith("/")).toBe(true);
      expect(meta.tab.length).toBeGreaterThan(0);
    }
  });

  it("builds deterministic ?tab= and ?shipmentId= deep links", () => {
    expect(buildEngineModuleHref("CARBON_INSETTING_GLEC", "sh_demo_01")).toBe(
      "/carbon-insetting?tab=GLEC_SCOPE3_ENGINE&shipmentId=sh_demo_01",
    );
    expect(buildEngineModuleHref("FTZ_OPTIMIZER", "sh_custom_99")).toBe(
      "/customs-warehouse?tab=FTZ_OPTIMIZER&shipmentId=sh_custom_99",
    );
    expect(buildEngineModuleHref("EDI_RECONCILIATION")).toBe(
      "/edi?tab=RECONCILIATION",
    );
    expect(buildEngineModuleHref("UNKNOWN_ENGINE")).toBeNull();
    expect(getEngineDomainMeta("UNKNOWN_ENGINE")).toBeNull();
  });

  it("hydrates valid ?tab= and ?shipmentId= query parameters safely when window exists", () => {
    Object.defineProperty(globalThis, "window", {
      value: {
        location: {
          search: "?tab=GLEC_SCOPE3_ENGINE&shipmentId=sh_demo_01",
        },
      },
      configurable: true,
      writable: true,
    });

    const validTabs = ["TOKENS_LEDGER", "GLEC_SCOPE3_ENGINE"] as const;
    expect(getInitialUrlTab(validTabs, "TOKENS_LEDGER")).toBe(
      "GLEC_SCOPE3_ENGINE",
    );
    expect(getInitialUrlParam("shipmentId")).toBe("sh_demo_01");
  });

  it("falls back safely on invalid tab query parameter or missing window", () => {
    Object.defineProperty(globalThis, "window", {
      value: {
        location: {
          search: "?tab=MALICIOUS_TAB&shipmentId=",
        },
      },
      configurable: true,
      writable: true,
    });

    const validTabs = ["TOKENS_LEDGER", "GLEC_SCOPE3_ENGINE"] as const;
    expect(getInitialUrlTab(validTabs, "TOKENS_LEDGER")).toBe("TOKENS_LEDGER");
    expect(getInitialUrlParam("shipmentId")).toBeNull();

    delete (globalThis as { window?: unknown }).window;
    expect(getInitialUrlTab(validTabs, "TOKENS_LEDGER")).toBe("TOKENS_LEDGER");
    expect(getInitialUrlParam("shipmentId")).toBeNull();
  });
});
