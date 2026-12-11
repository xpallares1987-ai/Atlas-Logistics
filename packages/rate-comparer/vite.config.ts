/**
 * @file vite.config.ts
 * @description Vite configuration for the rate-comparer micro-frontend
 * remote: Module Federation remote exposing ./RateComparer, served on
 * port 5176.
 * @module @atlas/rate-comparer/vite-config
 * @see {@link docs/adr/0081-module-federation-remote-urls.md}
 */
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import federation from "@originjs/vite-plugin-federation";
import path from "path";

export default defineConfig({
  plugins: [
    react(),
    federation({
      name: "rates",
      filename: "remoteEntry.js",
      exposes: {
        "./RateComparer": "./src/FreightComparerApp.tsx",
      },
      shared: ["react", "react-dom", "@tanstack/react-query"],
    }),
  ],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  server: {
    port: 5176,
    strictPort: true,
    cors: true,
  },
  build: {
    target: "es2022",
    lib: {
      entry: path.resolve(import.meta.dirname, "src/index.ts"),
      name: "AtlasRateComparer",
      formats: ["es"],
      fileName: () => `index.es.js`,
    },
    rollupOptions: {
      external: ["react", "react-dom"],
    },
  },
});
