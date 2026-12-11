/**
 * @file outbox-relay-scheduler.ts
 * @description In-process SQLite WAL transactional outbox relay scheduler for server.ts.
 * Combines immediate post-commit nudging (debounced so active transactions finish committing)
 * with a low-overhead fallback poll loop and graceful shutdown draining.
 * @module @atlas/scm/kernel/outbox-relay-scheduler
 * @see {@link docs/adr/0082-unified-operational-cohesion-event-backbone.md}
 */

import { logger } from "../../config/logger.js";
import { outboxBus } from "./outbox-bus.js";

// ============================================================================
// 1. TYPES & DEFAULTS
// ============================================================================

export interface OutboxRelaySchedulerOptions {
  /** Fallback polling interval in milliseconds (default: 2000ms). */
  pollIntervalMs?: number;
  /** Debounce window after an enqueue nudge so active DB transactions commit first (default: 50ms). */
  nudgeDebounceMs?: number;
}

export interface OutboxRelayRunSummary {
  relayedEventsCount: number;
  consumerDeliveriesCount: number;
  failedEventsCount: number;
}

export interface OutboxRelaySchedulerStatus {
  running: boolean;
  inFlight: boolean;
  pollIntervalMs: number;
  nudgeDebounceMs: number;
  lastRunAt: string | null;
  lastSummary: OutboxRelayRunSummary | null;
  totalRelayed: number;
  totalFailed: number;
}

const DEFAULT_POLL_INTERVAL_MS = 2000;
const DEFAULT_NUDGE_DEBOUNCE_MS = 50;

// ============================================================================
// 2. IN-PROCESS OUTBOX RELAY SCHEDULER
// ============================================================================

export class OutboxRelayScheduler {
  private running = false;
  private pollIntervalMs = DEFAULT_POLL_INTERVAL_MS;
  private nudgeDebounceMs = DEFAULT_NUDGE_DEBOUNCE_MS;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private nudgeTimer: ReturnType<typeof setTimeout> | null = null;
  private unsubscribeEnqueue: (() => void) | null = null;
  private inFlightPromise: Promise<OutboxRelayRunSummary> | null = null;
  private rerunRequested = false;

  private lastRunAt: string | null = null;
  private lastSummary: OutboxRelayRunSummary | null = null;
  private totalRelayed = 0;
  private totalFailed = 0;

  /**
   * Starts the in-process outbox relay scheduler (idempotent).
   */
  public start(options?: OutboxRelaySchedulerOptions): void {
    if (this.running) {
      return;
    }

    this.pollIntervalMs = Math.max(
      250,
      options?.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
    );
    this.nudgeDebounceMs = Math.max(
      0,
      options?.nudgeDebounceMs ?? DEFAULT_NUDGE_DEBOUNCE_MS,
    );
    this.running = true;

    this.unsubscribeEnqueue = outboxBus.registerEnqueueListener(() => {
      this.nudge();
    });

    this.pollTimer = setInterval(() => {
      void this.runOnce();
    }, this.pollIntervalMs);
    this.pollTimer.unref?.();

    // Perform an initial drain for any events left PENDING before restart
    this.nudge();

    logger.info(
      {
        pollIntervalMs: this.pollIntervalMs,
        nudgeDebounceMs: this.nudgeDebounceMs,
      },
      "OutboxRelayScheduler started (ADR 0082)",
    );
  }

  /**
   * Schedules a near-immediate coalesced relay pass after a domain write enqueues events.
   */
  public nudge(): void {
    if (!this.running) {
      return;
    }

    if (this.inFlightPromise) {
      this.rerunRequested = true;
      return;
    }

    if (this.nudgeTimer) {
      return;
    }

    this.nudgeTimer = setTimeout(() => {
      this.nudgeTimer = null;
      void this.runOnce();
    }, this.nudgeDebounceMs);
    this.nudgeTimer.unref?.();
  }

  /**
   * Executes a single-flight relay pass against `outboxBus.relayPendingEvents()`.
   * Concurrent callers share the active promise; if nudged mid-flight, one follow-up pass runs.
   */
  public async runOnce(): Promise<OutboxRelayRunSummary> {
    if (this.inFlightPromise) {
      this.rerunRequested = true;
      return this.inFlightPromise;
    }

    const exec = (async (): Promise<OutboxRelayRunSummary> => {
      try {
        const summary = await outboxBus.relayPendingEvents();
        this.lastRunAt = new Date().toISOString();
        this.lastSummary = summary;
        this.totalRelayed += summary.relayedEventsCount;
        this.totalFailed += summary.failedEventsCount;
        return summary;
      } catch (err: unknown) {
        logger.error({ err }, "OutboxRelayScheduler relay pass failed");
        return {
          relayedEventsCount: 0,
          consumerDeliveriesCount: 0,
          failedEventsCount: 0,
        };
      } finally {
        this.inFlightPromise = null;
        if (this.running && this.rerunRequested) {
          this.rerunRequested = false;
          this.nudge();
        }
      }
    })();

    this.inFlightPromise = exec;
    return exec;
  }

  /**
   * Stops timers, detaches the enqueue hook, and waits for any active relay pass to finish.
   */
  public async stop(): Promise<void> {
    this.running = false;
    this.rerunRequested = false;

    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }

    if (this.nudgeTimer) {
      clearTimeout(this.nudgeTimer);
      this.nudgeTimer = null;
    }

    if (this.unsubscribeEnqueue) {
      this.unsubscribeEnqueue();
      this.unsubscribeEnqueue = null;
    }

    if (this.inFlightPromise) {
      await this.inFlightPromise;
    }

    logger.info("OutboxRelayScheduler stopped cleanly");
  }

  /**
   * Returns a live telemetry snapshot of the scheduler.
   */
  public getStatus(): OutboxRelaySchedulerStatus {
    return {
      running: this.running,
      inFlight: this.inFlightPromise !== null,
      pollIntervalMs: this.pollIntervalMs,
      nudgeDebounceMs: this.nudgeDebounceMs,
      lastRunAt: this.lastRunAt,
      lastSummary: this.lastSummary,
      totalRelayed: this.totalRelayed,
      totalFailed: this.totalFailed,
    };
  }
}

export const outboxRelayScheduler = new OutboxRelayScheduler();
