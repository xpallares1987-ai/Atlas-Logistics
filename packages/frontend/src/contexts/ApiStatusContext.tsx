import React, {
  createContext,
  useContext,
  useEffect,
  useState,
  useRef,
} from "react";
import { QueryClientContext } from "@tanstack/react-query";
import type { Notification } from "../store/useAppStore";
import { resolveApiUrl } from "../hooks/useApiQuery";
import { withSseTicket } from "@atlas/shared";
import {
  createDebouncedQueryInvalidator,
  type SseDomainEventPayload,
} from "../lib/realtime/sse-query-invalidation";

type ApiStatus = "connected" | "reconnecting" | "disconnected";

interface ApiStatusContextType {
  status: ApiStatus;
  lastHeartbeat: Date | null;
}

const ApiStatusContext = createContext<ApiStatusContextType | undefined>(
  undefined,
);

export function ApiStatusProvider({
  children,
  onNotification,
}: {
  children: React.ReactNode;
  onNotification?: (notification: Notification) => void;
}) {
  const queryClient = useContext(QueryClientContext);
  const [status, setStatus] = useState<ApiStatus>("reconnecting");
  const [lastHeartbeat, setLastHeartbeat] = useState<Date | null>(null);
  const backoffRef = useRef(1000);
  const reconnectTimeoutRef = useRef<NodeJS.Timeout | undefined>(undefined);
  const eventSourceRef = useRef<EventSource | null>(null);

  useEffect(() => {
    let mounted = true;
    let consecutiveFailures = 0;
    const MAX_SILENT_FAILURES = 3;
    const queryInvalidator = queryClient
      ? createDebouncedQueryInvalidator(queryClient, 250)
      : null;

    const healthUrl = resolveApiUrl("/api/health");
    const eventsUrl = resolveApiUrl("/api/events");
    const ticketUrl = resolveApiUrl("/api/events/ticket");

    const scheduleReconnect = () => {
      if (!mounted) return;
      consecutiveFailures += 1;
      if (consecutiveFailures >= MAX_SILENT_FAILURES) {
        setStatus("disconnected");
        return; // Circuit breaker: stop polling until window regains focus or network returns
      }
      const delay = backoffRef.current;
      backoffRef.current = Math.min(delay * 2, 30000);
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
      }
      reconnectTimeoutRef.current = setTimeout(() => {
        connect();
      }, delay);
    };

    const connect = async () => {
      if (!mounted) return;

      // Quiet preflight check so we never open EventSource against an offline server
      try {
        const healthRes = await fetch(healthUrl);
        if (!healthRes.ok) {
          scheduleReconnect();
          return;
        }
        if (!mounted) return;
        setLastHeartbeat(new Date());
      } catch {
        scheduleReconnect();
        return;
      }

      // A fresh short-lived ticket on every (re)connect: EventSource cannot send headers.
      const streamUrl = await withSseTicket(eventsUrl, ticketUrl);
      if (!mounted) return;
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
      }

      const eventSource = new EventSource(streamUrl, { withCredentials: true });
      eventSourceRef.current = eventSource;

      eventSource.onopen = () => {
        if (!mounted) return;
        consecutiveFailures = 0;
        setStatus("connected");
        backoffRef.current = 2000;
        setLastHeartbeat(new Date());
      };

      eventSource.onmessage = (event) => {
        if (!mounted) return;
        setLastHeartbeat(new Date());

        try {
          const data = JSON.parse(event.data) as SseDomainEventPayload & {
            title?: string;
            message?: string;
            timestamp?: string;
          };
          if (data.type === "connected") return;

          queryInvalidator?.enqueueEvent(data);

          if ((data.title || data.message) && onNotification) {
            const notificationType: Notification["type"] =
              data.type === "ALERT" || data.type === "error"
                ? "error"
                : data.type === "MILESTONE" || data.type === "success"
                  ? "success"
                  : data.type === "warning"
                    ? "warning"
                    : "info";

            onNotification({
              id: data.id || Date.now().toString(),
              title: data.title || data.type || "Notification",
              message: data.message || data.title || "",
              type: notificationType,
              timestamp: data.timestamp || new Date().toISOString(),
              read: false,
            });
          }
        } catch (e) {
          console.error("SSE Error:", e);
        }
      };

      eventSource.onerror = () => {
        if (!mounted) return;
        eventSource.close();
        setStatus("reconnecting");
        scheduleReconnect();
      };
    };

    const handleResume = () => {
      if (!mounted) return;
      if (consecutiveFailures >= MAX_SILENT_FAILURES) {
        consecutiveFailures = 0;
        backoffRef.current = 2000;
        connect();
      }
    };

    window.addEventListener("focus", handleResume);
    window.addEventListener("online", handleResume);
    connect();

    return () => {
      mounted = false;
      queryInvalidator?.dispose();
      window.removeEventListener("focus", handleResume);
      window.removeEventListener("online", handleResume);
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
      }
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
      }
    };
  }, [onNotification, queryClient]);

  return (
    <ApiStatusContext.Provider value={{ status, lastHeartbeat }}>
      {children}
    </ApiStatusContext.Provider>
  );
}

export function useApiStatus() {
  const context = useContext(ApiStatusContext);
  if (context === undefined) {
    throw new Error("useApiStatus must be used within an ApiStatusProvider");
  }
  return context;
}
