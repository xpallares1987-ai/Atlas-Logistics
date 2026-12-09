import React from "react";
import {
  BrowserRouter as Router,
  Link,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { SpeedInsights } from "@vercel/speed-insights/react";
import { Analytics } from "@vercel/analytics/react";
import { useAppStore } from "./store/useAppStore";
import { ApiStatusProvider } from "./contexts/ApiStatusContext";
import { TopNavbar } from "./components/layout/TopNavbar";
import { Sidebar } from "./components/layout/Sidebar";
import { AppRoutes } from "./components/layout/AppRoutes";

import { AuthProvider } from "./contexts/AuthContext";
import { useNotificationsWebSocket } from "./hooks/useNotificationsWebSocket";
import { UiFeedbackHost } from "./components/common/UiFeedbackHost";

const DEFAULT_SPEED_INSIGHTS_DSN = "pVDDrvdEnPaWq0YIX5kHGQVLwpj";

function RouteAwareSpeedInsights() {
  const location = useLocation();
  if (!import.meta.env.PROD || typeof window === "undefined") {
    return null;
  }

  const host = window.location.hostname;
  if (host === "localhost" || host === "127.0.0.1") {
    return null;
  }

  const isVercelHosted = host.endsWith(".vercel.app");
  const dsn =
    import.meta.env.VITE_SPEED_INSIGHTS_DSN || DEFAULT_SPEED_INSIGHTS_DSN;

  return (
    <SpeedInsights
      route={location.pathname}
      dsn={isVercelHosted ? undefined : dsn}
    />
  );
}

function VercelAnalytics() {
  if (!import.meta.env.PROD || typeof window === "undefined") {
    return null;
  }

  const host = window.location.hostname;
  if (host === "localhost" || host === "127.0.0.1") {
    return null;
  }

  // Only render on Vercel deployments where /_vercel/insights routes exist
  const isVercelHosted =
    host.endsWith(".vercel.app") || host === "atlas-logistics.vercel.app";
  if (!isVercelHosted) {
    return null;
  }

  return <Analytics />;
}

function GlobalNavigationListener() {
  const navigate = useNavigate();
  React.useEffect(() => {
    const handleNavigate = (e: Event) => {
      const customEvent = e as CustomEvent<{ path?: string }>;
      if (customEvent.detail?.path) {
        navigate(customEvent.detail.path);
      }
    };
    window.addEventListener("app-navigate", handleNavigate);
    return () => window.removeEventListener("app-navigate", handleNavigate);
  }, [navigate]);
  return null;
}

export default function App() {
  useNotificationsWebSocket();
  const { theme, addNotification } = useAppStore();
  const [isMobileMenuOpen, setMobileMenuOpen] = React.useState(false);

  return (
    <AuthProvider>
      <ApiStatusProvider onNotification={addNotification}>
        <Router basename={import.meta.env.BASE_URL}>
          <GlobalNavigationListener />
          <RouteAwareSpeedInsights />
          <VercelAnalytics />
          <UiFeedbackHost />
          <div
            className={`flex h-screen font-sans overflow-hidden ${theme === "dark" ? "dark bg-slate-950 text-white" : "bg-slate-50 text-slate-900"}`}
          >
            {/* Sidebar Component */}
            <Sidebar
              isMobileMenuOpen={isMobileMenuOpen}
              setMobileMenuOpen={setMobileMenuOpen}
            />

            {/* Main Content Area */}
            <main className="flex-1 flex flex-col overflow-hidden relative bg-slate-900 dark:bg-slate-900 w-full">
              {/* Top Navbar */}
              <TopNavbar setMobileMenuOpen={setMobileMenuOpen} />

              {/* Page Content */}
              <section
                aria-label="Workspace Content"
                // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- WCAG 2.1 SC 2.1.1 keyboard scroll access for read-only views
                tabIndex={0}
                className="flex-1 overflow-y-auto relative focus:outline-none focus-visible:ring-1 focus-visible:ring-indigo-500"
              >
                <AppRoutes />
              </section>

              {/* Footer */}
              <footer className="h-12 border-t border-slate-800 bg-slate-950 flex items-center justify-between px-8 text-xs text-slate-400 z-40 shrink-0">
                <div>
                  &copy; {new Date().getFullYear()} Atlas Logistics Enterprise.
                  All rights reserved.
                </div>
                <div className="flex gap-4">
                  <Link
                    to="/privacy"
                    className="hover:text-indigo-400 transition-colors"
                  >
                    Privacy Policy
                  </Link>
                  <Link
                    to="/terms"
                    className="hover:text-indigo-400 transition-colors"
                  >
                    Terms of Service
                  </Link>
                </div>
              </footer>
            </main>
          </div>
        </Router>
      </ApiStatusProvider>
    </AuthProvider>
  );
}
