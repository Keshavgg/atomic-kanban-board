import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { HttpError } from "./util.js";

export const SESSION_COOKIE = "af_session";
const WEEK = 7 * 24 * 60 * 60;

function secret() {
  const s = process.env.JWT_SECRET;
  if (s && s.length >= 32) return s;
  if (process.env.NODE_ENV === "production" || process.env.VERCEL) {
    throw new HttpError(500, "Server is missing JWT_SECRET.", "config");
  }
  return "dev-only-secret-change-me-dev-only-secret";
}

export function setSession(res: Response, userId: string) {
  const token = jwt.sign({ sub: userId }, secret(), { expiresIn: WEEK });
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production" || !!process.env.VERCEL,
    maxAge: WEEK * 1000,
    path: "/",
  });
}

export function clearSession(res: Response) {
  res.clearCookie(SESSION_COOKIE, { path: "/" });
}

declare module "express-serve-static-core" {
  interface Request {
    userId?: string;
  }
}

/** Reads the session cookie (or a Bearer token, handy for API testing) and sets req.userId. */
export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  const token = req.cookies?.[SESSION_COOKIE] || (header?.startsWith("Bearer ") ? header.slice(7) : undefined);
  if (!token) return next(new HttpError(401, "Please sign in.", "unauthenticated"));
  try {
    const payload = jwt.verify(token, secret()) as { sub?: string };
    if (!payload.sub) throw new Error("no subject");
    req.userId = payload.sub;
    next();
  } catch (err) {
    if (err instanceof HttpError) return next(err);
    next(new HttpError(401, "Your session has expired. Please sign in again.", "unauthenticated"));
  }
}

/** Small in-memory limiter for sign-in / sign-up (per server instance). */
export function rateLimit(max: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  return (req: Request, _res: Response, next: NextFunction) => {
    const key = req.ip ?? "unknown";
    const t = Date.now();
    const recent = (hits.get(key) ?? []).filter((x) => t - x < windowMs);
    recent.push(t);
    hits.set(key, recent);
    if (recent.length > max) return next(new HttpError(429, "Too many attempts. Please wait a few minutes.", "rate_limited"));
    next();
  };
}
