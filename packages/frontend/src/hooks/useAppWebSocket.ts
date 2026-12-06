import { useEffect, useRef, useCallback } from "react";
import { withSseTicket } from "@atlas/shared";
import { resolveApiUrl } from "./useApiQuery";

export interface AppWebSocketOptions<T = unknown> {
  onMessage?: (data: T, rawEvent: MessageEvent) => void;
  onOpen?: () => void;
  onClose?: (event: CloseEvent) => void;
  onError?: (event: Event) => void;
  autoReconnect?: boolean;
  heartbeatIntervalMs?: number;
  heartbeatMessage?: string | object;
  enabled?: boolean;
}

export const WS_INITIAL_RETRY_DELAY_MS = 2000;
export const WS_MAX_RETRY_DELAY_MS = 60000;
export const WS_MAX_RECONNECT_ATTEMPTS = 6;
const HEALTH_CHECK_CACHE_TTL_MS = 5000;
const HEALTH_CHECK_TIMEOUT_MS = 4000;

interface HealthCacheEntry {
  url: string;
  healthy: boolean;
  checkedAt: number;
}

let healthCache: HealthCacheEntry | null = null;
let healthCheckInFlight: { url: string; promise: Promise<boolean> } | null =
  null;

export function resetHealthCheckCache(): void {
  healthCache = null;
  healthCheckInFlight = null;
}

export function isNavigatorOnline(): boolean {
  return typeof navigator === "undefined" || navigator.onLine !== false;
}

export function computeReconnectDelayMs(
  attempt: number,
  baseDelayMs: number = WS_INITIAL_RETRY_DELAY_MS,
  maxDelayMs: number = WS_MAX_RETRY_DELAY_MS,
): number {
  const safeAttempt = Math.max(1, attempt);
  return Math.min(baseDelayMs * Math.pow(2, safeAttempt - 1), maxDelayMs);
}

