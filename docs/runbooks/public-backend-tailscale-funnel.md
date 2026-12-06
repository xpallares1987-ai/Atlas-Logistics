# Public Backend via Tailscale Funnel (Zero-Cost)

How-to guide for serving the Vercel SPA from a backend that runs on a workstation,
published over HTTPS with [Tailscale Funnel](https://tailscale.com/kb/1223/funnel).
No cloud compute is involved, which keeps the deployment within the zero-cost mandate
in `AGENTS.md`.

## Architecture

```mermaid
flowchart LR
  B["Browser"] -->|"HTTPS"| V["Vercel SPA (*.vercel.app)"]
  B -->|"HTTPS + WSS (VITE_API_URL)"| F["Tailscale Funnel (<pc>.<tailnet>.ts.net)"]
  F -->|"HTTP on loopback"| A["Fastify backend :3001"]
  A --> D["SQLite WAL (data/prod.db)"]
```

- The SPA and the API are on different sites, so the backend runs with
  `CORS_ORIGIN=<Vercel aliases>` and `SESSION_COOKIE_SAMESITE=none` (always `Secure`;
  the CSRF origin guard protects writes).
- Funnel terminates TLS, so the backend runs with `ENFORCE_HTTPS=false` and
  `TRUST_PROXY=loopback`.
- The backend is only reachable while the workstation is on.

## One-Time Setup

1. Install Tailscale: `winget install --id Tailscale.Tailscale -e`, then sign in.
2. Enable Funnel for the tailnet: run `tailscale funnel --bg 3001` once and open the
   link it prints (the admin console adds the `funnel` node attribute and HTTPS
   certificates). No OAuth client or auth key is needed.
3. Start the backend and the Funnel:

   ```powershell
   pwsh -NoProfile -File scripts/tunnel/Start-PublicBackend.ps1
   ```

   The last log line prints the public URL, e.g. `https://<pc>.<tailnet>.ts.net`.

4. In the Vercel project, set `VITE_API_URL` to that URL (no `/api` suffix) for
   Production and Preview, then redeploy (the value is inlined at build time).
5. Optional: start everything at logon:

   ```powershell
   pwsh -NoProfile -File scripts/tunnel/Start-PublicBackend.ps1 -Install
   ```

## Operations

| Action                | Command                                                                   |
| :-------------------- | :------------------------------------------------------------------------ |
| Start                 | `pwsh -File scripts/tunnel/Start-PublicBackend.ps1`                       |
| Stop backend + Funnel | `pwsh -File scripts/tunnel/Start-PublicBackend.ps1 -Stop`                 |
| Remove logon task     | `pwsh -File scripts/tunnel/Start-PublicBackend.ps1 -Uninstall`            |
| Funnel status         | `tailscale funnel status`                                                 |
| Logs                  | `%LOCALAPPDATA%\Atlas-Logistics\` (`public-backend.log`, `backend.*.log`) |

## Troubleshooting

- **`Funnel is not enabled on your tailnet`**: open the link the command prints.
- **Login fails in the SPA but `/health` answers**: check that the SPA origin is in
  `-AllowedOrigins` and that the browser accepts third-party cookies for `ts.net`.
- **Backend exits at startup**: read `backend.err.log`. A migration error after copying
  a database usually means the `-wal` file was not copied; use `VACUUM INTO` for copies.
