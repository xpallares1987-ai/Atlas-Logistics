# Cloudflare Workers SPA Deployment

The production SPA can be served from Cloudflare Workers Static Assets
(Worker `atlas-logistics`, environment `production`) in addition to
GitHub Pages. The Worker is assets-only: `wrangler.jsonc` at the
repository root declares no Worker script (`main`), only the static
bundle and single-page-application fallback routing.

## Why the first Workers Builds deploy failed

On 2026-12-21 the build succeeded (8/8 workspace packages, PWA precache
generated) and the deploy step failed before Wrangler ever ran:

```text
Executing user deploy command: npx wrangler deploy
npm error code EOVERRIDE
npm error Override for esbuild@^0.28.2 conflicts with direct dependency
```

`npx` invokes npm, and npm rejects this workspace because
`package.json` declares `esbuild ^0.28.2` as a devDependency while its
`overrides` block pins `esbuild ^0.25.0`. pnpm resolves the same
override through `pnpm-workspace.yaml` without error, which is why
install and build pass. Do not "fix" this by removing the esbuild
override: it is deliberate (see the comment in `pnpm-workspace.yaml`)
and removing it requires regenerating `pnpm-lock.yaml` in the same
change.

The repository also had no Wrangler configuration at all, so even a
working deploy command would have had no assets directory to publish.
`wrangler.jsonc` closes that gap.

## Workers Builds settings (Cloudflare dashboard)

These settings live in the Cloudflare dashboard, not in the repository,
and must be set by the account owner:

| Setting | Value |
| --- | --- |
| Build command | `pnpm run build` |
| Deploy command | `pnpm dlx wrangler@4.176.0 deploy` |
| Root directory | `/` (repository root) |
| `VITE_BASE_PATH` (build variable) | `/` |
| `VITE_API_URL` (build variable) | Same backend URL the GitHub Pages deploy uses |

Notes:

- The deploy command is pinned to an exact Wrangler version instead of
  floating `latest`. Bump the pin deliberately. The longer-term option
  is adding `wrangler` as a root devDependency (with lockfile
  regeneration under the supply-chain cooldown) and deploying with
  `pnpm exec wrangler deploy`.
- `VITE_BASE_PATH=/` because the Worker serves from the domain root,
  unlike GitHub Pages where `pages-deploy.yml` builds with
  `/Atlas-Logistics/`. Without it the bundle would reference assets
  under the Pages subpath and fail to load.
- Without `VITE_API_URL` the SPA would be built with an empty API base
  and every backend call would fail. It is a public build-time value
  (it ships inside the browser bundle), not a secret.
- Never use `npx wrangler deploy` or any npm command in this
  workspace; see the `EOVERRIDE` failure above.

## Verification after merging

1. Workers Builds run for the merge commit finishes green, build and
   deploy steps both.
2. The Worker reports static assets attached (previously
   `has_assets: false`, serving only the dashboard placeholder).
3. The root URL serves the SPA, a deep client-side route returns
   `index.html` (SPA fallback), and hashed assets under `/assets/`
   return 200.
4. API calls from the SPA reach the backend (no empty-base requests).
5. The PWA service worker registers at root scope on the Workers
   domain; this is a separate registration from the GitHub Pages
   subpath one.

## Out of scope

- Security response headers. Assets-only Workers cannot inject headers
  without a Worker script or a `_headers` file in the bundle; that is
  a separate change with its own CSP testing, not part of unblocking
  the deploy.
- Retiring GitHub Pages. Both hosts can serve the same bundle; which
  one is canonical is an owner decision.
