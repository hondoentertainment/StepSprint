import crypto from "crypto";
import { Request, Response, NextFunction } from "express";

const CSRF_COOKIE = "stepsprint_csrf";
const CSRF_HEADER = "x-csrf-token";
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

const isTest = process.env.NODE_ENV === "test";

/** Pure validation used by csrfProtection and directly in tests. */
export function isCsrfValid(
  cookieToken: string | undefined,
  headerToken: string | string[] | undefined
): boolean {
  return (
    typeof cookieToken === "string" &&
    cookieToken.length > 0 &&
    typeof headerToken === "string" &&
    headerToken.length > 0 &&
    cookieToken === headerToken
  );
}

/**
 * GET endpoint that hands the client a CSRF token and (outside tests) sets the
 * matching double-submit cookie. Reuses an existing cookie token if present so
 * repeated calls stay stable within a session.
 */
export function csrfTokenHandler(req: Request, res: Response): void {
  const existing = req.cookies?.[CSRF_COOKIE] as string | undefined;
  const token = existing && existing.length > 0 ? existing : crypto.randomBytes(32).toString("hex");
  res.cookie(CSRF_COOKIE, token, {
    httpOnly: false,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    path: "/",
  });
  res.json({ token });
}

/**
 * Rejects mutating requests whose X-CSRF-Token header doesn't match the
 * cookie. Safe methods (GET/HEAD/OPTIONS) pass through without checking.
 *
 * No-op in test mode so supertest suites can run without cookie plumbing.
 */
export function csrfProtection(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (isTest || SAFE_METHODS.has(req.method)) { next(); return; }
  // Browsers never attach a bearer token by themselves, and authRequired reads
  // it before the cookie, so these requests cannot be forged from another site.
  if (req.headers.authorization?.startsWith("Bearer ")) { next(); return; }
  const cookieToken = req.cookies[CSRF_COOKIE] as string | undefined;
  const headerToken = req.headers[CSRF_HEADER];
  if (!isCsrfValid(cookieToken, headerToken)) {
    res.status(403).json({ error: "CSRF token mismatch" });
    return;
  }
  next();
}
