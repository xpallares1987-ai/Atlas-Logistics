/**
 * @file vite.config.ts
 * @description Vite configuration for the dashboard micro-frontend remote:
 * Module Federation remote exposing ./Dashboard, served on port 5174.
 * @module @atlas/dashboard/vite-config
 * @see {@link docs/adr/0081-module-federation-remote-urls.md}
 */
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import federation from "@originjs/vite-plugin-federation";

export default defineConfig({
  plugins: [
    react(),
    federation({
      name: "dashboard",
      filename: "remoteEntry.js",
      exposes: {
        "./Dashboard": "./src/Dashboard.tsx",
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
    port: 5174,
    strictPort: true,
    cors: true,
  },
  build: {
    target: "es2022",
    lib: {
      entry: "src/Dashboard.tsx",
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
