import "dotenv/config";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import compression from "compression";
import { apiLimiter } from "./middleware/rateLimiter.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { authRouter } from "./routes/auth.js";
import { workspacesRouter, invitePublicRouter } from "./routes/workspaces.js";
import { formsRouter } from "./routes/forms.js";
import { submissionsRouter } from "./routes/submissions.js";
import { cronRouter } from "./routes/cron.js";
import { quizRouter } from "./routes/quiz.js";
import { monitorRouter } from "./routes/monitor.js";
import { noteRequest } from "./services/errorEvents.js";
import { gateDecision, getSystemSettings, isMaintenanceActive } from "./services/systemSettings.js";

const app = express();

// Trust the first hop reverse proxy (Render/Vercel/etc). Without this,
// req.ip resolves to the proxy's address for every request — breaking
// per-submitter rate limiting, IP-based dedupe context, and audit logging,
// since every request would appear to come from the same "client".
app.set("trust proxy", 1);

// ---- Security middleware (PRD "Security" section) ----
app.use(helmet());
app.use(compression({ threshold: 1024 })); // gzip JSON for low internet
app.use(
  cors({
    origin: process.env.FRONTEND_URL ?? "http://localhost:5173",
    credentials: false,
  })
);
app.use(express.json({ limit: "1mb" })); // small body limit; file bytes never pass through JSON body
app.use((req, res, next) => {
  const started = Date.now();
  res.on("finish", () => noteRequest(Date.now() - started, res.statusCode));
  next();
});
app.use(apiLimiter);
app.use("/api", (_req,res,next)=>{ if(_req.path!=="/system/status") res.set("Cache-Control","no-store"); next(); });

// Force HTTPS in production (behind a proxy that terminates TLS, e.g. Render/Vercel).
app.use((req, res, next) => {
  if (process.env.NODE_ENV === "production" && req.headers["x-forwarded-proto"] !== "https") {
    const allowed = new Set(["submitiv-backend.onrender.com","localhost"]);
    const host = String(req.headers.host ?? "").split(":")[0].toLowerCase();
    if (!allowed.has(host)) return res.status(400).json({ error: "Bad request." });
    return res.redirect(`https://${host}${req.url}`);
  }
  next();
});

app.get("/health", (_req, res) => res.json({ status: "ok", timestamp: new Date().toISOString(), build: "two-step-flow-v1" }));

// Public system status: maintenance, announcement and feature toggles.
app.get("/api/system/status", async (_req, res) => {
  res.set("Cache-Control", "public, max-age=30, stale-while-revalidate=60");
  const { settings } = await getSystemSettings();
  res.json({
    maintenance: {
      active: isMaintenanceActive(settings),
      message: settings.maintenance_message,
      starts_at: settings.maintenance_starts_at,
      ends_at: settings.maintenance_ends_at,
    },
    announcement: {
      enabled: settings.announcement_enabled && settings.announcement_text.trim().length > 0,
      text: settings.announcement_text,
    },
    features: {
      quizy: settings.quizy_enabled,
      ai: settings.ai_enabled,
      submissions: settings.submissions_enabled,
    },
  });
});

// Maintenance + feature gate. Auth and Monitor always pass (owner bypass).
app.use(async (req, res, next) => {
  try {
    const { settings } = await getSystemSettings();
    const decision = gateDecision(settings, req.method, req.path);
    if (decision.blocked) {
      return res.status(decision.status).json({
        error: decision.error,
        ...(decision.maintenance ? { maintenance: true } : {}),
      });
    }
    next();
  } catch {
    next();
  }
});

app.use("/api/auth", authRouter);
app.use("/api/workspaces", workspacesRouter);
app.use("/api/invites", invitePublicRouter);
app.use("/api/forms", formsRouter);
app.use("/api/submissions", submissionsRouter);
app.use("/api/cron", cronRouter);
app.use("/api/quiz", quizRouter);
app.use("/api/monitor", monitorRouter);

// 404 for unmatched API routes
app.use("/api", (_req, res) => res.status(404).json({ error: "We could not find that." }));

app.use(errorHandler);

// Last-resort safety nets — log and keep the process alive rather than
// crashing the whole API on one bad promise chain or stray exception.
process.on("unhandledRejection", (reason) => {
  console.error("[unhandledRejection]", reason);
});
process.on("uncaughtException", (err) => {
  console.error("[uncaughtException]", err);
});

const port = Number(process.env.PORT ?? 4000);
app.listen(port, () => {
  console.log(`Submitiv API listening on port ${port}`);
});
