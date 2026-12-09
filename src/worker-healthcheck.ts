/**
 * @file worker-healthcheck.ts
 * @description Docker HEALTHCHECK entrypoint verifying live worker heartbeat and SQLite connectivity.
 * @module @atlas/api/worker-healthcheck
 * @see {@link src/worker-node.ts}
 */

import { checkDatabaseHealth, closeDatabaseConnection } from "./db/index.js";
import {
  DEFAULT_WORKER_HEARTBEAT_PATH,
  readAndValidateWorkerHealth,
} from "./worker-node.js";

async function runHealthcheck(): Promise<void> {
  const heartbeat = readAndValidateWorkerHealth(DEFAULT_WORKER_HEARTBEAT_PATH);
  if (!heartbeat.ok) {
    console.error(`[Worker Healthcheck] FAIL: ${heartbeat.reason}`);
    process.exit(1);
  }

  const dbOk = await checkDatabaseHealth();
  await closeDatabaseConnection();
  if (!dbOk) {
    console.error("[Worker Healthcheck] FAIL: Database health check failed");
    process.exit(1);
  }

  process.exit(0);
}

runHealthcheck().catch((err: unknown) => {
  console.error("[Worker Healthcheck] FAIL:", err);
  process.exit(1);
});
