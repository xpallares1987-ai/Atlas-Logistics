/**
 * @file vite.config.ts
 * @description Vite configuration for the warehouse micro-frontend remote:
 * Module Federation remote exposing ./WarehouseOps, served on port 5175.
 * @module @atlas/warehouse-ops/vite-config
 * @see {@link docs/adr/0081-module-federation-remote-urls.md}
 */
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import federation from "@originjs/vite-plugin-federation";

export default defineConfig({
  plugins: [
    react(),
    federation({
      name: "warehouse",
      filename: "remoteEntry.js",
      exposes: {
        "./WarehouseOps": "./src/WarehouseOps.tsx",
      },
      shared: [
        "react",
        "react-dom",
        "react-router-dom",
        "@tanstack/react-query",
      ],
    }),
  ],
  server: {
    port: 5175,
    strictPort: true,
    cors: true,
  },
  build: {
    target: "es2022",
    lib: {
      entry: "src/WarehouseOps.tsx",
      formats: ["es"],
    },
    rollupOptions: {
      external: [
        "react",
        "react-dom",
        "react-router-dom",
        "@tanstack/react-query",
        "lucide-react",
        "tailwindcss",
      ],
    },
  },
});
