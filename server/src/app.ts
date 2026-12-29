import crypto from "crypto";
import express, { type NextFunction, type Request, type Response } from "express";
import helmet from "helmet";
import cors from "cors";
import cookieParser from "cookie-parser";
import { config } from "./config";
import { logger } from "./logger";
import { Sentry } from "./sentry";
import { requestLogger } from "./middleware/requestLogger";
import { healthHandler } from "./routes/health";
import { authLimiter, apiLimiter } from "./middleware/rateLimit";
import { csrfProtection, csrfTokenHandler } from "./middleware/csrf";
import authRoutes from "./routes/auth";
import adminRoutes from "./routes/admin";
import challengeRoutes from "./routes/challenges";
import submissionRoutes from "./routes/submissions";
import leaderboardRoutes from "./routes/leaderboards";
import summaryRoutes from "./routes/summary";
import inviteRoutes from "./routes/invites";
import analyticsRoutes from "./routes/analytics";
import integrationsRoutes from "./routes/integrations";
import notificationsRoutes from "./routes/notifications";
import oauthRoutes from "./routes/oauth";
import cronRoutes from "./routes/cron";
import openapiRoutes from "./routes/openapi";

const app = express();

if (config.nodeEnv === "production") {
  // One proxy (Vercel) sits in front. Without this, every visitor shares the
  // proxy's address and one busy person uses up the rate limit for everyone.
  app.set("trust proxy", 1);
}

const strictHeaders = helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'none'"],
      frameAncestors: ["'none'"],
      baseUri: ["'none'"],
      formAction: ["'none'"],
    },
  },
});

/** Swagger UI loads its scripts and styles from a CDN. */
const docsHeaders = helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "https://cdn.jsdelivr.net", "'unsafe-inline'"],
      styleSrc: ["'self'", "https://cdn.jsdelivr.net", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:", "https://cdn.jsdelivr.net"],
      frameAncestors: ["'none'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
    },
  },
});

app.use((req, res, next) =>
  (config.openApiDocsEnabled && req.path === "/api/docs" ? docsHeaders : strictHeaders)(
    req,
    res,
    next
  )
);

app.use((_req, res, next) => {
  res.setHeader("x-request-id", crypto.randomUUID());
  next();
});
app.use(requestLogger);
app.get("/api/health", (req, res, next) => {
  healthHandler(req, res).catch(next);
});

app.use("/api", apiLimiter);

/** Preview deployments, only when APP_ALLOW_VERCEL_PREVIEW_ORIGINS is on. */
const VERCEL_PREVIEW_ORIGIN = /^https:\/\/[a-z0-9-]+\.vercel\.app$/i;

app.use(
  cors({
    credentials: true,
    exposedHeaders: ["x-request-id"],
    origin(origin, callback) {
      const isAllowed =
        origin === undefined ||
        origin === config.appOrigin ||
        config.appOriginAllowlist.includes(origin) ||
        (config.allowVercelPreviewOrigins && VERCEL_PREVIEW_ORIGIN.test(origin));
      callback(null, isAllowed);
    },
  })
);
app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());

app.get("/api/csrf-token", csrfTokenHandler);
app.use("/api", csrfProtection);

app.use("/api/auth", authLimiter, authRoutes);
app.use("/api/admin/analytics", analyticsRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/challenges", challengeRoutes);
app.use("/api/submissions", submissionRoutes);
app.use("/api/leaderboards", leaderboardRoutes);
app.use("/api/me/summary", summaryRoutes);
app.use("/api/invites", inviteRoutes);
app.use("/api/integrations", integrationsRoutes);
app.use("/api/integrations", oauthRoutes);
app.use("/api/me/notifications", notificationsRoutes);
app.use("/api/cron", cronRoutes);

// OpenAPI docs are public outside production; in production they are gated
// behind OPENAPI_DOCS_ENABLED so internal API shape isn't exposed by default.
if (config.openApiDocsEnabled) {
  app.use("/api", openapiRoutes);
}

app.use((_req, res) => {
  res.status(404).json({ error: "Not found" });
});

Sentry.setupExpressErrorHandler(app);

// The client expects JSON. Express would answer with an HTML page instead.
app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  const status = (err as { status?: unknown }).status;
  if (typeof status === "number" && status >= 400 && status < 500) {
    res.status(status).json({ error: "Invalid request" });
    return;
  }
  logger.error({ err, method: req.method, path: req.path }, "Request failed");
  res.status(500).json({ error: "Something went wrong. Please try again." });
});

export default app;
