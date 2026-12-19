/**
 * @file vite.config.ts
 * @description Vite configuration for the Atlas Logistics frontend host:
 * Tailwind, React Compiler, Module Federation host, PWA and build chunking.
 * @module @atlas/frontend/vite-config
 * @see {@link docs/adr/0081-module-federation-remote-urls.md}
 */
import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import path from "path";
import federation from "@originjs/vite-plugin-federation";
import { VitePWA } from "vite-plugin-pwa";
import devtoolsJson from "vite-plugin-devtools-json";
import { createProxyQuietLogger } from "./vite.proxy-logger";

// Micro-frontend remote URLs. Single source of truth for the host: the same
// VITE_MFE_*_URL variables that mfe-config.ts reads at runtime (see ADR 0081).
// In development the remotes are the local MFE dev servers (plain HTTP on
// loopback); in production they must point at deployed HTTPS hosts — without
// them the host falls back to the local workspace packages.
const mfeRemoteUrl = (envKey: string, devPort: number) =>
  process.env[envKey] || `http://127.0.0.1:${devPort}/assets/remoteEntry.js`;

const apiProxy = {
  "/api": {
    target: process.env.VITE_API_URL || "http://127.0.0.1:3001",
    changeOrigin: true,
  },
  "/ws": {
    target: process.env.VITE_API_URL || "http://127.0.0.1:3001",
    changeOrigin: true,
    ws: true,
  },
};

const base = process.env.VITE_BASE_PATH || "/";

