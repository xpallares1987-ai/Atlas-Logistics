/**
 * @file ErrorBoundary.tsx
 * @description Route-level error boundary that catches lazy-chunk load failures
 * (for example after a server redeploy) and offers a one-click view reload.
 * @module @atlas/frontend/components/layout/AppRoutes/ErrorBoundary
 * @see ../AppRoutes.tsx
 */

import React from "react";

export class RouteErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="p-8 flex flex-col items-center justify-center min-h-[50vh] text-center gap-3">
          <p className="text-sm font-bold text-slate-200">
            El módulo se está recargando tras una actualización del servidor.
          </p>
          <button
            type="button"
            onClick={() => {
              this.setState({ hasError: false });
              window.location.reload();
            }}
            className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold"
          >
            Recargar Vista
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
