/**
 * @file sse-ticket.ts
 * @description EventSource and WebSocket cannot send an Authorization header,
 * and the session cookie may not travel on a cross-site stream request. The client
 * trades its session (httpOnly cookie) for a short-lived, single-purpose stream
 * ticket (POST /api/events/ticket) and passes it as `?ticket=` on the stream URL.
 * @module @atlas/shared/sse-ticket
 */

export const SSE_TICKET_QUERY_PARAM = "ticket";

/**
 * Returns `eventsUrl` (SSE or WebSocket) with a fresh stream ticket appended.
 * Falls back to the bare URL (cookie session, same-site deployments) when no
 * ticket can be obtained.
 */
export async function withSseTicket(
  eventsUrl: string,
  ticketUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  try {
    const res = await fetchImpl(ticketUrl, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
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
