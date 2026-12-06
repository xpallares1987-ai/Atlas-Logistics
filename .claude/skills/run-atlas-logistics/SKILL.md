---
name: run-atlas-logistics
description: Run, start, launch, drive, smoke-test or screenshot the Atlas-Logistics web app (Fastify backend on :3001 + Vite/React SPA @atlas/frontend on :3100) with a headless Playwright driver. Use when asked to run the app, check a page/route renders, verify a UI change in the real browser, or take screenshots.
---

# Run Atlas-Logistics (Windows workstation, headless Chromium)

The app is a Fastify API (`src/server.ts`, port **3001**) plus the React SPA
`@atlas/frontend` served by Vite (port **3100**, proxies `/api` and `/ws` to
3001). The agent path is **`driver.mjs`**: it health-checks the API, opens the
SPA in headless Chromium (via the repo's `@playwright/test`), performs a login,
visits routes you pass, and writes PNGs you can open with the Read tool.

All paths are relative to the repo root (or worktree root).

## Prerequisites
- `pnpm install --frozen-lockfile` already done (Playwright 1.65 + Chromium are
  installed; `pnpm exec playwright --version` → `Version 1.65.2`).
- A backend answering on 3001. Check:
  ```bash
  curl -s http://127.0.0.1:3001/api/health | head -c 200
  ```
  On this workstation it is usually already up via
  `scripts/tunnel/Start-PublicBackend.ps1` (serves **`data/prod.db`**, the
  user's real data, behind Tailscale Funnel). Do NOT restart or kill it.

## Run (agent path)
1. Start the SPA in the background (Bash tool, `run_in_background: true`):
   ```bash
   pnpm --filter @atlas/frontend exec vite --port 3100 --strictPort > "$CLAUDE_JOB_DIR/tmp/vite.log" 2>&1
   ```
   Wait until it serves:
   ```bash
   for i in $(seq 1 40); do c=$(curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:3100/); [ "$c" = 200 ] && break; sleep 3; done; echo vite:$c
   ```
2. Drive it. Routes go **without a leading slash**:
   ```bash
   node .claude/skills/run-atlas-logistics/driver.mjs bookings
   ```
   Output (verified):
   ```
   [api] http://127.0.0.1:3001/api/health -> healthy
   [shot] .../shots/01-login.png  url=http://127.0.0.1:3100/login
   [auth] no ATLAS_DRIVER_EMAIL/PASSWORD -> negative login probe
   [auth] POST /api/auth/login -> 401 url=http://127.0.0.1:3100/login
   [shot] .../shots/02-login-rejected.png  url=http://127.0.0.1:3100/login
   [shot] .../shots/r1-_bookings.png  url=http://127.0.0.1:3100/login
   [console] 17 error(s)
   ```
   Screenshots land in `.claude/skills/run-atlas-logistics/shots/` (gitignored).
   **Open them with Read** — `02-login-rejected.png` must show the red
   "Invalid credentials" banner (proves SPA → Vite proxy → Fastify → DB).
3. Authenticated run: the user exports test credentials themselves
   (`ATLAS_DRIVER_EMAIL`, `ATLAS_DRIVER_PASSWORD`); the driver then logs in and
   writes `02-after-login.png` before visiting routes. Never type, echo or
   commit the user's real password — ask them to set the env vars.

Env knobs: `ATLAS_WEB_URL` (default `http://127.0.0.1:3100`), `ATLAS_API_URL`
(default `http://127.0.0.1:3001`), `ATLAS_SHOT_DIR`.

Useful routes (from `packages/frontend/src/components/layout/AppRoutes.tsx`):
`` (root = dashboard), `bookings`, `customs`, `control-tower`, `cbam`,
`settings`, `addresses`, `claims`. There is **no** `/dashboard` route.

## Run (human path)
`pnpm run dev:minimal` (backend watch + `turbo run dev`) and open
http://127.0.0.1:3100. Not used by agents: it spawns several long-lived
processes and would collide with the already-running backend on 3001.

## Test
- E2E (Playwright, reuses servers on 3001/3100): `pnpm run test:e2e`
- Unit/integration: `pnpm vitest run <file>`

## Gotchas
- **Git Bash rewrites `/route` args** into `C:/Program Files/Git/route`
  (MSYS path conversion) → `page.goto: Cannot navigate to invalid URL`. Pass
  `bookings`, not `/bookings` (the driver also strips the `…/Git/` prefix).
- **`require("playwright")` fails** (`MODULE_NOT_FOUND`): the root workspace
  only depends on `@playwright/test`; the driver imports `chromium` from there.
- **Unauthenticated protected routes redirect to `/login`** — a screenshot of
  `bookings` without credentials shows the login card, not the module.
- Unknown routes render an in-shell "404 - Page Not Found" (e.g. `/dashboard`).
- The login form is **pre-filled** with `admin@atlas.com` and a 5-char dummy
  password plus "Acceso rápido demo" buttons; the driver overwrites both fields.
- Console noise when logged out is expected: 401/403 on API polling and
  `ws://127.0.0.1:3100/ws/notifications` handshake 403, plus a "Reconnecting…"
  badge in the header.
- The backend on 3001 is the user's production DB: drive read-only flows unless
  the user asked for writes; the negative-login probe uses a non-existent user,
  so it never increments a real account's lockout counter.

## Troubleshooting
| Symptom | Fix |
|---|---|
| `vite:000` after the wait loop | Read the vite log; first start spends ~5 s in `[optimizer] bundling dependencies...`. Re-run the wait loop. |
| `Port 3100 is in use` | Another Vite is already serving; just run the driver against it. |
| `[api] ... fetch failed` | Backend down: ask the user to restart `scripts/tunnel/Start-PublicBackend.ps1`. |
