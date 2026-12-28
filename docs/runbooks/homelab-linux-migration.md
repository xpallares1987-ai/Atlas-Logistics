# 24/7 Linux Homelab Migration Runbook (Docker Compose + Tailscale Funnel)

Step-by-step operational guide to migrate the sovereign Atlas-Logistics backend (`data/prod.db`, `./uploads`, Redis/BullMQ) from a Windows workstation to a dedicated 24/7 Linux host (mini-PC / homelab) behind native **Tailscale Funnel** and the single-origin **Cloudflare Worker** (`https://atlas-logistics.x-pallares1987.workers.dev`).

- **Canonical Origin**: `https://atlas-logistics.x-pallares1987.workers.dev` (Cloudflare Access enforced across SPA and API).
- **Workers Builds Policy**: Manual deploys (`auto_build_enabled: false`) controlled per release/tag.
- **GitHub Pages Cutover**: [`.github/workflows/pages-deploy.yml`](../../.github/workflows/pages-deploy.yml) is paused to `workflow_dispatch` only until the 24/7 host is validated, after which it will be retired.
- **Cost & Dependencies**: `$0.00/month` (Workers Free + Zero Trust Free + local Docker Redis + native Tailscale Funnel).

---

## Architecture

```mermaid
flowchart LR
  Browser["Browser (HTTPS / WSS)"] --> Access["Cloudflare Access (Zero Trust Free)"]
  Access --> Worker["Worker: atlas-logistics (Workers Free)"]
  Worker -->|"/* (SPA & Assets)"| Assets["Workers Static Assets"]
  Worker -->|"/api/*, /ws/*, /health* + X-Atlas-Origin-Secret"| Funnel["Tailscale Funnel (https://<linux-host>.<tailnet>.ts.net)"]
  Funnel -->|"http://127.0.0.1:3001"| Backend["atlas-backend-prod (Fastify v5)"]
  Backend --> Redis["atlas-redis-prod (Redis 7.2 AOF)"]
  WorkerSvc["atlas-worker-prod (BullMQ)"] --> Redis
  Backend --> DB["backend_data (/app/data/prod.db)"]
  WorkerSvc --> DB
  Backend --> Uploads["uploads_data (/app/uploads)"]
```

---

## 1. Prerequisites on the 24/7 Linux Host

1. Install Docker Engine with the Compose plugin (`docker compose version`).
2. Install Tailscale and join the same tailnet:
   ```bash
   curl -fsSL https://tailscale.com/install.sh | sh
   sudo tailscale up
   ```
3. Clone the repository on the Linux host (e.g., `/opt/atlas-logistics`):
   ```bash
   git clone https://github.com/xpallares1987-ai/Atlas-Logistics.git /opt/atlas-logistics
   cd /opt/atlas-logistics
   ```
4. **Update pinned GHCR image digests if needed**: Confirm the `atlas-backend` and `atlas-worker` SHA-256 digests in [`docker-compose.prod.yml`](../../docker-compose.prod.yml) include `src/middleware/origin-secret.ts` and the authenticated `HEALTHCHECK` (published from `main` after PR `#298`).

---

## 2. Export Consistent Snapshot from the Windows Workstation

Never copy an active SQLite WAL database with raw `cp`/`Copy-Item`. Take an atomic `VACUUM INTO` snapshot:

```powershell
Set-Location C:\Users\xpall\Source\Atlas-Logistics
node --input-type=module -e '
  import { createClient } from "@libsql/client";
  const client = createClient({ url: "file:./data/prod.db" });
  try {
    await client.execute("PRAGMA busy_timeout = 5000;");
    await client.execute("VACUUM INTO '\''./data/prod-migration.db'\''");
  } finally {
    client.close();
  }
'
tar -czf uploads-migration.tar.gz uploads
```

Transfer both artifacts securely over Tailscale SSH / `scp` to `/opt/atlas-logistics/migration/` on the Linux host, and verify checksums (`Get-FileHash` on Windows vs `sha256sum` on Linux). Delete temporary copies after the cutover succeeds.

---

## 3. Create `.env.production` on the Linux Host (Rotated Secret)

Generate fresh values (never commit or paste secrets into chat):

```bash
chmod 700 /opt/atlas-logistics
umask 077
ATLAS_ORIGIN_SECRET="$(openssl rand -hex 32)"
# Copy existing JWT_SECRET / COOKIE_SECRET if preserving sessions, or generate fresh 32+ byte values.
cat <<EOF > /opt/atlas-logistics/.env.production
NODE_ENV=production
LOG_LEVEL=info
DATABASE_URL=file:/app/data/prod.db
REDIS_URL=redis://redis:6379
JWT_SECRET=<your-jwt-secret-min-32-chars>
COOKIE_SECRET=<your-distinct-cookie-secret-min-32-chars>
ATLAS_ORIGIN_SECRET=${ATLAS_ORIGIN_SECRET}
CORS_ORIGIN=https://atlas-logistics.x-pallares1987.workers.dev
SESSION_COOKIE_SAMESITE=lax
WEBAUTHN_RP_ID=atlas-logistics.x-pallares1987.workers.dev
TRUST_PROXY=loopback
ENFORCE_HTTPS=false
EOF
```