export default defineConfig(({ mode }) => ({
  base,
  // Drops ECONNRESET/EPIPE "ws proxy" noise when clients close /ws abruptly.
  customLogger: createProxyQuietLogger(),
  define: {
    "import.meta.env.VITE_CARTO_API_KEY": JSON.stringify(
      process.env.CARTO_API_KEY || process.env.VITE_CARTO_API_KEY || "",
    ),
  },
  plugins: [
    // DevTools JSON only in development: in production it would ship
    // `.well-known/appspecific/com.chrome.devtools.json` with the project
    // root path inside `dist`.
    ...(mode === "development"
      ? [
          devtoolsJson({
            projectRoot: path.resolve(import.meta.dirname, "../.."),
          }),
        ]
      : []),
    tailwindcss(),
    react({
      babel: {
        plugins: [["babel-plugin-react-compiler", {}]],
      },
    }),
    federation({
      name: "host",
      remotes: {
        dashboard: mfeRemoteUrl("VITE_MFE_DASHBOARD_URL", 5174),
        warehouse: mfeRemoteUrl("VITE_MFE_WAREHOUSE_URL", 5175),
        rates: mfeRemoteUrl("VITE_MFE_RATES_URL", 5176),
      },
      shared: [
        "react",
        "react-dom",
        "react-router-dom",
        "@tanstack/react-query",
      ],
    }),
    VitePWA({
      registerType: "autoUpdate",
      useCredentials: true,
      devOptions: {
        enabled: false,
      },
      manifest: {
        name: "Atlas Logistics ERP",
        short_name: "Atlas",
        description: "Next-Gen Logistics ERP System",
        id: base,
        start_url: base,
        display: "standalone",
        theme_color: "#4f46e5",
        background_color: "#ffffff",
        icons: [
          {
            src: "pwa-192x192.png",
            sizes: "192x192",
            type: "image/png",
          },
          {
            src: "pwa-512x512.png",
            sizes: "512x512",
            type: "image/png",
          },
          {
            src: "pwa-512x512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "any maskable",
          },
        ],
      },
      workbox: {
        maximumFileSizeToCacheInBytes: 2500000,
        globIgnores: [
          "**/*three-*vendor*.js",
          "**/*three-*core*.js",
          "**/*bpmn-vendor*.js",
          "**/*jspdf*.js",
          "**/*recharts-vendor*.js",
          "**/*d3-vendor*.js",
          "**/*html2canvas*.js",
          "**/*DynamicRateEngine-*.js",
        ],
        runtimeCaching: [
          {
            urlPattern:
              /\/assets\/.*(?:three|bpmn|jspdf|recharts|d3|html2canvas|DynamicRateEngine).*\.js$/i,
            handler: "StaleWhileRevalidate",
            options: {
              cacheName: "atlas-on-demand-chunks",
              expiration: {
                maxEntries: 30,
                maxAgeSeconds: 60 * 60 * 24 * 30,
              },
            },
          },
        ],
      },
    }),
  ],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
      "@atlas/mfe-warehouse": path.resolve(
        import.meta.dirname,
        "../mfe-warehouse",
      ),
      "@atlas/rate-comparer": path.resolve(
        import.meta.dirname,
        "../rate-comparer",
      ),
    },
  },
  build: {
    target: "es2022",
    cssCodeSplit: true,
    // Hidden sourcemaps: generated for production debugging (e.g. an error
    // tracking service) but not referenced from the bundle, so browsers do
    // not download them.
    sourcemap: "hidden",
    modulePreload: {
      polyfill: false,
      resolveDependencies: (_filename, deps) => {
        // Keep the heavy vendor chunks and the code-split page chunks out of
        // <link rel="modulepreload">: vendors load on demand via the PWA
        // runtime cache, and page chunks load when their route is visited.
        // Review this filter when adding new libraries or routes, as a
        // substring here silently excludes future chunks too.
        return deps.filter(
          (dep) =>
            !dep.includes("three-") &&
            !dep.includes("bpmn-") &&
            !dep.includes("jspdf") &&
            !dep.includes("recharts-") &&
            !dep.includes("d3-") &&
            !dep.includes("DynamicRateEngine-") &&
            !dep.includes("components-") &&
            !dep.includes("proxy-") &&
            !dep.includes("src-") &&
            !dep.includes("html2canvas-") &&
            !dep.includes("dexie-vendor") &&
            !dep.includes("purify") &&
            !dep.includes("sortable"),
        );
      },
    },
    // 1000 kB budget: heavy vendors (three/bpmn/recharts) legitimately exceed
    // the 500 kB default, but anything above 1000 kB should be investigated
    // instead of silenced (see also the dist size check in CI).
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      output: {
        manualChunks(id) {
          // Isolate Module Federation runtime helper so it is never hoisted into
          // TLA chunks like lucide-icons or recharts-vendor (prevents ES module TLA deadlock).
          if (
            id.includes("__federation_fn_import") ||
            id.includes("__federation_fn_satisfy")
          ) {
            return "federation-runtime";
          }
          if (id.includes("node_modules")) {
            // Isolate React core & scheduler so __federation_shared_react never imports
            // from recharts-vendor or another chunk that awaits importShared("react").
            if (/[\\/]node_modules[\\/](react|scheduler)[\\/]/.test(id)) {
              return "react-core";
            }
            if (/[\\/]node_modules[\\/]react-dom[\\/]/.test(id)) {
              return "react-dom-core";
            }
            if (id.includes("@react-three/drei")) {
              return "three-drei-vendor";
            }
            if (id.includes("@react-three/fiber")) {
              return "three-fiber-vendor";
            }
            if (/[\\/]node_modules[\\/]three[\\/]/.test(id)) {
              return "three-core-vendor";
            }
            if (id.includes("recharts")) {
              return "recharts-vendor";
            }
            if (/[\\/]node_modules[\\/]d3-[^\\/]+[\\/]/.test(id)) {
              return "d3-vendor";
            }
            if (id.includes("bpmn-js") && !id.endsWith(".css")) {
              return "bpmn-vendor";
            }
            if (id.includes("jspdf")) {
              return "jspdf-vendor";
            }
            if (id.includes("lucide-react")) {
              return "lucide-icons";
            }
            if (/[\\/]node_modules[\\/]dexie[\\/]/.test(id)) {
              return "dexie-vendor";
            }
            // Do NOT add a catch-all `return "vendor"` here: lumping unmatched
            // node_modules packages together pulls lazy-only libraries (e.g.
            // three-stdlib, diagram-js, html2canvas) into an eagerly
            // modulepreloaded monolith (>1.8 MB), blowing the 512 KB initial
            // preload budget enforced by scripts/verify-spa-bundle.mjs.
          }
        },
      },
    },
  },
  server: {
    // Loopback only: the dev server (including HMR) must not be exposed on
    // the local network unless a documented use case needs it.
    host: "127.0.0.1",
    port: parseInt(
      process.env.FRONTEND_PORT || process.env.VITE_PORT || "3100",
      10,
    ),
    strictPort: true,
    allowedHosts: ["fix-preview-startup-frontend-cf7b1f18b9a0f8d8.v0.build"],
    proxy: apiProxy,
  },
  preview: {
    port: 4173,
    strictPort: true,
    // Same backend proxy as the dev server, so `vite preview` can serve the
    // production artifact against a real backend (used by the CI preview
    // smoke test). Validate with: pnpm --filter @atlas/frontend preview
    proxy: apiProxy,
  },
}));
