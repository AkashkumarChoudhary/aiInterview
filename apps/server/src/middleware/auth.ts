import type { RequestHandler } from "express";
import { verifyToken } from "../lib/jwt";

export const requireAuth: RequestHandler = (req, res, next) => {
  const token = (req.cookies as Record<string, string> | undefined)?.token;
  const payload = token ? verifyToken(token) : null;
  if (!payload) {
    res.status(401).json({ error: { code: "UNAUTHORIZED", message: "Login required" } });
    return;
  }
  res.locals.userId = payload.userId;
  next();
};
