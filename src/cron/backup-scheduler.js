// src/cron/backup-scheduler.js
// Runs the backup script on a daily schedule using node-cron.

import cron from "node-cron";
import { execFile } from "node:child_process";
import path from "node:path";
import { logger } from "../config/logger.js";
import {
  backupSuccess,
  backupFailure,
  backupDuration,
} from "../monitoring/backupMetrics.js";

// Schedule: configurable via BACKUP_CRON_SCHEDULE, default every day at 00:00 (midnight)
const schedule = process.env.BACKUP_CRON_SCHEDULE || "0 0 * * *";

let scheduledBackupTask = null;

if (process.env.NODE_ENV !== "test") {
  scheduledBackupTask = cron.schedule(schedule, () => {
    logger.info("Starting scheduled backup");
    const backupScript = path.resolve(
      process.cwd(),
      "src/scripts/backup-db.js",
    );
    const endTimer = backupDuration.startTimer();
    execFile(process.execPath, [backupScript], (error, stdout, stderr) => {
      if (error) {
        logger.error({ err: error }, "Backup script failed");
        backupFailure.inc();
        endTimer();
        return;
      }
      if (stdout)
        logger.info({ stdout: stdout.trim() }, "Backup script output");
      if (stderr)
        logger.error({ stderr: stderr.trim() }, "Backup script stderr");
      logger.info("Scheduled backup completed");
      backupSuccess.inc();
      endTimer();
    });
  });

  logger.info({ schedule }, "Backup scheduler started");
}

export function stopBackupScheduler() {
  if (scheduledBackupTask) {
    try {
      scheduledBackupTask.stop();
    } catch {}
    scheduledBackupTask = null;
  }
}
