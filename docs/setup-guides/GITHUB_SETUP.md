# GitHub Secrets & CI/CD Setup Guide

## Step 1: Generate Secure Secrets

Run these commands to generate secure values for your environment:

### JWT Secret & Cookie Secret (for authentication)
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
# Output: abc123def456abc123def456abc123def456abc123def456abc123def456abc1
```

### Grafana Admin Password
```bash
openssl rand -base64 32
# Output: xK9mP2q5R7sT8uV9wX0yZ1aB2cD3eF4gH5iJ6kL7mN8oP9qR0sT1uV2wX3yZ4a
```

### Database URL (Embedded SQLite or Distributed libSQL/Turso)
```
file:/app/data/prod.db
# Or for Turso cloud:
# libsql://your-db.turso.io
```

## Step 2: Configure GitHub Repository Secrets

1. Go to your GitHub repository
2. Navigate to **Settings** → **Secrets and variables** → **Actions**
3. Click **New repository secret**

Add the following secrets:

### Required Secrets:

| Secret Name | Value | Description |
|---|---|---|
| `JWT_SECRET` | (generated 32+ char hex) | Fastify JWT signing token secret |
| `COOKIE_SECRET` | (generated 32+ char hex) | Fastify cookie signing secret |

### Optional Secrets (for external integrations):

| Secret Name | Value | Description |
|---|---|---|
| `DOCKER_USERNAME` | `xpallares1987-ai` | Docker Hub username (if mirroring from GHCR) |
| `DOCKER_PASSWORD` | (Docker token) | Docker Hub access token |
| `DATABASE_URL` | `file:/app/data/prod.db` | Overrides default SQLite database path |
| `DATABASE_AUTH_TOKEN` | (optional) | Auth token for remote libSQL/Turso clusters |

## Step 3: Set GitHub Secrets via CLI

Or use GitHub CLI for automation:

```bash
# Login to GitHub
gh auth login

# Set secrets for your repository
gh secret set JWT_SECRET --body "$(node -e 'console.log(require("crypto").randomBytes(32).toString("hex"))')"
gh secret set COOKIE_SECRET --body "$(node -e 'console.log(require("crypto").randomBytes(32).toString("hex"))')"

# Verify secrets are set
gh secret list
```

## Step 4: Enable GitHub Actions

1. Go to **Settings** → **Actions** → **General**
2. Ensure "Allow all actions and reusable workflows" is selected
3. Configure "Workflow permissions":
   - ✓ Read repository contents
   - ✓ Write repository contents (for releases)
   - ✓ Write packages (for container registry access)

## Step 5: Configure Container Registry Access

GitHub Actions automatically uses `GITHUB_TOKEN` to push to ghcr.io.

**Verify access:**
```bash
# Authenticate with your GitHub token
echo $GITHUB_TOKEN | docker login ghcr.io -u xpallares1987-ai --password-stdin

# Test push (this will be done by CI/CD)
docker tag my-image:latest ghcr.io/xpallares1987-ai/atlas-logistics:test
docker push ghcr.io/xpallares1987-ai/atlas-logistics:test
```

## Step 6: Test CI/CD Pipeline

### Trigger a build:
```bash
# Make a commit and push to main branch
git add .
git commit -m "trigger ci/cd: test pipeline"
git push origin main

# Watch the workflow
gh run list --workflow=docker-build.yml --limit 5

# Follow real-time logs
gh run view <RUN_ID> --log
```

### Expected workflow stages:
1. ✓ Build frontend image
2. ✓ Build backend image
3. ✓ Build worker image
4. ✓ Push to ghcr.io
5. ✓ Scan for vulnerabilities (Trivy)
6. ✓ Upload security report to GitHub

## Step 7: Deploy to the Production Host

Atlas Logistics runs on a single host with Docker Compose. SQLite allows one writer, so there is no Kubernetes or multi-replica deployment. Secrets live in `.env.production` on the host (never committed).

```bash
# On the production host
cp .env.production.example .env.production   # fill in real values, see Step 8
docker compose -f docker-compose.prod.yml --env-file .env.production pull
docker compose -f docker-compose.prod.yml --env-file .env.production up -d

# Verify
docker compose -f docker-compose.prod.yml ps
curl -f http://localhost:3001/health
```

See `docs/deployment/docker/DOCKER_README.md` for the full Compose workflow and `docs/runbooks/DISASTER_RECOVERY.md` for rollback.

## Step 8: Environment Variables by Deployment

### GitHub Actions Workflow Variables

Edit `.github/workflows/docker-build.yml` to add environment variables:

```yaml
env:
  REGISTRY: ghcr.io
  IMAGE_NAME: ${{ github.repository }}
  NODE_VERSION: 22
  PNPM_VERSION: 11.5.1
```

### Docker Compose Production

Create `.env.production`:
```bash
cp .env.production.example .env.production

# Edit with actual values
NODE_ENV=production
LOG_LEVEL=info
DATABASE_URL=file:/app/data/prod.db
REDIS_URL=redis://redis:6379
JWT_SECRET=$JWT_SECRET
GRAFANA_ADMIN_PASSWORD=$GRAFANA_ADMIN_PASSWORD
```

## Step 9: Verify End-to-End Pipeline

### Test GitHub Actions
```bash
# Trigger workflow by pushing to main
git checkout -b test/ci-cd
echo "# Test CI/CD" >> README.md
git add README.md
git commit -m "test: trigger github actions"
git push origin test/ci-cd

# Open PR and merge to trigger build
# Workflow will automatically run
```

### Verify Container Registry
```bash
# Check images in ghcr.io
docker images | grep atlas-logistics

# Or via GitHub CLI
gh api repos/xpallares1987-ai/atlas-logistics/packages --jq '.[] | select(.name | startswith("atlas-logistics"))'
```

### Test the Production Stack
```bash
docker compose -f docker-compose.prod.yml ps
curl http://localhost:3001/health
curl http://localhost:8080/
```

## Troubleshooting

### GitHub Actions Workflow Fails

**Check logs:**
```bash
gh run list --workflow=docker-build.yml
gh run view <RUN_ID> --log
```

**Common issues:**
- Image not found: Ensure images are built before deploy step
- Authentication failed: Check `GITHUB_TOKEN` has write access to packages
- Trivy scan failed: Fix vulnerabilities or suppress false positives

### Docker Compose Deployment Issues

**Image pull fails:**
```bash
docker login ghcr.io
docker compose -f docker-compose.prod.yml pull
```

**Container restarting:**
```bash
docker compose -f docker-compose.prod.yml logs --tail=100 backend
```

## Security Best Practices

✓ **Rotate secrets regularly:** update `.env.production` on the host, then `docker compose -f docker-compose.prod.yml --env-file .env.production up -d` to recreate the containers.

✓ **Keep `.env.production` out of git** and restrict it to the deploy user (`chmod 600`).

---

**Next Steps:**
1. Generate and add secrets to GitHub
2. Push code to trigger GitHub Actions
3. Verify images are pushed to ghcr.io
4. Deploy on the production host with `docker compose -f docker-compose.prod.yml up -d`
5. Monitor deployment with Prometheus/Grafana
