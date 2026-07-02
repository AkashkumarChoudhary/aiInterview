import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { env } from "./env";
import { errorHandler } from "./middleware/error";
import { createAuthRouter } from "./routes/auth";
import { createPreInterviewRouter } from "./routes/preInterview";
import { fetchUserRepos, type FetchUserRepos } from "./lib/github";
import { parseResume, type ParseResume } from "./lib/gemini";

export type AppDeps = {
  fetchRepos: FetchUserRepos;
  parseResume: ParseResume;
};

const defaultDeps: AppDeps = {
  fetchRepos: fetchUserRepos,
  parseResume,
};

export const createApp = (overrides: Partial<AppDeps> = {}) => {
  const deps: AppDeps = { ...defaultDeps, ...overrides };
  const app = express();
  app.use(cors({ origin: env.CLIENT_ORIGIN, credentials: true }));
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());

  app.get("/api/v1/health", (_req, res) => {
    res.json({ ok: true });
  });
  app.use("/api/v1/auth", createAuthRouter());
  app.use("/api/v1/pre-interview", createPreInterviewRouter(deps));

  app.use(errorHandler);
  return app;
};
