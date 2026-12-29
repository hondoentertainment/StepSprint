import type { Request, Response, NextFunction } from "express";
import { config } from "../config";
import { logger } from "../logger";

export function requestLogger(req: Request, res: Response, next: NextFunction): void {
  if (!config.logHttp) {
    next();
    return;
  }

  const started = Date.now();
  res.on("finish", () => {
    if (req.originalUrl.startsWith("/api/health")) return;
    const ms = Date.now() - started;
    // The path only: query strings can hold invite and sign-in tokens.
    const path = req.originalUrl.split("?")[0];
    logger.info({ method: req.method, path, status: res.statusCode, ms }, "request");
  });
  next();
}
