/**
 * @file offline-sync-batch.ts
 * @description Applies the offline mutation queue (`packages/shared/src/syncManager.ts`) sent to
 * POST /api/sync/batch. Each job is replayed as the matching live API request with the caller's own
 * credentials, so the same validation, RBAC and tenant checks apply as when the user was online.
 * @module @atlas/api/services/sync/offline-sync-batch
 */

import type { FastifyInstance, FastifyRequest } from "fastify";

/** Most jobs accepted in one batch; the client sends its whole pending queue. */
export const MAX_SYNC_BATCH_JOBS = 100;

export interface OfflineSyncJob {
  id?: unknown;
  entity?: unknown;
  action?: unknown;
  payload?: unknown;
}

export interface OfflineSyncResult {
  id: number | string;
  status: "COMPLETED" | "FAILED";
  httpStatus?: number;
  error?: string;
}

interface LiveRequest {
  method: "POST" | "PUT";
  url: string;
  payload: Record<string, unknown>;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * Maps a queued job to the live endpoint the UI calls when it is online.
 * Returns an error string for jobs this server cannot apply.
 */
export function toLiveRequest(job: OfflineSyncJob): LiveRequest | string {
  const payload = asRecord(job.payload);
  if (!payload) return "Job payload must be an object";

  if (job.entity === "warehouseInventory" && job.action === "CREATE") {
    return {
      method: "POST",
      url: "/api/operations/warehouse/inventory",
      payload: { items: [payload] },
    };
  }

  if (job.entity === "warehouseTraffic" && job.action === "UPDATE") {
    const id = payload.id;
    if (typeof id !== "string" || id.trim() === "") {
      return "warehouseTraffic update needs the record id";
    }
    return {
      method: "PUT",
      url: `/api/operations/warehouse/traffic/${encodeURIComponent(id)}`,
      payload: {
        status: payload.status,
        assignedDock: payload.assignedDock,
        eta: payload.eta,
      },
    };
  }

  return `Unsupported offline job: ${String(job.entity)} ${String(job.action)}`;
}

function errorFrom(body: string): string | undefined {
  try {
    const parsed = JSON.parse(body) as { error?: unknown; message?: unknown };
    const msg = parsed.error ?? parsed.message;
    return typeof msg === "string" ? msg : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Applies the jobs in queue order and reports one result per job id. A job
 * that the live endpoint refuses is FAILED (with its HTTP status), so the
 * client stops retrying it instead of believing it was saved.
 */
export async function applyOfflineSyncBatch(
  server: FastifyInstance,
  request: FastifyRequest,
  jobs: OfflineSyncJob[],
): Promise<OfflineSyncResult[]> {
  const forwarded: Record<string, string> = {
    "content-type": "application/json",
  };
  for (const name of ["authorization", "cookie", "x-station-context"]) {
    const value = request.headers[name];
    if (typeof value === "string") forwarded[name] = value;
  }

  const results: OfflineSyncResult[] = [];
  for (const job of jobs) {
    const id =
      typeof job.id === "number" || typeof job.id === "string" ? job.id : "";
    const live = toLiveRequest(job);
    if (typeof live === "string") {
      results.push({ id, status: "FAILED", httpStatus: 400, error: live });
      continue;
    }
    const res = await server.inject({
      method: live.method,
      url: live.url,
      headers: forwarded,
      payload: live.payload,
    });
    if (res.statusCode >= 200 && res.statusCode < 300) {
      results.push({ id, status: "COMPLETED", httpStatus: res.statusCode });
    } else {
      results.push({
        id,
        status: "FAILED",
        httpStatus: res.statusCode,
        error: errorFrom(res.body) ?? `HTTP ${res.statusCode}`,
      });
    }
  }
  return results;
}
