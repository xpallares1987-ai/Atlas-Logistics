# ADR 0074: SSE Ticket Authentication Contract for the Event Stream

## Status
Accepted

## Date
2026-12-01

## Context
`GET /api/events` is a Server-Sent Events (SSE) stream consumed by the SPA through the browser `EventSource` API. Until the security hardening in PR #81 the stream was public, so any client could read operational events and notifications.

Closing it with the regular authentication hook does not work for every deployment:

1. `EventSource` cannot send an `Authorization` header, so the Bearer JWT the SPA keeps in `localStorage` cannot be used.
2. The `auth_session` cookie is host-only and `SameSite=Lax`. In the production topology where the SPA is served from GitHub Pages and the API from Cloud Run, the stream request is cross-site and the browser does not attach the cookie.

Without another credential, the stream would answer 401 in that topology and the SPA would lose realtime status and notifications.

## Decision
The stream accepts a **short-lived, single-purpose SSE ticket** passed as a query parameter, in addition to the session cookie.

### Issuing
- `POST /api/events/ticket` sits behind the global authentication hook (Bearer JWT or session cookie) and returns `{ ticket, expiresIn }`.
- The ticket is an HS256 JWT with `sub`, `role` and `companyId` of the caller, audience `atlas-sse` and a lifetime of `SSE_TICKET_TTL_SECONDS` (60 seconds).
- It is signed with a key **derived** from `JWT_SECRET` (`HMAC-SHA256(JWT_SECRET, "atlas:sse-ticket:v1")`), never with `JWT_SECRET` itself.

### Verifying
- `/api/events` is excluded from the global hook and runs its own guard (`requireSseAuth` in `src/routes/events.routes.ts`).
- When `?ticket=` is present, the ticket is verified with the derived key, `algorithms: ["HS256"]` and audience `atlas-sse`. An invalid or expired ticket gets 401; it never falls back to another credential.
- Without a ticket, the guard falls back to the normal `authMiddleware` (session cookie or Bearer header), which keeps same-site deployments working.

### Client
- `withSseTicket()` in `packages/shared/src/sse-ticket.ts` fetches a ticket right before opening each `EventSource` (including reconnections) and appends it as `?ticket=`. If no ticket can be obtained it opens the bare URL, which still works where the cookie travels.

### Trust boundary and scope
- Because the signing keys differ, a ticket is never accepted as an API access token, and an access token is never accepted as a ticket.
- A ticket only opens the event stream. It grants no other route.
- A ticket is replayable within its 60 seconds. This is accepted because its scope is read-only and short. It is not bound to a single use.
- The ticket travels in the URL, so it must never be logged. `src/lib/redact-url.ts` replaces the values of `ticket`, `token` and `access_token` with `[REDACTED]` in the Fastify request log serializer (`src/config/logger.ts`) and in the `http.url` trace attribute (`src/app.ts`).
- Rotating `JWT_SECRET` invalidates all outstanding tickets together with all access tokens.

## Consequences

### Positive
- The event stream is authenticated in every deployment topology, including the cross-site GitHub Pages + Cloud Run one.
- No long-lived credential is ever placed in a URL.

### Negative
- One extra request per stream connection.
- Any new logging or tracing of raw request URLs must go through `redactUrlSecrets()`.
- A captured ticket can be replayed for up to 60 seconds. If the stream ever carries data that warrants it, add single-use tickets (a server-side `jti` store).

## Amendment (2026-12-03): Live WebSocket streams

- The same ticket now also opens the WebSocket streams `GET /api/dashboard/live`, `GET /api/ws/notifications`, `GET /ws/notifications` and `GET /api/warehouse/ws`, which were public until then. Its scope is "read-only real-time streams", not only `/api/events`.
- These five paths are no longer on the public allowlist. `src/middleware/public-routes.ts` lists them in `TICKET_AUTH_STREAM_PATHS`, and the global `onRequest` hook authenticates them with `requireStreamAuth` (`src/middleware/stream-auth.ts`): a valid `?ticket=`, or otherwise the session cookie or Bearer header. The per-route guard in `events.routes.ts` was removed.
- The client no longer reads a Bearer token from `localStorage` (see the amendment to ADR 0023). `withSseTicket()` obtains the ticket with the session cookie, and `useAppWebSocket` fetches a fresh ticket before every connection and reconnection.
- **Cross-site WebSocket hijacking**: browsers attach the session cookie to cross-site WebSocket handshakes and apply no CORS check to them. When a stream request has no ticket and no Bearer header, `requireStreamAuth` therefore requires a trusted `Origin` (the CORS allowlist or the API's own host) and answers 403 `CSRF_ORIGIN_MISMATCH` otherwise.
