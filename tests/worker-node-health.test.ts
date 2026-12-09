/**
 * @file worker-node-health.test.ts
 * @description Unit tests verifying fail-fast worker registration, boot failure behavior,
 * and readiness heartbeat validation for the production worker node.
 * @module @atlas/tests/worker-node-health
 * @see {@link src/worker-node.ts}
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  bootWorkerNode,
  readAndValidateWorkerHealth,
  writeWorkerHeartbeat,
} from "../src/worker-node.js";
import { registerAllWorkers, workers } from "../src/bpm/workers/index.js";

describe("Worker Node Fail-Fast Startup & Health Heartbeat (AUD-A03)", () => {
  let tempDir: string;
  let heartbeatPath: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-worker-test-"));
    heartbeatPath = path.join(tempDir, "atlas-worker-health.json");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("validates a fresh healthy heartbeat and rejects missing, stale, or dead-PID heartbeats", () => {
    expect(readAndValidateWorkerHealth(heartbeatPath).ok).toBe(false);

    const nowMs = Date.now();
    writeWorkerHeartbeat(heartbeatPath, {
      status: "healthy",
      pid: process.pid,
      updatedAt: new Date(nowMs).toISOString(),
      workersStarted: ["BPM Workers"],
      dbHealthy: true,
      redisReady: true,
    });
    expect(
      readAndValidateWorkerHealth(heartbeatPath, { nowMs, checkPid: true }).ok,
    ).toBe(true);

    writeWorkerHeartbeat(heartbeatPath, {
      status: "healthy",
      pid: process.pid,
      updatedAt: new Date(nowMs - 60_000).toISOString(),
      workersStarted: ["BPM Workers"],
      dbHealthy: true,
      redisReady: true,
    });
    const stale = readAndValidateWorkerHealth(heartbeatPath, {
      nowMs,
      maxAgeMs: 45_000,
    });
    expect(stale.ok).toBe(false);
    expect(stale.reason).toContain("stale");

    writeWorkerHeartbeat(heartbeatPath, {
      status: "degraded",
      pid: process.pid,
      updatedAt: new Date(nowMs).toISOString(),
      workersStarted: ["BPM Workers"],
      dbHealthy: true,
      redisReady: false,
    });
    expect(readAndValidateWorkerHealth(heartbeatPath, { nowMs }).ok).toBe(
      false,
    );

    writeWorkerHeartbeat(heartbeatPath, {
      status: "healthy",
      pid: 999_999_999,
      updatedAt: new Date(nowMs).toISOString(),
      workersStarted: ["BPM Workers"],
      dbHealthy: true,
      redisReady: true,
    });
    const dead = readAndValidateWorkerHealth(heartbeatPath, {
      nowMs,
      checkPid: true,
    });
    expect(dead.ok).toBe(false);
  });

  it("fails fast in production when any background worker throws during boot", async () => {
    await expect(
      bootWorkerNode({
        loadSecrets: async () => {},
        checkDatabaseHealth: async () => true,
        connectRedis: async () => {},
        isRedisReady: () => true,
        closeDatabaseConnection: async () => {},
        quitRedis: async () => {},
        heartbeatPath,
        isProduction: true,
        hasDb: true,
        hasRedis: true,
        workers: [
          { name: "AI Parser Worker", start: async () => true },
          {
            name: "OCR Worker",
            start: () => {
              throw new Error("Redis connection refused");
            },
          },
        ],
      }),
    ).rejects.toThrow(/worker initialization failed in production/i);
  });

  it("writes healthy heartbeat when workers start and removes it cleanly on stop()", async () => {
    const runtime = await bootWorkerNode({
      loadSecrets: async () => {},
      checkDatabaseHealth: async () => true,
      connectRedis: async () => {},
      isRedisReady: () => true,
      closeDatabaseConnection: async () => {},
      quitRedis: async () => {},
      heartbeatPath,
      heartbeatIntervalMs: 60_000,
      isProduction: true,
      hasDb: true,
      hasRedis: true,
      workers: [{ name: "BPM Workers", start: () => ({ registeredCount: 1 }) }],
    });

    expect(runtime.workersStarted).toEqual(["BPM Workers"]);
    expect(readAndValidateWorkerHealth(heartbeatPath).ok).toBe(true);

    const clean = await runtime.stop();
    expect(clean).toBe(true);
    expect(fs.existsSync(heartbeatPath)).toBe(false);
  });

  it("throws from registerAllWorkers() if any individual worker fails registration", () => {
    const target = workers[0];
    const spy = vi.spyOn(target, "register").mockImplementationOnce(() => {
      throw new Error("worker registration failure");
    });

    expect(() => registerAllWorkers()).toThrow(/Failed to register 1\//);
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
