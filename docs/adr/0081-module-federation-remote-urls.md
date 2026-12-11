# 0081. Module Federation Remote URLs: Single Env Source and Real Remotes

Date: 2026-12-11

## Status

Accepted

## Context

The Module Federation setup adopted in ADR 0007 never loaded a remote in any
environment:

- The host (`packages/frontend/vite.config.ts`) declared the remotes as
  `http://127.0.0.1:5174-5176/assets/remoteEntry.js`.
- The runtime defaults (`packages/frontend/src/lib/mfe/mfe-config.ts`)
  pointed at `https://127.0.0.1:5174-5176`, while `probeRemoteEndpoint`
  required HTTPS and discarded loopback unless `VITE_ENABLE_MFE_STANDALONE`
  was set.
- The MFE dev servers serve plain HTTP without TLS, so the probe failed in
  development with or without the flag; in production the loopback defaults
  pointed at the end user's own machine and no remote host was ever
  deployed. The `dashboard` remote was never even attempted: nothing
  imports `packages/frontend/src/federation/remoteImports.ts`.

The application worked because `SafeRemoteLoader` always fell back to the
local workspace packages, so the federation wiring was dead weight: a
double bundle (remote plus local), duplicated configuration, and a
`remoteEntry.js` that was generated and never served.

## Decision Drivers

- Remotes must be loadable in development exactly as configured, with no
  contradictory URL schemes between build-time and runtime configuration.
- Production must never probe the end user's loopback address.
- Non-local remotes must stay HTTPS-only (CWE-829: inclusion of
  functionality from an untrusted control sphere).
- The Turborepo build cache must invalidate when a remote URL changes.
- The decision must be reversible: if no remote is ever deployed, the host
  must keep working on local fallbacks with no configuration change.

## Considered Options

1. **Fix Module Federation (chosen).** Unify remote URLs in a single
   source (`VITE_MFE_*_URL`), let the host config read the same variables,
   relax the probe to allow plain HTTP only for loopback in development,
   and return "no remote" in production when no URL is configured.
2. **Remove Module Federation.** Delete the plugin, `remoteImports.ts`
   and the probe, and keep the workspace-local imports that already run
   in every environment. Simpler, but gives up independent deployment of
   the domain frontends.
3. **Keep the status quo.** Leave the contradictory configuration in
   place. Rejected: it hides a broken architecture behind a fallback.

## Decision Outcome

Chosen option: **1 — Fix Module Federation**.

- `VITE_MFE_DASHBOARD_URL`, `VITE_MFE_WAREHOUSE_URL` and
  `VITE_MFE_RATES_URL` are the single source of remote URLs. The host
  `vite.config.ts` reads them at build time and `mfe-config.ts` reads
  them at runtime; development defaults are
  `http://127.0.0.1:5174-5176/assets/remoteEntry.js`.
- `probeRemoteEndpoint` allows plain HTTP only for loopback in
  development (or with `VITE_ENABLE_MFE_STANDALONE=true`); every
  non-loopback remote still requires HTTPS.
- `getMfeRemoteUrl` returns `""` in production when no `VITE_MFE_*_URL`
  is configured, so `SafeRemoteLoader` goes straight to the local
  fallback instead of probing loopback.
- `@originjs/vite-plugin-federation` is unified at `^1.4.1` in the host
  and the three remotes. Migration to the maintained successor
  `@module-federation/vite` is deferred to a follow-up decision: it has
  a different API and is not required to make the remotes load.
- The `VITE_MFE_*_URL` variables are part of the Turborepo `build` task
  hash, so changing a remote URL invalidates the cached build.
- The production variables are documented in `.env.production.example`.
  Deploying a remote for real means setting its `VITE_MFE_*_URL` to the
  deployed HTTPS host (in Vercel and in `.env.production.example`) and
  building the MFE before the host; until then the local fallback is the
  supported production behavior.

## Consequences

**Positive:**

- The federation configuration is self-consistent: development remotes
  load from the local MFE dev servers, and production never probes
  loopback.
- Remote deployment becomes a configuration change instead of a code
  change.
- The build cache can no longer serve a bundle built for different
  remote URLs.

**Negative:**

- Production still runs the local fallbacks until the remotes are
  deployed and `VITE_MFE_*_URL` is set; the federation benefit is not
  realized until then.
- `@originjs/vite-plugin-federation` has had no release since April
  2025; a migration to `@module-federation/vite` will be needed if the
  plugin stops working with a future Vite major version.
- The `dashboard` remote is configured but still not mounted by any
  route; wiring it in is a separate product decision.
