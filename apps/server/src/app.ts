import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { env } from "./env";
import { errorHandler } from "./middleware/error";
import { createAuthRouter } from "./routes/auth";

export type AppDeps = Record<string, never>; // extended in later tasks

export const createApp = (_deps: Partial<AppDeps> = {}) => {
  const app = express();
  app.use(cors({ origin: env.CLIENT_ORIGIN, credentials: true }));
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());

  app.get("/api/v1/health", (_req, res) => {
    res.json({ ok: true });
  });

  app.use("/api/v1/auth", createAuthRouter());

  app.use(errorHandler);
  return app;
};