> [!IMPORTANT]
> `COOKIE_SECRET` must differ from `JWT_SECRET`, and `ATLAS_ORIGIN_SECRET` must be at least 32 characters. `docker-compose.prod.yml` enforces both via `:?` and passes `X-Atlas-Origin-Secret` inside `backend.healthcheck`.

---

## 4. Seed Docker Volumes & Start the Stack

`docker-compose.prod.yml` keeps the legacy `nginx` `frontend` service behind `--profile nginx-frontend`, so a normal `up -d` runs only `backend` (bound strictly to `127.0.0.1:3001`), `worker`, and `redis`:

```bash
cd /opt/atlas-logistics
docker compose -f docker-compose.prod.yml --env-file .env.production create backend worker redis

# Import the verified VACUUM INTO snapshot into backend_data volume
docker cp /opt/atlas-logistics/migration/prod-migration.db atlas-backend-prod:/app/data/prod.db
docker run --rm -v atlas-logistics-prod_backend_data:/data alpine chown -R 1000:1000 /data

# Import uploaded artifacts into uploads_data volume
docker run --rm -v atlas-logistics-prod_uploads_data:/uploads -v /opt/atlas-logistics/migration:/mig alpine \
  sh -c "tar -xzf /mig/uploads-migration.tar.gz -C /uploads --strip-components=1 && chown -R 1000:1000 /uploads"

# Start Redis, Fastify backend, and BullMQ worker
docker compose -f docker-compose.prod.yml --env-file .env.production up -d
docker compose -f docker-compose.prod.yml ps
```

Verify all three containers report **`healthy`**.

---

## 5. Enable Native Tailscale Funnel & Cut Over Worker Secrets

1. Publish port `3001` over HTTPS with native `tailscaled`:
   ```bash
   sudo tailscale funnel --bg 3001
   tailscale funnel status
   ```
   Record the printed hostname: `https://<linux-host>.<tailnet>.ts.net`.

2. **Rotate Cloudflare Worker secrets** (from a workstation with `wrangler` logged in):
   ```powershell
   pnpm dlx wrangler@4.176.0 secret put ORIGIN_BASE_URL      # https://<linux-host>.<tailnet>.ts.net
   pnpm dlx wrangler@4.176.0 secret put ATLAS_ORIGIN_SECRET  # exact value from Linux .env.production
   ```

3. Confirm direct Funnel access is blocked without the rotated secret:
   ```bash
   curl -i "https://<linux-host>.<tailnet>.ts.net/api/health"   # Expected: HTTP 403 ORIGIN_AUTH_REQUIRED
   curl -i "https://<linux-host>.<tailnet>.ts.net/health"       # Expected: HTTP 403 ORIGIN_AUTH_REQUIRED
   ```

4. Disable Funnel and the disabled Scheduled Task on the old Windows workstation once cutover checks pass:
   ```powershell
   tailscale funnel --https=443 off
   pwsh -NoProfile -File scripts/tunnel/Start-PublicBackend.ps1 -Uninstall
   ```

---

## 6. Daily Backups (14-Day Retention + Optional `rsync`)

Install [`scripts/tunnel/backup-homelab.sh`](../../scripts/tunnel/backup-homelab.sh) as a daily cron job (e.g., `03:00 UTC`):

```bash
chmod +x /opt/atlas-logistics/scripts/tunnel/backup-homelab.sh
sudo mkdir -p /var/backups/atlas-logistics && sudo chown "$USER":"$USER" /var/backups/atlas-logistics
```

Example crontab entry (`crontab -e`):

```cron
0 3 * * * BACKUP_ROOT=/var/backups/atlas-logistics RETENTION_DAYS=14 /opt/atlas-logistics/scripts/tunnel/backup-homelab.sh >> /var/log/atlas-backup.log 2>&1
```

To mirror backups off-host to a NAS or workstation, set `RSYNC_TARGET="backup@nas.tailnet.ts.net:/srv/backups/atlas-logistics"` in the cron command (requires SSH key auth over Tailscale).

---

## 7. Cutover Acceptance Checklist

1. `GET https://atlas-logistics.x-pallares1987.workers.dev/` and `/api/health` without Access redirect (`302`) to Cloudflare Access.
2. Direct `https://<linux-host>.<tailnet>.ts.net/api/health` and `/ws/notifications` without `X-Atlas-Origin-Secret` return `403 ORIGIN_AUTH_REQUIRED`.
3. Authenticated in browser: `/api/health` returns `200` (`database: up`, `redis: up`), login issues same-origin `auth_session` cookie (`HttpOnly; Secure; SameSite=Lax`), writes persist across `docker compose restart backend`.
4. SSE (`/api/events`) and WebSocket (`/ws/notifications`) remain connected >= 5 minutes with heartbeats.
5. Upload/download via `/api/documents/upload` survives `docker compose -f docker-compose.prod.yml up -d --force-recreate backend`.
6. Stopping `backend` leaves the SPA loading from Workers Static Assets while `/api/health` returns `503 SOVEREIGN_ORIGIN_OFFLINE` (`Cache-Control: no-store`).
7. Run [`scripts/tunnel/backup-homelab.sh`](../../scripts/tunnel/backup-homelab.sh) once manually and confirm `prod.db`, `uploads.tar.gz`, and `checksums.sha256` are created cleanly.
8. After 7 days of stable 24/7 operation, delete [`.github/workflows/pages-deploy.yml`](../../.github/workflows/pages-deploy.yml) and mark ADR 0024 superseded.
