/**
 * @file sse-ticket.ts
 * @description EventSource cannot send an Authorization header, and session
 * cookies do not travel cross-site (e.g. GitHub Pages frontend + Cloud Run API).
 * The client trades its Bearer token for a short-lived, single-purpose SSE
 * ticket (POST /api/events/ticket) and passes it as `?ticket=` on the stream URL.
 * @module @atlas/shared/sse-ticket
 */

export const SSE_TICKET_QUERY_PARAM = "ticket";

function storedBearerToken(): string | null {
  if (typeof localStorage === "undefined") return null;
  return localStorage.getItem("atlas_token") || localStorage.getItem("token");
}

/**
 * Returns `eventsUrl` with a fresh SSE ticket appended. Falls back to the bare
 * URL (cookie session, same-site deployments) when no ticket can be obtained.
 */
export async function withSseTicket(
  eventsUrl: string,
  ticketUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const token = storedBearerToken();
  try {
    const res = await fetchImpl(ticketUrl, {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: "{}",
    });
    if (!res.ok) return eventsUrl;
    const body = (await res.json()) as { ticket?: unknown };
    if (typeof body.ticket !== "string" || !body.ticket) return eventsUrl;
    const separator = eventsUrl.includes("?") ? "&" : "?";
    return `${eventsUrl}${separator}${SSE_TICKET_QUERY_PARAM}=${encodeURIComponent(body.ticket)}`;
  } catch {
    return eventsUrl;
  }
}
