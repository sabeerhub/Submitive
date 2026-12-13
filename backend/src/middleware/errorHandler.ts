import type { Request, Response, NextFunction } from "express";
import { ZodError } from "zod";
import { recordEvent } from "../services/errorEvents.js";

export class AppError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof ZodError) {
    // Name the first real problem in plain words; field paths and zod
    // internals stay server-side.
    const first = err.issues[0];
    return res.status(422).json({
      error: first ? first.message : "Something in the form needs fixing. Check it and try again.",
    });
  }

  if (err instanceof AppError) {
    if (err.statusCode >= 500) {
      // 5xx AppErrors are almost always a wrapped Postgres/Supabase error
      // message — never forward that verbatim to the client (it can leak
      // column/constraint names and internal structure). Log the real
      // message server-side and return a generic one instead.
      console.error(`[server-error] ${req.method} ${req.path}:`, err.message);
      recordEvent({ kind: "server_error", method: req.method, path: req.path, status: err.statusCode, message: err.message, actorEmail: req.owner?.email ?? null });
      return res.status(err.statusCode).json({ error: "Something went wrong. Please try again." });
    }
    return res.status(err.statusCode).json({ error: err.message });
  }

  // Unknown error — never leak internals to the client.
  console.error(`[unhandled] ${req.method} ${req.path}:`, err);
  recordEvent({ kind: "server_error", method: req.method, path: req.path, status: 500, message: err instanceof Error ? err.message : String(err), actorEmail: req.owner?.email ?? null });
  return res.status(500).json({ error: "Something went wrong on our side. Please try again." });
}
