/**
 * @file sse-ticket.ts
 * @description Short-lived tickets that let an EventSource authenticate to the SSE
 * stream (EventSource cannot send headers, and cookies do not cross sites).
 * Tickets are signed with a key derived from JWT_SECRET, so a ticket is never
 * accepted as an API access token, and an access token is never accepted as a ticket.
 * @module @atlas/api/lib/sse-ticket
 */

import crypto from "crypto";
import jwt from "jsonwebtoken";
import { getJWTConfig } from "../config/jwt.js";

export const SSE_TICKET_TTL_SECONDS = 60;
const SSE_TICKET_AUDIENCE = "atlas-sse";

function ticketKey(): Buffer {
  return crypto
    .createHmac("sha256", getJWTConfig().secret)
    .update("atlas:sse-ticket:v1")
    .digest();
}

export interface SseTicketSubject {
  id: string;
  role?: string;
  companyId?: string | null;
}

export function issueSseTicket(user: SseTicketSubject): string {
  return jwt.sign(
    { sub: user.id, role: user.role, companyId: user.companyId ?? null },
    ticketKey(),
    {
      algorithm: "HS256",
      audience: SSE_TICKET_AUDIENCE,
      expiresIn: SSE_TICKET_TTL_SECONDS,
    },
  );
}

/** Returns the ticket's subject, or null when it is invalid or expired. */
export function verifySseTicket(ticket: unknown): SseTicketSubject | null {
  if (typeof ticket !== "string" || !ticket) return null;
  try {
    const decoded = jwt.verify(ticket, ticketKey(), {
      algorithms: ["HS256"],
      audience: SSE_TICKET_AUDIENCE,
    });
    if (typeof decoded !== "object" || !decoded?.sub) return null;
    return {
      id: String(decoded.sub),
      role: typeof decoded.role === "string" ? decoded.role : undefined,
      companyId:
        typeof decoded.companyId === "string" ? decoded.companyId : null,
    };
  } catch {
    return null;
  }
}