export interface HealthCheckOptions {
  bypassCache?: boolean;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export async function checkBackendHealth(
  healthUrl: string,
  options: HealthCheckOptions = {},
): Promise<boolean> {
  if (!isNavigatorOnline()) {
    return false;
  }

  const {
    bypassCache = false,
    timeoutMs = HEALTH_CHECK_TIMEOUT_MS,
    fetchImpl = fetch,
  } = options;

  if (!bypassCache) {
    if (
      healthCache &&
      healthCache.url === healthUrl &&
      Date.now() - healthCache.checkedAt < HEALTH_CHECK_CACHE_TTL_MS
    ) {
      return healthCache.healthy;
    }
    if (healthCheckInFlight && healthCheckInFlight.url === healthUrl) {
      return healthCheckInFlight.promise;
    }
  }

  const probe = (async () => {
    const controller =
      typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller
      ? setTimeout(() => controller.abort(), timeoutMs)
      : null;

    try {
      const res = await fetchImpl(healthUrl, {
        method: "GET",
        credentials: "include",
        ...(controller ? { signal: controller.signal } : {}),
      });
      const healthy = res.ok;
      healthCache = { url: healthUrl, healthy, checkedAt: Date.now() };
      return healthy;
    } catch {
      healthCache = { url: healthUrl, healthy: false, checkedAt: Date.now() };
      return false;
    } finally {
      if (timer) clearTimeout(timer);
    }
  })();

  if (!bypassCache) {
    healthCheckInFlight = { url: healthUrl, promise: probe };
    try {
      return await probe;
    } finally {
      if (healthCheckInFlight?.promise === probe) {
        healthCheckInFlight = null;
      }
    }
  }

  return probe;
}

export function resolveWebSocketUrl(
  path: string,
  apiUrl?: string,
  windowLocation?: { protocol: string; host: string },
): string {
  if (path.startsWith("ws://") || path.startsWith("wss://")) {
    return path;
  }
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  const trimmedBase = apiUrl?.trim().replace(/\/+$/, "");
  if (trimmedBase) {
    const baseWithoutApi = trimmedBase.endsWith("/api")
      ? trimmedBase.slice(0, -4)
      : trimmedBase;
    return baseWithoutApi.replace(/^http/, "ws") + cleanPath;
  }
  const protocol = windowLocation?.protocol === "https:" ? "wss:" : "ws:";
  const host = windowLocation?.host || "localhost:3000";
  return `${protocol}//${host}${cleanPath}`;
}

export function useAppWebSocket<T = unknown>(
  path: string,
  options: AppWebSocketOptions<T> = {},
) {
  const {
    onMessage,
    onOpen,
    onClose,
    onError,
    autoReconnect = true,
    heartbeatIntervalMs = 25000,
    heartbeatMessage = { type: "PING" },
    enabled = true,
  } = options;

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const heartbeatTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const reconnectAttemptsRef = useRef(0);
  const isMountedRef = useRef(true);

  // Store latest handlers in ref (escape-hatch pattern) so effect never tears down
  // when component props/callbacks change
  const handlersRef = useRef({ onMessage, onOpen, onClose, onError });
  handlersRef.current = { onMessage, onOpen, onClose, onError };

  const getWsUrl = useCallback((relativeOrAbsolute: string) => {
    const loc = typeof window !== "undefined" ? window.location : undefined;
    const apiUrl =
      typeof import.meta !== "undefined" && import.meta.env
        ? import.meta.env.VITE_API_URL
        : undefined;
    return resolveWebSocketUrl(relativeOrAbsolute, apiUrl, loc);
  }, []);

  const cleanupSocket = useCallback(() => {
    if (heartbeatTimerRef.current) {
      clearInterval(heartbeatTimerRef.current);
      heartbeatTimerRef.current = null;
    }
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }

    if (wsRef.current) {
      const socket = wsRef.current;
      socket.onopen = null;
      socket.onmessage = null;
      socket.onclose = null;
      socket.onerror = null;

      if (socket.readyState === WebSocket.OPEN) {
        try {
          socket.close(1000, "Clean cleanup");
        } catch {
          // Ignore clean close errors
        }
      } else if (socket.readyState === WebSocket.CONNECTING) {
        socket.onopen = () => {
          try {
            socket.close(1000, "Clean unmount");
          } catch {
            // Ignore
          }
        };
      }
      wsRef.current = null;
    }
  }, []);

  const sendMessage = useCallback((msg: unknown) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      try {
        const payload = typeof msg === "string" ? msg : JSON.stringify(msg);
        wsRef.current.send(payload);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }, []);

