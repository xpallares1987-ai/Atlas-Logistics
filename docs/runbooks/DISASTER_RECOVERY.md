# Disaster Recovery & Rollback Procedures

## Overview

This document covers rollback strategies, disaster recovery procedures, and backup/restore operations for Atlas Logistics.

## Table of Contents

1. [Rollback Procedures](#rollback-procedures)
2. [Database Backup & Restore](#database-backup--restore)
3. [Disaster Recovery Runbook](#disaster-recovery-runbook)
4. [Backup Strategy](#backup-strategy)
5. [RTO/RPO Targets](#rtorpo-targets)

---

## Rollback Procedures

Atlas Logistics runs on a single host with Docker Compose (`docker-compose.prod.yml`). SQLite allows one writer, so there is no multi-replica or Kubernetes deployment to roll back.

### Docker Compose Rollback

Images in `docker-compose.prod.yml` are pinned by digest. To roll back, return the file to the last known-good digests and recreate the containers:

```bash
# 1. Take a database snapshot first (migrations may have run on the new version)
sqlite3 data/prod.db ".backup 'data/backups/pre_rollback_$(date +%Y%m%d_%H%M%S).db'"

# 2. Restore the previous image digests (or edit the image: lines by hand)
git log --oneline -- docker-compose.prod.yml
git checkout <GOOD_COMMIT> -- docker-compose.prod.yml

# 3. Pull and recreate the services
docker compose -f docker-compose.prod.yml --env-file .env.production pull
docker compose -f docker-compose.prod.yml --env-file .env.production up -d

# 4. Verify services are healthy
docker compose -f docker-compose.prod.yml ps
docker compose -f docker-compose.prod.yml logs --tail=100 backend
```

If the newer version applied a migration the old one cannot read, restore the snapshot from step 1 (see Database Restore below) before step 3.

---

## Database Backup & Restore (SQLite WAL Mode)

### SQLite Online Backup & Snapshots

Because Atlas Logistics utilizes embedded SQLite with WAL mode, backups are zero-overhead, crash-consistent, and file-based.

#### 1. Hot Backup using SQLite Online Backup API
To safely create an atomic snapshot without interrupting live read/write transactions:

```bash
# Safely snapshot live production database
sqlite3 data/prod.db ".backup 'data/backups/atlas_backup_$(date +%Y%m%d_%H%M%S).db'"
```

#### 2. Native SQLite VACUUM INTO
Alternatively, use SQLite's native `VACUUM INTO` command for a defragmented, compact snapshot:

```bash
sqlite3 data/prod.db "VACUUM INTO 'data/backups/atlas_vacuum_$(date +%Y%m%d_%H%M%S).db';"
```

#### 3. WAL Checkpoint Flush (Pre-Maintenance)
Before taking cold filesystem copies or performing server maintenance:

```bash
# Truncate WAL log files back into the primary database file
sqlite3 data/prod.db "PRAGMA wal_checkpoint(TRUNCATE);"
```

---

### Database Restore & Integrity Verification

#### 1. Restore from Snapshot
```bash
# 1. Stop backend services
docker compose -f docker-compose.prod.yml stop backend worker

# 2. Archive current database state
cp data/prod.db data/prod.db.bak.$(date +%Y%m%d_%H%M%S)

# 3. Restore chosen backup snapshot
cp data/backups/atlas_backup_20261114_060000.db data/prod.db

# 4. Remove stale WAL files if present
rm -f data/prod.db-wal data/prod.db-shm

# 5. Verify restored database integrity
sqlite3 data/prod.db "PRAGMA integrity_check;"
sqlite3 data/prod.db "PRAGMA foreign_key_check;"

# 6. Restart backend services
docker compose -f docker-compose.prod.yml start backend worker
```

#### 2. Replay & Migration Check
After restore, verify that migration snapshots are in parity:

```bash
pnpm run audit:ddl-drift
```
### Redis Backup & Restore

#### Redis RDB Backup (Point-in-Time)
```bash
# Trigger Redis snapshot
docker exec -it atlas-redis-prod redis-cli BGSAVE

# Wait for save to complete
docker exec -it atlas-redis-prod redis-cli LASTSAVE

# Export RDB file
docker cp atlas-redis-prod:/data/dump.rdb ./redis-backup.rdb
```

#### Redis Restore
```bash
# Copy RDB file back to redis container
docker cp ./redis-backup.rdb atlas-redis-prod:/data/dump.rdb

# Restart redis container to load snapshot
docker restart atlas-redis-prod
```

#### Redis Persistence Verification
```bash
# Check AOF (Append-Only File) is enabled
docker exec -it atlas-redis-prod redis-cli CONFIG GET appendonly

# Monitor AOF rewrite
docker exec -it atlas-redis-prod redis-cli INFO persistence
```

---

## Disaster Recovery Runbook

### Scenario 1: Service Outage (Container Failure)

**Symptoms:** Container exits with non-zero code or healthcheck fails

**Recovery Steps:**
```bash
# 1. Check container status
docker compose -f docker-compose.prod.yml ps

# 2. Review logs to identify root cause
docker compose -f docker-compose.prod.yml logs --tail=200 backend

# 3. Restart container
docker compose -f docker-compose.prod.yml restart backend

# 4. Verify healthcheck passes
docker compose -f docker-compose.prod.yml ps
```

### Scenario 2: Database Integrity Issues

**Symptoms:** Database query errors, foreign key constraint violations, lock timeouts

**Recovery Steps:**
```bash
# 1. Take snapshot of current state immediately
sqlite3 data/prod.db ".backup 'data/backups/corrupted_state_$(date +%Y%m%d_%H%M%S).db'"

# 2. Check SQLite database integrity and foreign keys
sqlite3 data/prod.db "PRAGMA integrity_check;"
sqlite3 data/prod.db "PRAGMA foreign_key_check;"

# 3. If checkpoint deadlock occurs, force truncate checkpoint
sqlite3 data/prod.db "PRAGMA wal_checkpoint(TRUNCATE);"

# 4. If corruption is confirmed, restore from verified snapshot (see Database Restore above)

# 5. Run DDL drift and migrations check
pnpm run audit:ddl-drift
```

### Scenario 3: Host Failure

**Symptoms:** The server is unreachable or its disk is lost

**Recovery Steps:**
```bash
# 1. Provision a replacement host with Docker and clone the repository
# 2. Restore .env.production from the secrets backup
# 3. Restore the latest off-host SQLite snapshot into the backend_data volume as prod.db
#    (then run the integrity checks from "Database Restore" above)
# 4. Start the stack
docker compose -f docker-compose.prod.yml --env-file .env.production up -d
docker compose -f docker-compose.prod.yml ps
```

### Scenario 4: Data Loss in Redis Queue

**Symptoms:** Stuck jobs, queue corruption, jobs disappearing

**Recovery Steps:**
```bash
# 1. Assess queue status
docker exec -it atlas-redis-prod redis-cli INFO stats

# 2. If the queue is corrupted, flush it
docker exec -it atlas-redis-prod redis-cli FLUSHDB

# 3. Restart the worker so it reconnects with a clean queue
docker compose -f docker-compose.prod.yml restart worker

# 4. Monitor queue recovery
docker compose -f docker-compose.prod.yml logs -f worker
```

---

## Backup Strategy

### Backup Schedule

| Component | Type | Frequency | Retention | Location |
|-----------|------|-----------|-----------|----------|
| SQLite (`prod.db`) | Hot snapshot (`.backup` / `VACUUM INTO`) | Daily (2 AM UTC) | 30 days | `data/backups/` + S3 |
| Redis | AOF + RDB snapshot | Hourly | 7 days | Volume + S3 |
| Application config | Git commits | On change | ∞ | GitHub |
| Secrets | Encrypted backup | Weekly | 365 days | Key vault + local `.env.local` |
| Prometheus data | TSDB | Daily retention | 30 days | Docker Volume |

### Backup Locations

**Primary:** Local persistent directory (`data/backups/`)  
**Secondary:** Encrypted object storage (off-site S3 / Cloud Storage)  
**Tertiary:** Git repository (code/config only)

### Backup Verification

```bash
# Exercises VACUUM INTO backup, integrity, FK and row parity, and restore
pnpm run test:backup-restore
```

---

## RTO/RPO Targets

| Scenario | RTO | RPO | Strategy |
|----------|-----|-----|----------|
| Container crash | 5 minutes | 0 | `restart: always` + healthchecks |
| Database failure | 30 minutes | 5 minutes | Automated backups + restore |
| Host loss | 2 hours | Last off-host backup | Rebuild host + restore snapshot |

### Achieving RTO/RPO Targets

**RTO (Recovery Time Objective):**
- Container restart: `restart: always` in `docker-compose.prod.yml`
- Healthchecks mark unhealthy containers within ~90s (30s interval, 3 retries)

**RPO (Recovery Point Objective):**
- Redis persistence: AOF fsync every second
- SQLite: WAL mode with immediate fsync and transactional outbox persistence
- Application: ACID transactions ensure zero loss of committed state

---

## Testing Disaster Recovery

### Monthly DR Drill

```bash
# 1. Snapshot current live database
sqlite3 data/prod.db ".backup 'data/backups/dr_drill_$(date +%Y%m%d).db'"

# 2. Verify snapshot integrity
sqlite3 "data/backups/dr_drill_$(date +%Y%m%d).db" "PRAGMA integrity_check;"
sqlite3 "data/backups/dr_drill_$(date +%Y%m%d).db" "PRAGMA foreign_key_check;"

# 3. Simulate restoration on scratch directory
mkdir -p data/scratch
cp "data/backups/dr_drill_$(date +%Y%m%d).db" data/scratch/test.db
sqlite3 data/scratch/test.db "SELECT count(*) FROM scm_shipments_v1;"

# 4. Clean up scratch
rm -rf data/scratch

# 5. Document results
echo "DR Test: $(date) - Status: PASS" >> DR-TEST-LOG.md
```

---

## Post-Incident Review

After any major incident, document:

1. **Timeline:** When did the incident start and end?
2. **Root Cause:** What was the underlying cause?
3. **Impact:** How many users/services were affected?
4. **Detection:** How was the incident discovered?
5. **Response:** What was the recovery procedure?
6. **Prevention:** How do we prevent this in the future?

**Template:**
```markdown
## Incident: [Title]
- **Date:** 2025-01-15
- **Duration:** 15 minutes
- **Severity:** High
- **Root Cause:** OOM in backend container
- **Impact:** 500 users affected
- **Resolution:** Increased memory limit to 2Gi
- **Post-Action:** Auto-scale memory based on utilization
```

---

**Need help?** Contact the DevOps team or see `docs/deployment/docker/DOCKER_README.md`.
