/**
 * @file mfa-ticket.ts
 * @description Short-lived ticket that proves the password step of a login that still
 * needs its second factor. Tickets are signed with a key derived from JWT_SECRET and
 * carry their own audience, so a ticket is never accepted as an API access token.
 * @module @atlas/api/lib/mfa-ticket
 */

import crypto from "crypto";
import jwt from "jsonwebtoken";
import { getJWTConfig } from "../config/jwt.js";

export const MFA_TICKET_TTL_SECONDS = 300;
const MFA_TICKET_AUDIENCE = "atlas-mfa";

function ticketKey(): Buffer {
  return crypto
    .createHmac("sha256", getJWTConfig().secret)
    .update("atlas:mfa-ticket:v1")
    .digest();
}

export function issueMfaTicket(userId: string): string {
  return jwt.sign({ sub: userId, step: "mfa_pending" }, ticketKey(), {
    algorithm: "HS256",
    audience: MFA_TICKET_AUDIENCE,
    expiresIn: MFA_TICKET_TTL_SECONDS,
  });
}

/** Returns the ticket's user id, or null when it is invalid or expired. */
export function verifyMfaTicket(ticket: unknown): { id: string } | null {
  if (typeof ticket !== "string" || !ticket) return null;
  try {
    const decoded = jwt.verify(ticket, ticketKey(), {
      algorithms: ["HS256"],
      audience: MFA_TICKET_AUDIENCE,
    });
    if (
      typeof decoded !== "object" ||
      decoded === null ||
      decoded.step !== "mfa_pending" ||
      typeof decoded.sub !== "string" ||
      !decoded.sub
    ) {
      return null;
    }
    return { id: decoded.sub };
  } catch {
    return null;
  }
}
