/**
 * @file types.ts
 * @description Shared props for the Sidebar persona navigation panels.
 * @module @atlas/frontend/components/layout/Sidebar/types
 * @see ../Sidebar.tsx
 */

/** Sidebar persona filter persisted in localStorage (atlas_sidebar_persona). */
export type Persona = "all" | "ops" | "finance" | "compliance";

/** Role flags and the mobile-close callback every persona panel needs. */
export interface PersonaPanelProps {
  /** ADMIN, MANAGER, EXECUTIVE or SALES (freight forwarder staff). */
  isAdminOrFF: boolean;
  /** OPERATIONS role (customs broker). */
  isCustomsBroker: boolean;
  /** Closes the mobile drawer after a navigation click. */
  closeMobile: () => void;
}
