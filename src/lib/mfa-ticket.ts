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

// ============================================================================
// ATTEMPT LIMITS & REPLAY PROTECTION (process-local)
// ============================================================================

/** Wrong codes allowed per ticket before it is burned. */
export const MFA_MAX_ATTEMPTS = 5;
/** A TOTP code stays valid for up to three 30 s steps (±1 window). */
const TOTP_REPLAY_WINDOW_MS = 90_000;

const ticketState = new Map<string, { failures: number; expiresAt: number }>();
const recentCodes = new Map<string, number>();

function ticketKeyOf(ticket: string): string {
  return crypto.createHash("sha256").update(ticket).digest("hex");
}

function sweep(now: number): void {
  for (const [k, v] of ticketState)
    if (v.expiresAt <= now) ticketState.delete(k);
  for (const [k, exp] of recentCodes) if (exp <= now) recentCodes.delete(k);
}

/** True when the ticket was already used or has run out of attempts. */
export function isMfaTicketSpent(ticket: string): boolean {
  const state = ticketState.get(ticketKeyOf(ticket));
  return Boolean(state && state.failures >= MFA_MAX_ATTEMPTS);
}

/** Counts a wrong code; returns the attempts left for this ticket. */
export function recordMfaFailure(ticket: string): number {
  const now = Date.now();
  sweep(now);
  const key = ticketKeyOf(ticket);
  const state = ticketState.get(key) ?? {
    failures: 0,
    expiresAt: now + MFA_TICKET_TTL_SECONDS * 1000,
  };
  state.failures += 1;
  ticketState.set(key, state);
  return Math.max(0, MFA_MAX_ATTEMPTS - state.failures);
}

/** Burns a ticket after a successful second factor so it cannot be replayed. */
export function spendMfaTicket(ticket: string): void {
  ticketState.set(ticketKeyOf(ticket), {
    failures: MFA_MAX_ATTEMPTS,
    expiresAt: Date.now() + MFA_TICKET_TTL_SECONDS * 1000,
  });
}

/**
 * Records a TOTP code as used for this user. Returns false when the same code
 * was already accepted inside its validity window (a replay).
 */
export function claimTotpCode(userId: string, code: string): boolean {
  const now = Date.now();
  sweep(now);
  const key = `${userId}:${code}`;
  if ((recentCodes.get(key) ?? 0) > now) return false;
  recentCodes.set(key, now + TOTP_REPLAY_WINDOW_MS);
  return true;
}
