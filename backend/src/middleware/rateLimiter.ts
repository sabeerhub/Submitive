import rateLimit from "express-rate-limit";
import type { Request, Response } from "express";
import { recordEvent } from "../services/errorEvents.js";

function limited(message: string) {
  return (req: Request, res: Response) => {
    recordEvent({ kind: "rate_limit", method: req.method, path: req.path, status: 429, message, actorEmail: req.owner?.email ?? null });
    res.status(429).json({ error: message });
  };
}

/** General API rate limit — protects authenticated owner routes. */
export const apiLimiter = rateLimit({
  windowMs: Number(process.env.RATE_LIMIT_WINDOW_MS ?? 15 * 60 * 1000),
  max: Number(process.env.RATE_LIMIT_MAX ?? 600),
  standardHeaders: true,
  legacyHeaders: false,
  handler: limited("Too many tries in a short time. Please wait a minute, then try again."),
});

/** Tighter limit on the public submission endpoint to deter form-spam/abuse,
 *  since these routes require no authentication at all. */
export const submissionLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: limited("Too many submission tries in a short time. Please wait a minute, then try again."),
});

/** Phase 3E-1 review action (PATCH /api/submissions/manage/:id/review).
 *  Authenticated owner/admin only, but a lecturer working through a queue
 *  can legitimately review many submissions in a minute — 120/min/IP is
 *  far above human pace while still capping a scripted abuse loop. */
export const reviewLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  handler: limited("Too many review actions in a short time. Please wait a minute, then try again."),
});

/** Phase 3E-1 cron endpoints (deadline reminders + notification dispatch).
 *  Both require the cron secret; this caps secret-guessing and accidental
 *  pinger loops at 30/min/IP, far above an hourly scheduler. */
export const cronLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  handler: limited("Too many cron calls. Please slow down."),
});

/** Public form page reads (GET /api/forms/:slug). Generous — a whole
 *  class behind one school NAT IP may open the link at once — while still
 *  capping slug-scraping loops: 300 requests/min/IP. */
export const publicReadLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  handler: limited("Too many tries in a short time. Please wait a minute, then try again."),
});

/** Auth bootstrap/profile calls: 60 requests/min/IP, far above a real
 *  sign-in flow, caps account-provisioning abuse loops. */
export const authLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  handler: limited("Too many tries in a short time. Please wait a minute, then try again."),
});

/** Dedicated limit for the public receipt lookup (GET /api/submissions/:id/receipt).
 *  The route requires a submission UUID + matching reference number, so
 *  enumeration is already hard; this caps scripted probing per IP while
 *  staying far above any legitimate use (a submitter re-opening their
 *  receipt, a lecturer checking a link). Added in Phase 3E-0. */
export const receiptLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  handler: limited("Too many receipt lookups in a short time. Please wait a minute, then try again."),
});

/** Public tracking lookup (POST /api/submissions/track). Reference +
 *  identity are both required and errors never reveal which part failed;
 *  this caps guessing at 20/min/IP while staying far above a student
 *  checking their mark a few times. */
export const trackingLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  handler: limited("Too many tracking attempts. Please wait a minute and try again."),
});

/** Public quiz start/submit. A whole class behind one school NAT IP may
 *  start in the same minute, so this is generous (300/min/IP) while still
 *  capping scripted attempt-spam; one-attempt-per-reg is the real guard. */
export const quizPublicLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  handler: limited("Too many tries in a short time. Please wait a minute, then try again."),
});

export const inviteAccountLimiter = rateLimit({windowMs:60*60*1000,max:30,standardHeaders:true,legacyHeaders:false,
 keyGenerator:(req)=>`invite:${req.owner?.id??req.ip}`,handler:limited("Too many invites in a short time. Please wait.")});
export const aiAccountLimiter = rateLimit({windowMs:24*60*60*1000,max:50,standardHeaders:true,legacyHeaders:false,
 keyGenerator:(req)=>`ai:${req.owner?.id??req.ip}`,handler:limited("Daily AI generation limit reached. Please try tomorrow.")});
export const workspaceCreateLimiter = rateLimit({windowMs:24*60*60*1000,max:10,standardHeaders:true,legacyHeaders:false,
 keyGenerator:(req)=>`ws:${req.owner?.id??req.ip}`,handler:limited("Too many workspaces created today. Please wait.")});
/** AI question generation — authenticated lecturers only, each call costs
 *  real model tokens, so 10/min/IP is far above human pace. */
export const quizAiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: limited("Too many AI generation tries. Please wait a minute, then try again."),
});

/** Public forgot-password, per IP: 10 tries per 15 minutes. Far above a
 *  person who forgot their password, caps scripted reset spam. The 429
 *  is returned before any account lookup, so it reveals nothing about
 *  whether an email has an account. */
export const passwordResetIpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: limited("Too many reset tries in a short time. Please wait a few minutes, then try again."),
});

/** Public forgot-password, per email address: 5 reset emails per hour,
 *  so one inbox cannot be flooded from many IPs. Keyed on the submitted
 *  address only (never stored or logged), applied before any lookup. */
export const passwordResetEmailLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    return email ? `reset:${email}` : "reset:unknown";
  },
  handler: limited("Too many reset tries in a short time. Please wait a few minutes, then try again."),
});