  useEffect(() => {
    if (!enabled || typeof window === "undefined") {
      return;
    }

    isMountedRef.current = true;
    const baseUrl = getWsUrl(path);
    const healthUrl = resolveApiUrl("/api/health");

    const scheduleReconnect = () => {
      if (
        !isMountedRef.current ||
        !autoReconnect ||
        reconnectTimerRef.current ||
        !isNavigatorOnline()
      ) {
        return;
      }

      reconnectAttemptsRef.current += 1;
      if (reconnectAttemptsRef.current > WS_MAX_RECONNECT_ATTEMPTS) {
        return; // Circuit breaker: pause until browser regains connectivity or visibility probe passes
      }

      const delay = computeReconnectDelayMs(reconnectAttemptsRef.current);
      reconnectTimerRef.current = setTimeout(() => {
        reconnectTimerRef.current = null;
        if (isMountedRef.current) {
          void connect();
        }
      }, delay);
    };

    let connectSeq = 0;
    const connect = async () => {
      if (!isMountedRef.current || !isNavigatorOnline()) return;
      const seq = ++connectSeq;
      cleanupSocket();

      // Pause cleanly before requesting a ticket or opening a WebSocket if the backend is down
      const healthy = await checkBackendHealth(healthUrl);
      if (!isMountedRef.current || seq !== connectSeq) return;
      if (!healthy) {
        scheduleReconnect();
        return;
      }

      // WebSocket cannot send an Authorization header and the session cookie may
      // not travel cross-site, so every (re)connection carries a fresh,
      // short-lived stream ticket (ADR 0074).
      const url = await withSseTicket(
        baseUrl,
        resolveApiUrl("/api/events/ticket"),
      );
      // Bail out if unmounted or superseded by a newer connect() while waiting
      if (!isMountedRef.current || seq !== connectSeq) return;

      try {
        const socket = new WebSocket(url);
        wsRef.current = socket;

        socket.onopen = () => {
          if (!isMountedRef.current) return;
          reconnectAttemptsRef.current = 0;
          handlersRef.current.onOpen?.();

          // Heartbeat keep-alive
          if (heartbeatIntervalMs > 0) {
            heartbeatTimerRef.current = setInterval(() => {
              if (
                wsRef.current &&
                wsRef.current.readyState === WebSocket.OPEN
              ) {
                try {
                  const pingPayload =
                    typeof heartbeatMessage === "string"
                      ? heartbeatMessage
                      : JSON.stringify(heartbeatMessage);
                  wsRef.current.send(pingPayload);
                } catch {
                  // Heartbeat failed
                }
              }
            }, heartbeatIntervalMs);
          }
        };

        socket.onmessage = (event: MessageEvent) => {
          if (!isMountedRef.current) return;
          try {
            const data = JSON.parse(event.data);
            if (
              data.type === "CONNECTED" ||
              data.type === "HEARTBEAT" ||
              data.type === "PONG"
            ) {
              return;
            }
            handlersRef.current.onMessage?.(data, event);
          } catch {
            handlersRef.current.onMessage?.(event.data, event);
          }
        };

        socket.onclose = (event: CloseEvent) => {
          if (!isMountedRef.current) return;
          handlersRef.current.onClose?.(event);
          scheduleReconnect();
        };

        socket.onerror = (err: Event) => {
          if (!isMountedRef.current) return;
          handlersRef.current.onError?.(err);
        };
      } catch {
        scheduleReconnect();
      }
    };

    const handleOffline = () => {
      cleanupSocket();
    };

    const handleOnline = () => {
      if (!isMountedRef.current || !enabled) return;
      resetHealthCheckCache();
      reconnectAttemptsRef.current = 0;
      void connect();
    };

    // Re-establish connection when document becomes visible only after a single health check passes
    const handleVisibilityChange = () => {
      if (
        typeof document !== "undefined" &&
        document.visibilityState === "visible" &&
        isMountedRef.current &&
        enabled &&
        isNavigatorOnline() &&
        (!wsRef.current || wsRef.current.readyState === WebSocket.CLOSED)
      ) {
        void checkBackendHealth(healthUrl, { bypassCache: true }).then(
          (healthy) => {
            if (!healthy || !isMountedRef.current) return;
            reconnectAttemptsRef.current = 0;
            void connect();
          },
        );
      }
    };

    if (typeof window !== "undefined") {
      window.addEventListener("offline", handleOffline);
      window.addEventListener("online", handleOnline);
      document.addEventListener("visibilitychange", handleVisibilityChange);
    }

    // Stagger connect on idle / microtask to not block the main-thread initial render
    let initTimer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
      initTimer = null;
      if (isMountedRef.current) {
        void connect();
      }
    }, 40);

    return () => {
      isMountedRef.current = false;
      if (initTimer) {
        clearTimeout(initTimer);
        initTimer = null;
      }
      if (typeof window !== "undefined") {
        window.removeEventListener("offline", handleOffline);
        window.removeEventListener("online", handleOnline);
        document.removeEventListener(
          "visibilitychange",
          handleVisibilityChange,
        );
      }
      cleanupSocket();
    };
  }, [
    path,
    enabled,
    autoReconnect,
    heartbeatIntervalMs,
    getWsUrl,
    cleanupSocket,
  ]);

  return { sendMessage, wsRef };
}
