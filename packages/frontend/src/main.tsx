import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";
import "./i18n";
import { registerSW } from "virtual:pwa-register";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { resolveApiUrl } from "./hooks/useApiQuery";

// Register service worker for PWA offline capabilities
if ("serviceWorker" in navigator) {
  registerSW({ immediate: true });
}

// Automatically sync when connection is restored (lazy-load Dexie syncManager on demand)
window.addEventListener("online", () => {
  console.info("Online again. Processing sync queue...");
  void import("@atlas/shared").then(({ syncManager }) =>
    syncManager.processQueue(),
  );
});

// Suppress harmless Three.js deprecation warnings from React-Three-Fiber
const originalWarn = console.warn;
console.warn = (...args) => {
  const msg = typeof args[0] === "string" ? args[0] : "";
  if (
    msg.includes("THREE.Clock") ||
    msg.includes("PCFSoftShadowMap") ||
    msg.includes("WebGLProgram")
  ) {
    return;
  }
  originalWarn(...args);
};

// The session lives in the httpOnly `auth_session` cookie. Drop bearer tokens that
// older builds persisted in localStorage, where any injected script could read them.
try {
  localStorage.removeItem("atlas_token");
  localStorage.removeItem("token");
} catch {
  // Storage unavailable (private mode): nothing to clean up
}

// Intercept API fetch calls to resolve the base API URL and send the session cookie
const originalFetch = window.fetch;
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  // Vercel Web Analytics and Speed Insights post to /_vercel/* on the SPA host;
  // rewriting them to the API base sends them to the backend (404).
  const rawUrl =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.pathname
        : input instanceof Request
          ? new URL(input.url, window.location.href).pathname
          : "";
  if (rawUrl.startsWith("/_vercel/")) {
    return originalFetch(input, init);
  }
  let resolvedInput = input;
  let url = "";

  if (typeof input === "string") {
    url = input;
    const resolved = resolveApiUrl(input);
    if (resolved !== input) {
      resolvedInput = resolved;
      url = resolved;
    }
  } else if (input instanceof URL) {
    url = input.href;
    const resolved = resolveApiUrl(input.href);
    if (resolved !== input.href) {
      resolvedInput = new URL(resolved);
      url = resolved;
    }
  } else if (input instanceof Request) {
    url = input.url;
    const resolved = resolveApiUrl(input.url);
    if (resolved !== input.url) {
      resolvedInput = new Request(resolved, input);
      url = resolved;
    }
  }

  if (
    (url.startsWith("/api") ||
      (typeof url === "string" && url.includes("/api/"))) &&
    init?.credentials === undefined
  ) {
    // Cross-origin API (VITE_API_URL) only receives the cookie with "include"
    init = { ...init, credentials: "include" };
  }
  return originalFetch(resolvedInput, init);
};

const queryClient = new QueryClient();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </React.StrictMode>,
);
