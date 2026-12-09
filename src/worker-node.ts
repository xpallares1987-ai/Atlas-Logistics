/**
 * @file worker-node.ts
 * @description Production background worker node entrypoint with fail-fast startup validation,
 * readiness heartbeat persistence, and graceful shutdown handling.
 * @module @atlas/api/worker-node
 * @see {@link docker-compose.prod.yml}
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { loadSecrets } from "./config/secrets.js";
import { logger } from "./config/logger.js";
import {
  db,
  checkDatabaseHealth,
  closeDatabaseConnection,
} from "./db/index.js";
import { connectRedis, redis, USE_MOCK } from "./config/redis.js";
import { startAiParserWorker } from "./pubsub-workers/ai-parser.worker.js";
import { registerAllWorkers } from "./bpm/workers/index.js";
import { startOcrWorker } from "./queues/ocr.queue.js";
import { startAiTaskWorker } from "./bpm/workers/aiWorker.js";

// ============================================================================
// 1. HEALTH HEARTBEAT CONTRACT
// ============================================================================

export const DEFAULT_WORKER_HEARTBEAT_PATH = path.join(
  os.tmpdir(),
  "atlas-worker-health.json",
);
export const DEFAULT_HEARTBEAT_INTERVAL_MS = 15_000;
export const DEFAULT_HEARTBEAT_MAX_AGE_MS = 45_000;

export interface WorkerHealthPayload {
  status: "healthy" | "degraded" | "stopping";
  pid: number;
  updatedAt: string;
  workersStarted: string[];
  dbHealthy: boolean;
  redisReady: boolean;
}

export interface WorkerHealthCheckResult {
  ok: boolean;
  reason?: string;
  payload?: WorkerHealthPayload;
}

export interface WorkerRunnerEntry {
  name: string;
  start: () => unknown | Promise<unknown>;
}

export interface WorkerBootDeps {
  loadSecrets: (projectId?: string) => Promise<void>;
  checkDatabaseHealth: () => Promise<boolean>;
  connectRedis: () => Promise<void>;
  isRedisReady: () => boolean;
  closeDatabaseConnection: () => Promise<void>;
  quitRedis: () => Promise<void>;
  workers: WorkerRunnerEntry[];
  heartbeatPath?: string;
  heartbeatIntervalMs?: number;
  isProduction?: boolean;
  hasDb?: boolean;
  hasRedis?: boolean;
}

export function writeWorkerHeartbeat(
  heartbeatPath: string,
  payload: WorkerHealthPayload,
): void {
  const dir = path.dirname(heartbeatPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${heartbeatPath}.tmp.${process.pid}`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, "utf-8");
  fs.renameSync(tmpPath, heartbeatPath);
}

export function removeWorkerHeartbeat(heartbeatPath: string): void {
  try {
    if (fs.existsSync(heartbeatPath)) {
      fs.unlinkSync(heartbeatPath);
    }
  } catch {
    // Ignore cleanup failures during process teardown
  }
}

function isPidRunning(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return Boolean(
      err &&
      typeof err === "object" &&
      "code" in err &&
      (err as { code?: string }).code === "EPERM",
    );
  }
}

export function readAndValidateWorkerHealth(
  heartbeatPath: string = DEFAULT_WORKER_HEARTBEAT_PATH,
  options: { maxAgeMs?: number; nowMs?: number; checkPid?: boolean } = {},
): WorkerHealthCheckResult {
  const maxAgeMs = options.maxAgeMs ?? DEFAULT_HEARTBEAT_MAX_AGE_MS;
  const nowMs = options.nowMs ?? Date.now();
  const checkPid = options.checkPid !== false;

  if (!fs.existsSync(heartbeatPath)) {
    return { ok: false, reason: "Worker heartbeat file does not exist" };
  }

  let parsed: WorkerHealthPayload;
  try {
    parsed = JSON.parse(
      fs.readFileSync(heartbeatPath, "utf-8"),
    ) as WorkerHealthPayload;
  } catch {
    return { ok: false, reason: "Worker heartbeat JSON is malformed" };
  }

  if (parsed.status !== "healthy") {
    return {
      ok: false,
      reason: `Worker heartbeat status is "${String(parsed.status)}"`,
      payload: parsed,
    };
  }

  if (!parsed.dbHealthy) {
    return {
      ok: false,
      reason: "Worker database health flag is false",
      payload: parsed,
    };
  }

  if (
    !Array.isArray(parsed.workersStarted) ||
    parsed.workersStarted.length === 0
  ) {
    return {
      ok: false,
      reason: "No background workers recorded in heartbeat",
      payload: parsed,
    };
  }

  const updatedMs = Date.parse(parsed.updatedAt);
  if (!Number.isFinite(updatedMs) || nowMs - updatedMs > maxAgeMs) {
    return {
      ok: false,
      reason: "Worker heartbeat timestamp is stale",
      payload: parsed,
    };
  }

  if (checkPid && !isPidRunning(parsed.pid)) {
    return {
      ok: false,
      reason: `Worker process PID ${parsed.pid} is not alive`,
      payload: parsed,
    };
  }

  return { ok: true, payload: parsed };
}

// ============================================================================
// 2. BOOTSTRAP & FAIL-FAST WORKER LIFECYCLE
// ============================================================================

export async function bootWorkerNode(deps: WorkerBootDeps): Promise<{
  workersStarted: string[];
  heartbeatTimer: NodeJS.Timeout | null;
  stop: () => Promise<boolean>;
}> {
  const heartbeatPath = deps.heartbeatPath ?? DEFAULT_WORKER_HEARTBEAT_PATH;
  const heartbeatIntervalMs =
    deps.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;
  const isProduction =
    deps.isProduction ?? process.env.NODE_ENV === "production";
  const hasDb = deps.hasDb ?? Boolean(db);
  const hasRedis = deps.hasRedis ?? Boolean(redis);

  logger.info("Initializing Worker Node...");
  await deps.loadSecrets(process.env.GOOGLE_CLOUD_PROJECT || "atlas-logistics");

  if (hasDb) {
    logger.info("Testing database connectivity...");
    const isHealthy = await deps.checkDatabaseHealth();
    if (!isHealthy) {
      throw new Error("Database health check failed");
    }
    logger.info("Database connection validated");
  }

  await deps.connectRedis();

  logger.info("Starting background workers...");
  const workersStarted: string[] = [];
  const failedWorkers: Array<{ name: string; error: unknown }> = [];

  for (const worker of deps.workers) {
    try {
      logger.info(`Starting ${worker.name}...`);
      const started = await worker.start();
      if (started !== null && started !== false) {
        workersStarted.push(worker.name);
        logger.info(`${worker.name} started successfully`);
      } else {
        logger.warn(`${worker.name} skipped by runtime configuration`);
      }
    } catch (error) {
      logger.error({ err: error }, `Failed to start ${worker.name}`);
      failedWorkers.push({ name: worker.name, error });
    }
  }

  if (isProduction && failedWorkers.length > 0) {
    const names = failedWorkers.map((w) => w.name).join(", ");
    throw new Error(
      `FATAL: Background worker initialization failed in production (${names})`,
    );
  }

  if (workersStarted.length === 0) {
    throw new Error("FATAL: Zero background workers started.");
  }

  const emitHeartbeat = async (): Promise<void> => {
    const dbOk = hasDb
      ? await deps.checkDatabaseHealth().catch(() => false)
      : true;
    const redisOk = hasRedis ? deps.isRedisReady() : true;
    writeWorkerHeartbeat(heartbeatPath, {
      status: dbOk && redisOk ? "healthy" : "degraded",
      pid: process.pid,
      updatedAt: new Date().toISOString(),
      workersStarted,
      dbHealthy: dbOk,
      redisReady: redisOk,
    });
  };

  await emitHeartbeat();
  const heartbeatTimer = setInterval(() => {
    void emitHeartbeat();
  }, heartbeatIntervalMs);
  if (typeof heartbeatTimer.unref === "function") {
    heartbeatTimer.unref();
  }

  logger.info("Worker Node is running and waiting for jobs.");

  const stop = async (): Promise<boolean> => {
    clearInterval(heartbeatTimer);
    removeWorkerHeartbeat(heartbeatPath);
    let clean = true;
    if (hasRedis) {
      try {
        await deps.quitRedis();
        logger.info("Redis connection closed.");
      } catch (err) {
        logger.warn({ err }, "Error closing Redis connection");
        clean = false;
      }
    }
    if (hasDb) {
      try {
        await deps.closeDatabaseConnection();
        logger.info("Database connection closed.");
      } catch (closeError) {
        logger.warn({ err: closeError }, "Error closing database connection");
        clean = false;
      }
    }
    return clean;
  };

  return { workersStarted, heartbeatTimer, stop };
}

export async function startWorkerNode(): Promise<void> {
  const runtime = await bootWorkerNode({
    loadSecrets,
    checkDatabaseHealth,
    connectRedis,
    isRedisReady: () => USE_MOCK || redis.status === "ready",
    closeDatabaseConnection,
    quitRedis: async () => {
      await redis.quit();
    },
    workers: [
      {
        name: "AI Parser Worker",
        start: () => startAiParserWorker(),
      },
      {
        name: "BPM Workers",
        start: () => registerAllWorkers(),
      },
      {
        name: "OCR Worker",
        start: () => startOcrWorker(),
      },
      {
        name: "AI Task Worker",
        start: () => {
          startAiTaskWorker();
        },
      },
    ],
  });

  const shutdown = async (signal: string) => {
    logger.info(`Received ${signal}. Shutting down worker node gracefully...`);
    const clean = await runtime.stop();
    if (!clean) {
      logger.warn("Shutdown completed with errors, but process exiting.");
      process.exit(1);
    }
    logger.info("Graceful shutdown completed successfully.");
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

const isDirectExecution =
  typeof process.argv[1] === "string" &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectExecution) {
  startWorkerNode().catch((err) => {
    logger.error({ err }, "Failed to start Worker Node");
    removeWorkerHeartbeat(DEFAULT_WORKER_HEARTBEAT_PATH);
    process.exit(1);
  });
}
