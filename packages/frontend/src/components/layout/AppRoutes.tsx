/**
 * @file AppRoutes.tsx
 * @description Application route table: renders declarative APP_ROUTE_SPECS inside
 * ProtectedRoute role guards, Suspense skeleton fallback, and RouteErrorBoundary.
 * @module @atlas/frontend/components/layout/AppRoutes
 * @see ./AppRoutes/route-specs.tsx
 */

import { Suspense } from "react";
import { Routes, Route } from "react-router-dom";
import { ProtectedRoute } from "../ProtectedRoute";
import { RouteErrorBoundary } from "./AppRoutes/ErrorBoundary";
import { APP_ROUTE_SPECS } from "./AppRoutes/route-specs";

const RouteSuspenseFallback = () => (
  <div className="p-4 md:p-8 max-w-[1600px] mx-auto min-h-[calc(100vh-4rem)] flex flex-col gap-6 w-full animate-pulse">
    <div className="w-64 h-10 bg-slate-800/60 rounded-xl" />
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
      <div className="h-28 bg-slate-900/60 border border-slate-800/80 rounded-2xl" />
      <div className="h-28 bg-slate-900/60 border border-slate-800/80 rounded-2xl" />
      <div className="h-28 bg-slate-900/60 border border-slate-800/80 rounded-2xl" />
      <div className="h-28 bg-slate-900/60 border border-slate-800/80 rounded-2xl" />
    </div>
    <div className="h-[450px] bg-slate-900/50 border border-slate-800/80 rounded-2xl" />
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <div className="h-[400px] bg-slate-900/50 border border-slate-800/80 rounded-2xl" />
      <div className="h-[400px] bg-slate-900/50 border border-slate-800/80 rounded-2xl" />
    </div>
  </div>
);

export const AppRoutes = () => {
  return (
    <RouteErrorBoundary>
      <Suspense fallback={<RouteSuspenseFallback />}>
        <Routes>
          {APP_ROUTE_SPECS.map(({ path, Component, allowedRoles }) => (
            <Route
              key={path}
              path={path}
              element={
                allowedRoles ? (
                  <ProtectedRoute allowedRoles={[...allowedRoles]}>
                    <Component />
                  </ProtectedRoute>
                ) : (
                  <Component />
                )
              }
            />
          ))}

          {/* Fallback 404 Route */}
          <Route
            path="*"
            element={
              <div className="flex items-center justify-center h-full text-slate-500 font-medium">
                404 - Page Not Found
              </div>
            }
          />
        </Routes>
      </Suspense>
    </RouteErrorBoundary>
  );
};
