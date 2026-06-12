# AI Interviewer Platform Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A full-stack platform where an authenticated user submits a GitHub URL and/or resume PDF, takes a real-time voice interview with an AI agent over WebRTC, and receives a Gemini-evaluated score out of 10 with feedback.

**Architecture:** Bun-workspaces monorepo: `apps/server` (Express on Bun + Prisma + Postgres), `apps/web` (Vite React + Tailwind + shadcn/ui), `packages/shared` (Zod schemas). Voice: frontend WebRTC to OpenAI Realtime (SDP exchanged through our backend so the backend learns the call ID and opens a sideband WebSocket to capture assistant transcripts); user speech transcribed by frontend→Deepgram with short-lived tokens; transcripts merged in a `Conversation` table; Gemini evaluates post-interview. Strictly functional TypeScript — no classes anywhere; routes use function-level dependency injection so integration tests inject fakes for external APIs.

**Tech Stack:** Bun, Express 4, Prisma + PostgreSQL (Docker), Zod, axios + https-proxy-agent (Data Impulse), multer, ws, jsonwebtoken, @google/genai (Gemini), OpenAI Realtime API (WebRTC + sideband WS), Deepgram live WS, React (Vite), Tailwind v4, shadcn/ui, react-router-dom.

**Spec:** `docs/superpowers/specs/2026-06-13-ai-interviewer-design.md`

---

## File structure (target)

```
aiinterview/
├── package.json                  # workspaces root
├── tsconfig.base.json
├── .gitignore  .env.example  docker-compose.yml  README.md
├── packages/shared/
│   ├── package.json
│   └── src/index.ts              # all shared Zod schemas + types
├── apps/server/
│   ├── package.json  tsconfig.json
│   ├── prisma/schema.prisma
│   ├── src/
│   │   ├── index.ts              # bootstrap (listen)
│   │   ├── app.ts                # createApp(deps) factory
│   │   ├── env.ts  db.ts
│   │   ├── middleware/error.ts   # apiError, asyncHandler, errorHandler, parseBody
│   │   ├── middleware/auth.ts    # requireAuth
│   │   ├── lib/jwt.ts            # sign/verify (pure-ish)
│   │   ├── lib/github.ts         # parseGithubUsername, mapRepos, fetchUserRepos
│   │   ├── lib/gemini.ts         # parseResume, evaluateTranscript, formatTranscript
│   │   ├── lib/prompt.ts         # buildInterviewerInstructions
│   │   ├── lib/realtime.ts       # createRealtimeCall, sideband open/close, extractAssistantTranscript
│   │   ├── lib/deepgram.ts       # mintDeepgramToken
│   │   ├── lib/interview.ts      # INTERVIEW_CAP_MS, isInterviewExpired
│   │   └── routes/auth.ts  preInterview.ts  session.ts  result.ts  interviews.ts
│   └── test/                     # bun:test unit + integration tests
└── apps/web/
    ├── (Vite react-ts scaffold)
    └── src/
        ├── App.tsx  main.tsx  index.css
        ├── lib/api.ts
        ├── hooks/useAuth.tsx  useRealtimeSession.ts  useDeepgramTranscription.ts  useInterviewTimer.ts
        ├── pages/Login.tsx  Register.tsx  Landing.tsx  Dashboard.tsx  InterviewRoom.tsx  Result.tsx
        └── components/ui/        # shadcn components
```

**Conventions for every task:** no classes; export named pure functions; side-effectful modules expose factory/closure functions. Run all server commands from `apps/server`, web commands from `apps/web`, root commands from repo root unless stated.

---

### Task 1: Monorepo scaffold

**Files:**
- Create: `package.json`, `tsconfig.base.json`, `.gitignore`, `.env.example`

- [ ] **Step 1: Create root `package.json`**

```json
{
  "name": "aiinterview",
  "private": true,
  "workspaces": ["apps/*", "packages/*"],
  "scripts": {
    "dev:server": "bun run --cwd apps/server dev",
    "dev:web": "bun run --cwd apps/web dev"
  }
}
```

- [ ] **Step 2: Create `tsconfig.base.json`**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true,
    "skipLibCheck": true,
    "esModuleInterop": true,
    "forceConsistentCasingInFileNames": true,
    "noUncheckedIndexedAccess": true
  }
}
```

- [ ] **Step 3: Create `.gitignore`**

```
node_modules/
dist/
.env
.env.*
!.env.example
*.log
```

- [ ] **Step 4: Create `.env.example`**

```
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/aiinterview
JWT_SECRET=replace-with-long-random-string
OPENAI_API_KEY=sk-proj-...
DEEPGRAM_API_KEY=...
GEMINI_API_KEY=...
DATAIMPULSE_PROXY_URL=http://USER:PASS@gw.dataimpulse.com:823
CLIENT_ORIGIN=http://localhost:5173
PORT=3000
```

- [ ] **Step 5: Copy to a real `.env` at repo root and fill in actual keys** (Bun auto-loads `.env`). This file is gitignored. If you don't have a Data Impulse account, leave `DATAIMPULSE_PROXY_URL` unset — the scraper falls back to direct calls.

- [ ] **Step 6: Commit**

```bash
git add package.json tsconfig.base.json .gitignore .env.example
git commit -m "chore: scaffold bun workspaces monorepo"
```

---

### Task 2: Postgres (Docker) + Prisma schema

**Files:**
- Create: `docker-compose.yml`, `apps/server/package.json`, `apps/server/tsconfig.json`, `apps/server/prisma/schema.prisma`, `apps/server/src/db.ts`

- [ ] **Step 1: Create `docker-compose.yml`**

```yaml
services:
  db:
    image: postgres:16
    environment:
      POSTGRES_USER: postgres
      POSTGRES_PASSWORD: postgres
      POSTGRES_DB: aiinterview
    ports:
      - "5432:5432"
    volumes:
      - pgdata:/var/lib/postgresql/data
volumes:
  pgdata:
```

- [ ] **Step 2: Start the database and create the test database**

```bash
docker compose up -d
sleep 3
docker compose exec db createdb -U postgres aiinterview_test
```
Expected: container running (`docker compose ps` shows `db` healthy/up), no error from `createdb`.

- [ ] **Step 3: Create `apps/server/package.json`**

```json
{
  "name": "@aiinterview/server",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "bun run --watch src/index.ts",
    "test": "DATABASE_URL=postgresql://postgres:postgres@localhost:5432/aiinterview_test bun test",
    "migrate:test": "DATABASE_URL=postgresql://postgres:postgres@localhost:5432/aiinterview_test bunx prisma migrate deploy"
  },
  "dependencies": {
    "@aiinterview/shared": "workspace:*",
    "@google/genai": "^1.0.0",
    "@prisma/client": "^5.22.0",
    "axios": "^1.7.0",
    "cookie-parser": "^1.4.7",
    "cors": "^2.8.5",
    "express": "^4.21.0",
    "https-proxy-agent": "^7.0.0",
    "jsonwebtoken": "^9.0.2",
    "multer": "^2.0.0",
    "ws": "^8.18.0",
    "zod": "^3.23.0"
  },
  "devDependencies": {
    "@types/cookie-parser": "^1.4.7",
    "@types/cors": "^2.8.17",
    "@types/express": "^4.17.21",
    "@types/jsonwebtoken": "^9.0.7",
    "@types/multer": "^1.4.12",
    "@types/ws": "^8.5.12",
    "bun-types": "latest",
    "prisma": "^5.22.0"
  }
}
```

- [ ] **Step 4: Create `apps/server/tsconfig.json`**

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "types": ["bun-types"] },
  "include": ["src", "test"]
}
```

- [ ] **Step 5: Create `apps/server/prisma/schema.prisma`**

```prisma
generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

enum InterviewStatus {
  PRE
  IN_PROGRESS
  EVALUATING
  DONE
}

enum MessageType {
  USER
  ASSISTANT
}

model User {
  id           String      @id @default(uuid())
  email        String      @unique
  passwordHash String
  name         String
  createdAt    DateTime    @default(now())
  interviews   Interview[]
}

model Interview {
  id             String          @id @default(uuid())
  userId         String
  user           User            @relation(fields: [userId], references: [id])
  githubMetadata Json?
  resumeMetadata Json?
  status         InterviewStatus @default(PRE)
  score          Int?
  feedback       String?
  startedAt      DateTime?
  endedAt        DateTime?
  createdAt      DateTime        @default(now())
  conversations  Conversation[]
}

model Conversation {
  id          String      @id @default(uuid())
  interviewId String
  interview   Interview   @relation(fields: [interviewId], references: [id])
  message     String
  type        MessageType
  createdAt   DateTime    @default(now())
}
```

- [ ] **Step 6: Install and migrate (dev + test databases)**

```bash
cd apps/server
bun install
bunx prisma migrate dev --name init
bun run migrate:test
```
Expected: `Your database is now in sync with your schema` for both. (Bun reads the root `.env` for `DATABASE_URL`; if `prisma migrate dev` can't find it, run with `DATABASE_URL=postgresql://postgres:postgres@localhost:5432/aiinterview bunx prisma migrate dev --name init`.)

- [ ] **Step 7: Create `apps/server/src/db.ts`**

```typescript
import { PrismaClient } from "@prisma/client";

export const prisma = new PrismaClient();
```

- [ ] **Step 8: Commit**

```bash
git add docker-compose.yml apps/server
git commit -m "feat: add postgres docker setup and prisma schema"
```

---

### Task 3: Shared Zod schemas package

**Files:**
- Create: `packages/shared/package.json`, `packages/shared/src/index.ts`
- Test: `packages/shared/test/schemas.test.ts`

- [ ] **Step 1: Create `packages/shared/package.json`**

```json
{
  "name": "@aiinterview/shared",
  "version": "0.0.1",
  "private": true,
  "type": "module",
  "exports": { ".": "./src/index.ts" },
  "dependencies": { "zod": "^3.23.0" }
}
```

- [ ] **Step 2: Write the failing test `packages/shared/test/schemas.test.ts`**

```typescript
import { describe, test, expect } from "bun:test";
import {
  registerSchema,
  evaluationSchema,
  resumeMetadataSchema,
  userResponseSchema,
} from "../src/index";

describe("shared schemas", () => {
  test("registerSchema rejects short passwords", () => {
    const r = registerSchema.safeParse({ email: "a@b.com", name: "A", password: "short" });
    expect(r.success).toBe(false);
  });

  test("registerSchema accepts valid input", () => {
    const r = registerSchema.safeParse({ email: "a@b.com", name: "A", password: "password123" });
    expect(r.success).toBe(true);
  });

  test("evaluationSchema enforces integer score 1-10", () => {
    expect(evaluationSchema.safeParse({ score: 11, feedback: "x" }).success).toBe(false);
    expect(evaluationSchema.safeParse({ score: 7.5, feedback: "x" }).success).toBe(false);
    expect(evaluationSchema.safeParse({ score: 7, feedback: "solid" }).success).toBe(true);
  });

  test("resumeMetadataSchema accepts a parsed resume", () => {
    const r = resumeMetadataSchema.safeParse({
      skills: ["TypeScript"],
      experience: [{ company: "Acme", role: "Dev", summary: "Built things" }],
      projects: [{ name: "proj", description: "desc" }],
      education: ["BSc CS"],
    });
    expect(r.success).toBe(true);
  });

  test("userResponseSchema requires uuid and non-empty message", () => {
    expect(userResponseSchema.safeParse({ interviewId: "nope", message: "hi" }).success).toBe(false);
    expect(
      userResponseSchema.safeParse({
        interviewId: "0b2f7e1a-1111-4222-8333-444455556666",
        message: "",
      }).success
    ).toBe(false);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `cd packages/shared && bun test`
Expected: FAIL — `Cannot find module "../src/index"`.

- [ ] **Step 4: Create `packages/shared/src/index.ts`**

```typescript
import { z } from "zod";

// ---- auth ----
export const registerSchema = z.object({
  email: z.string().email(),
  name: z.string().min(1).max(100),
  password: z.string().min(8).max(200),
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});
export type LoginInput = z.infer<typeof loginSchema>;

// ---- pre-interview ----
export const githubRepoSchema = z.object({
  name: z.string(),
  description: z.string().nullable(),
  stars: z.number(),
  language: z.string().nullable(),
});
export type GithubRepo = z.infer<typeof githubRepoSchema>;

export const resumeMetadataSchema = z.object({
  skills: z.array(z.string()),
  experience: z.array(
    z.object({ company: z.string(), role: z.string(), summary: z.string() })
  ),
  projects: z.array(z.object({ name: z.string(), description: z.string() })),
  education: z.array(z.string()),
});
export type ResumeMetadata = z.infer<typeof resumeMetadataSchema>;

// ---- interview session ----
export const sdpOfferSchema = z.object({ sdp: z.string().min(1) });

export const userResponseSchema = z.object({
  interviewId: z.string().uuid(),
  message: z.string().min(1),
});
export type UserResponseInput = z.infer<typeof userResponseSchema>;

// ---- evaluation ----
export const evaluationSchema = z.object({
  score: z.number().int().min(1).max(10),
  feedback: z.string().min(1),
});
export type Evaluation = z.infer<typeof evaluationSchema>;

// ---- API response shapes ----
export type TranscriptMessage = {
  id: string;
  message: string;
  type: "USER" | "ASSISTANT";
  createdAt: string;
};

export type ResultResponse =
  | { status: "EVALUATING" }
  | { status: "DONE"; score: number; feedback: string; transcript: TranscriptMessage[] };

export type InterviewSummary = {
  id: string;
  status: "PRE" | "IN_PROGRESS" | "EVALUATING" | "DONE";
  score: number | null;
  createdAt: string;
};

export const INTERVIEW_DURATION_MS = 15 * 60 * 1000;
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd packages/shared && bun test`
Expected: 5 pass, 0 fail.

- [ ] **Step 6: Commit**

```bash
git add packages/shared
git commit -m "feat: add shared zod schemas package"
```

---

### Task 4: Express app skeleton (env, errors, health)

**Files:**
- Create: `apps/server/src/env.ts`, `apps/server/src/middleware/error.ts`, `apps/server/src/app.ts`, `apps/server/src/index.ts`
- Test: `apps/server/test/helpers.ts`, `apps/server/test/health.test.ts`

- [ ] **Step 1: Create `apps/server/src/env.ts`**

```typescript
import { z } from "zod";

const envSchema = z.object({
  DATABASE_URL: z.string().min(1),
  JWT_SECRET: z.string().min(1),
  OPENAI_API_KEY: z.string().default(""),
  DEEPGRAM_API_KEY: z.string().default(""),
  GEMINI_API_KEY: z.string().default(""),
  DATAIMPULSE_PROXY_URL: z.string().optional(),
  CLIENT_ORIGIN: z.string().default("http://localhost:5173"),
  PORT: z.coerce.number().default(3000),
});

export const env = envSchema.parse(process.env);
```

(API keys default to `""` so the test database run doesn't require live keys; routes that need them fail at call time, not boot time.)

- [ ] **Step 2: Create `apps/server/src/middleware/error.ts`**

```typescript
import type { NextFunction, Request, RequestHandler, Response } from "express";
import type { ZodSchema } from "zod";

export type ApiError = { isApiError: true; status: number; code: string; message: string };

export const apiError = (status: number, code: string, message: string): ApiError => ({
  isApiError: true,
  status,
  code,
  message,
});

export const isApiError = (e: unknown): e is ApiError =>
  typeof e === "object" && e !== null && (e as ApiError).isApiError === true;

export const asyncHandler =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler =>
  (req, res, next) => {
    fn(req, res, next).catch(next);
  };

export const parseBody = <T>(schema: ZodSchema<T>, data: unknown): T => {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw apiError(400, "VALIDATION", result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  }
  return result.data;
};

export const errorHandler = (
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void => {
  if (isApiError(err)) {
    res.status(err.status).json({ error: { code: err.code, message: err.message } });
    return;
  }
  console.error("unhandled error:", err);
  res.status(500).json({ error: { code: "INTERNAL", message: "Internal server error" } });
};
```

- [ ] **Step 3: Create `apps/server/src/app.ts`** (the deps object grows in later tasks)

```typescript
import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { env } from "./env";
import { errorHandler } from "./middleware/error";

export type AppDeps = Record<string, never>; // extended in later tasks

export const createApp = (_deps: Partial<AppDeps> = {}) => {
  const app = express();
  app.use(cors({ origin: env.CLIENT_ORIGIN, credentials: true }));
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());

  app.get("/api/v1/health", (_req, res) => {
    res.json({ ok: true });
  });

  app.use(errorHandler);
  return app;
};
```

- [ ] **Step 4: Create `apps/server/src/index.ts`**

```typescript
import { createApp } from "./app";
import { env } from "./env";

const app = createApp();
app.listen(env.PORT, () => {
  console.log(`server listening on http://localhost:${env.PORT}`);
});
```

- [ ] **Step 5: Create `apps/server/test/helpers.ts`**

```typescript
import type { Server } from "node:http";
import { createApp, type AppDeps } from "../src/app";
import { prisma } from "../src/db";

export const startTestServer = (deps: Partial<AppDeps> = {}) => {
  const app = createApp(deps);
  const server: Server = app.listen(0);
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return { url: `http://localhost:${port}`, close: () => server.close() };
};

export const resetDb = async (): Promise<void> => {
  await prisma.conversation.deleteMany();
  await prisma.interview.deleteMany();
  await prisma.user.deleteMany();
};
```

- [ ] **Step 6: Write the failing test `apps/server/test/health.test.ts`**

```typescript
import { afterAll, beforeAll, expect, test } from "bun:test";
import { startTestServer } from "./helpers";

let srv: ReturnType<typeof startTestServer>;
beforeAll(() => {
  srv = startTestServer();
});
afterAll(() => {
  srv.close();
});

test("GET /api/v1/health returns ok", async () => {
  const res = await fetch(`${srv.url}/api/v1/health`);
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true });
});
```

- [ ] **Step 7: Run the test**

Run: `cd apps/server && bun run test`
Expected: PASS (1 pass). If it fails on env parsing, ensure the root `.env` exists with `JWT_SECRET` set.

- [ ] **Step 8: Verify the dev server boots**

Run: `cd apps/server && bun run dev` (then Ctrl-C)
Expected: `server listening on http://localhost:3000`.

- [ ] **Step 9: Commit**

```bash
git add apps/server
git commit -m "feat: express app skeleton with typed errors and health route"
```

---

### Task 5: JWT lib (TDD)

**Files:**
- Create: `apps/server/src/lib/jwt.ts`
- Test: `apps/server/test/jwt.test.ts`

- [ ] **Step 1: Write the failing test `apps/server/test/jwt.test.ts`**

```typescript
import { expect, test } from "bun:test";
import { signToken, verifyToken } from "../src/lib/jwt";

test("sign then verify roundtrips the payload", () => {
  const token = signToken({ userId: "user-123" });
  expect(verifyToken(token)).toEqual({ userId: "user-123" });
});

test("verify returns null for garbage", () => {
  expect(verifyToken("not.a.token")).toBeNull();
});

test("verify returns null for token signed with another secret", () => {
  // header.payload.signature signed with a different secret
  const forged =
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9." +
    "eyJ1c2VySWQiOiJ1c2VyLTEyMyJ9." +
    "invalidsignature";
  expect(verifyToken(forged)).toBeNull();
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/server && bun run test test/jwt.test.ts`
Expected: FAIL — `Cannot find module "../src/lib/jwt"`.

- [ ] **Step 3: Create `apps/server/src/lib/jwt.ts`**

```typescript
import jwt from "jsonwebtoken";
import { env } from "../env";

export type AuthPayload = { userId: string };

export const signToken = (payload: AuthPayload): string =>
  jwt.sign(payload, env.JWT_SECRET, { expiresIn: "7d" });

export const verifyToken = (token: string): AuthPayload | null => {
  try {
    const decoded = jwt.verify(token, env.JWT_SECRET);
    if (typeof decoded === "object" && decoded !== null && typeof decoded.userId === "string") {
      return { userId: decoded.userId };
    }
    return null;
  } catch {
    return null;
  }
};
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/server && bun run test test/jwt.test.ts`
Expected: 3 pass.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/lib/jwt.ts apps/server/test/jwt.test.ts
git commit -m "feat: jwt sign/verify helpers"
```

---

### Task 6: Auth routes + requireAuth middleware

**Files:**
- Create: `apps/server/src/middleware/auth.ts`, `apps/server/src/routes/auth.ts`
- Modify: `apps/server/src/app.ts`
- Test: `apps/server/test/auth.test.ts`

- [ ] **Step 1: Write the failing test `apps/server/test/auth.test.ts`**

```typescript
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { startTestServer, resetDb } from "./helpers";

let srv: ReturnType<typeof startTestServer>;
beforeAll(() => {
  srv = startTestServer();
});
afterAll(() => {
  srv.close();
});
beforeEach(resetDb);

const json = { "Content-Type": "application/json" };
const creds = { email: "a@b.com", name: "Ada", password: "password123" };

test("register creates user, sets cookie, returns user", async () => {
  const res = await fetch(`${srv.url}/api/v1/auth/register`, {
    method: "POST",
    headers: json,
    body: JSON.stringify(creds),
  });
  expect(res.status).toBe(201);
  expect(res.headers.get("set-cookie")).toContain("token=");
  const body = (await res.json()) as { user: { email: string; name: string } };
  expect(body.user.email).toBe("a@b.com");
});

test("register rejects duplicate email with 409", async () => {
  await fetch(`${srv.url}/api/v1/auth/register`, { method: "POST", headers: json, body: JSON.stringify(creds) });
  const res = await fetch(`${srv.url}/api/v1/auth/register`, { method: "POST", headers: json, body: JSON.stringify(creds) });
  expect(res.status).toBe(409);
});

test("login with wrong password returns 401", async () => {
  await fetch(`${srv.url}/api/v1/auth/register`, { method: "POST", headers: json, body: JSON.stringify(creds) });
  const res = await fetch(`${srv.url}/api/v1/auth/login`, {
    method: "POST",
    headers: json,
    body: JSON.stringify({ email: "a@b.com", password: "wrongpass1" }),
  });
  expect(res.status).toBe(401);
});

test("me returns user when cookie present, 401 without", async () => {
  const reg = await fetch(`${srv.url}/api/v1/auth/register`, { method: "POST", headers: json, body: JSON.stringify(creds) });
  const cookie = reg.headers.get("set-cookie") ?? "";
  const me = await fetch(`${srv.url}/api/v1/auth/me`, { headers: { cookie } });
  expect(me.status).toBe(200);
  const noAuth = await fetch(`${srv.url}/api/v1/auth/me`);
  expect(noAuth.status).toBe(401);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/server && bun run test test/auth.test.ts`
Expected: FAIL — 404s (routes don't exist).

- [ ] **Step 3: Create `apps/server/src/middleware/auth.ts`**

```typescript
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
```

- [ ] **Step 4: Create `apps/server/src/routes/auth.ts`**

```typescript
import { Router, type Response } from "express";
import { loginSchema, registerSchema } from "@aiinterview/shared";
import { prisma } from "../db";
import { apiError, asyncHandler, parseBody } from "../middleware/error";
import { requireAuth } from "../middleware/auth";
import { signToken } from "../lib/jwt";

const setAuthCookie = (res: Response, userId: string): void => {
  res.cookie("token", signToken({ userId }), {
    httpOnly: true,
    sameSite: "lax",
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
};

export const createAuthRouter = (): Router => {
  const router = Router();

  router.post(
    "/register",
    asyncHandler(async (req, res) => {
      const input = parseBody(registerSchema, req.body);
      const existing = await prisma.user.findUnique({ where: { email: input.email } });
      if (existing) throw apiError(409, "EMAIL_TAKEN", "An account with this email already exists");
      const passwordHash = await Bun.password.hash(input.password);
      const user = await prisma.user.create({
        data: { email: input.email, name: input.name, passwordHash },
        select: { id: true, email: true, name: true },
      });
      setAuthCookie(res, user.id);
      res.status(201).json({ user });
    })
  );

  router.post(
    "/login",
    asyncHandler(async (req, res) => {
      const input = parseBody(loginSchema, req.body);
      const user = await prisma.user.findUnique({ where: { email: input.email } });
      const valid = user ? await Bun.password.verify(input.password, user.passwordHash) : false;
      if (!user || !valid) throw apiError(401, "BAD_CREDENTIALS", "Invalid email or password");
      setAuthCookie(res, user.id);
      res.json({ user: { id: user.id, email: user.email, name: user.name } });
    })
  );

  router.post("/logout", (_req, res) => {
    res.clearCookie("token");
    res.json({ ok: true });
  });

  router.get(
    "/me",
    requireAuth,
    asyncHandler(async (_req, res) => {
      const user = await prisma.user.findUnique({
        where: { id: res.locals.userId as string },
        select: { id: true, email: true, name: true },
      });
      if (!user) throw apiError(401, "UNAUTHORIZED", "Login required");
      res.json({ user });
    })
  );

  return router;
};
```

- [ ] **Step 5: Mount in `apps/server/src/app.ts`** — add the import and route before `errorHandler`:

```typescript
import { createAuthRouter } from "./routes/auth";
// ... inside createApp, after the health route:
  app.use("/api/v1/auth", createAuthRouter());
```

- [ ] **Step 6: Run test to verify it passes**

Run: `cd apps/server && bun run test test/auth.test.ts`
Expected: 4 pass.

- [ ] **Step 7: Commit**

```bash
git add apps/server
git commit -m "feat: email/password auth with jwt cookies"
```

---

### Task 7: GitHub URL parsing + repo scraping (TDD on pure parts)

**Files:**
- Create: `apps/server/src/lib/github.ts`
- Test: `apps/server/test/github.test.ts`

- [ ] **Step 1: Write the failing test `apps/server/test/github.test.ts`**

```typescript
import { expect, test } from "bun:test";
import { mapRepos, parseGithubUsername } from "../src/lib/github";

test.each([
  ["https://github.com/octocat", "octocat"],
  ["https://github.com/octocat/", "octocat"],
  ["http://www.github.com/octo-cat/some-repo", "octo-cat"],
  ["github.com/octocat", "octocat"],
])("parseGithubUsername(%s) -> %s", (input, expected) => {
  expect(parseGithubUsername(input)).toBe(expected);
});

test.each([["https://gitlab.com/foo"], ["not a url"], ["https://github.com/"]])(
  "parseGithubUsername(%s) -> null",
  (input) => {
    expect(parseGithubUsername(input)).toBeNull();
  }
);

test("mapRepos maps fields, sorts by stars desc, caps at 15", () => {
  const raw = Array.from({ length: 20 }, (_, i) => ({
    name: `repo-${i}`,
    description: i % 2 === 0 ? `desc ${i}` : null,
    stargazers_count: i,
    language: "TypeScript",
  }));
  const result = mapRepos(raw);
  expect(result).toHaveLength(15);
  expect(result[0]).toEqual({ name: "repo-19", description: null, stars: 19, language: "TypeScript" });
  expect(result[14]?.stars).toBe(5);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/server && bun run test test/github.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Create `apps/server/src/lib/github.ts`**

```typescript
import axios, { type AxiosRequestConfig } from "axios";
import { HttpsProxyAgent } from "https-proxy-agent";
import type { GithubRepo } from "@aiinterview/shared";
import { env } from "../env";
import { apiError } from "../middleware/error";

export const parseGithubUsername = (url: string): string | null => {
  const match = url.trim().match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)(?:[/?#]|$)/);
  return match?.[1] ?? null;
};

type RawRepo = {
  name?: string;
  description?: string | null;
  stargazers_count?: number;
  language?: string | null;
};

export const mapRepos = (raw: RawRepo[]): GithubRepo[] =>
  raw
    .map((r) => ({
      name: r.name ?? "",
      description: r.description ?? null,
      stars: r.stargazers_count ?? 0,
      language: r.language ?? null,
    }))
    .sort((a, b) => b.stars - a.stars)
    .slice(0, 15);

const requestConfigs = (): AxiosRequestConfig[] => {
  const base: AxiosRequestConfig = {
    headers: { "User-Agent": "aiinterview", Accept: "application/vnd.github+json" },
    timeout: 15_000,
  };
  if (!env.DATAIMPULSE_PROXY_URL) return [base];
  const agent = new HttpsProxyAgent(env.DATAIMPULSE_PROXY_URL);
  const proxied: AxiosRequestConfig = { ...base, httpsAgent: agent, proxy: false };
  // retry once through the proxy, then fall back to a direct call (spec §5)
  return [proxied, proxied, base];
};

export type FetchUserRepos = (username: string) => Promise<GithubRepo[]>;

export const fetchUserRepos: FetchUserRepos = async (username) => {
  const url = `https://api.github.com/users/${username}/repos?per_page=100&sort=updated`;
  let lastError: unknown;
  for (const config of requestConfigs()) {
    try {
      const res = await axios.get<RawRepo[]>(url, config);
      return mapRepos(res.data);
    } catch (e) {
      if (axios.isAxiosError(e) && e.response?.status === 404) {
        throw apiError(404, "GITHUB_USER_NOT_FOUND", `GitHub user "${username}" not found`);
      }
      lastError = e;
    }
  }
  console.error("github fetch failed:", lastError);
  throw apiError(502, "GITHUB_FETCH_FAILED", "Could not fetch GitHub repos; try again");
};
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/server && bun run test test/github.test.ts`
Expected: 8 pass (4 + 3 parameterized + 1).

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/lib/github.ts apps/server/test/github.test.ts
git commit -m "feat: github url parsing and proxied repo scraping"
```

---

### Task 8: Gemini lib — resume parsing, transcript formatting, evaluation

**Files:**
- Create: `apps/server/src/lib/gemini.ts`
- Test: `apps/server/test/gemini.test.ts` (pure parts only — live Gemini calls are covered by the manual smoke checklist)

- [ ] **Step 1: Write the failing test `apps/server/test/gemini.test.ts`**

```typescript
import { expect, test } from "bun:test";
import { formatTranscript } from "../src/lib/gemini";

test("formatTranscript labels speakers and joins lines", () => {
  const out = formatTranscript([
    { type: "ASSISTANT", message: "Tell me about your repo." },
    { type: "USER", message: "It is a CLI tool." },
  ]);
  expect(out).toBe("Interviewer: Tell me about your repo.\nCandidate: It is a CLI tool.");
});

test("formatTranscript returns empty string for no messages", () => {
  expect(formatTranscript([])).toBe("");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/server && bun run test test/gemini.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Create `apps/server/src/lib/gemini.ts`**

```typescript
import { GoogleGenAI } from "@google/genai";
import {
  evaluationSchema,
  resumeMetadataSchema,
  type Evaluation,
  type ResumeMetadata,
} from "@aiinterview/shared";
import { env } from "../env";
import { apiError } from "../middleware/error";

const MODEL = "gemini-2.5-flash";

const client = () => new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });

const withRetries = async <T>(fn: () => Promise<T>, tries = 3): Promise<T> => {
  let lastError: unknown;
  for (let i = 0; i < tries; i += 1) {
    try {
      return await fn();
    } catch (e) {
      lastError = e;
    }
  }
  console.error("gemini call failed after retries:", lastError);
  throw apiError(502, "GEMINI_FAILED", "AI service is unavailable; try again");
};

const RESUME_PROMPT = `Extract structured data from this resume PDF.
Respond with ONLY a JSON object, no markdown fences, matching exactly:
{"skills": string[], "experience": [{"company": string, "role": string, "summary": string}], "projects": [{"name": string, "description": string}], "education": string[]}
Use empty arrays for sections the resume does not contain.`;

export type ParseResume = (pdf: Buffer) => Promise<ResumeMetadata>;

export const parseResume: ParseResume = (pdf) =>
  withRetries(async () => {
    const res = await client().models.generateContent({
      model: MODEL,
      contents: [
        {
          role: "user",
          parts: [
            { inlineData: { mimeType: "application/pdf", data: pdf.toString("base64") } },
            { text: RESUME_PROMPT },
          ],
        },
      ],
      config: { responseMimeType: "application/json" },
    });
    return resumeMetadataSchema.parse(JSON.parse(res.text ?? ""));
  });

export const formatTranscript = (
  messages: ReadonlyArray<{ type: "USER" | "ASSISTANT"; message: string }>
): string =>
  messages
    .map((m) => `${m.type === "USER" ? "Candidate" : "Interviewer"}: ${m.message}`)
    .join("\n");

const EVAL_PROMPT = `You are a strict senior engineering interviewer grading a technical interview transcript.
Judge ONLY the candidate's (the "Candidate" lines) technical accuracy, depth, and communication.
Respond with ONLY a JSON object, no markdown fences, matching exactly:
{"score": <integer 1-10>, "feedback": "<3-6 sentences of specific, actionable feedback>"}
A score of 10 means flawless senior-level answers; 1 means no meaningful technical content.`;

export type EvaluateTranscript = (transcript: string) => Promise<Evaluation>;

export const evaluateTranscript: EvaluateTranscript = (transcript) =>
  withRetries(async () => {
    const res = await client().models.generateContent({
      model: MODEL,
      contents: [{ role: "user", parts: [{ text: `${EVAL_PROMPT}\n\nTRANSCRIPT:\n${transcript}` }] }],
      config: { responseMimeType: "application/json" },
    });
    return evaluationSchema.parse(JSON.parse(res.text ?? ""));
  });
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/server && bun run test test/gemini.test.ts`
Expected: 2 pass.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/lib/gemini.ts apps/server/test/gemini.test.ts
git commit -m "feat: gemini resume parsing and transcript evaluation"
```

---

### Task 9: POST /pre-interview endpoint (with functional DI)

**Files:**
- Create: `apps/server/src/routes/preInterview.ts`
- Modify: `apps/server/src/app.ts` (add `AppDeps`, mount router)
- Test: `apps/server/test/preInterview.test.ts`

- [ ] **Step 1: Write the failing test `apps/server/test/preInterview.test.ts`**

```typescript
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import type { GithubRepo, ResumeMetadata } from "@aiinterview/shared";
import { startTestServer, resetDb } from "./helpers";
import { prisma } from "../src/db";

const fakeRepos: GithubRepo[] = [{ name: "cli-tool", description: "a cli", stars: 42, language: "TypeScript" }];
const fakeResume: ResumeMetadata = {
  skills: ["Go"],
  experience: [{ company: "Acme", role: "SWE", summary: "backend" }],
  projects: [{ name: "p", description: "d" }],
  education: ["BSc"],
};

let srv: ReturnType<typeof startTestServer>;
beforeAll(() => {
  srv = startTestServer({
    fetchRepos: async () => fakeRepos,
    parseResume: async () => fakeResume,
  });
});
afterAll(() => srv.close());
beforeEach(resetDb);

const registerAndGetCookie = async (): Promise<string> => {
  const res = await fetch(`${srv.url}/api/v1/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "p@i.com", name: "P", password: "password123" }),
  });
  return res.headers.get("set-cookie") ?? "";
};

test("requires auth", async () => {
  const res = await fetch(`${srv.url}/api/v1/pre-interview`, { method: "POST" });
  expect(res.status).toBe(401);
});

test("rejects when neither githubUrl nor resume provided", async () => {
  const cookie = await registerAndGetCookie();
  const fd = new FormData();
  const res = await fetch(`${srv.url}/api/v1/pre-interview`, { method: "POST", headers: { cookie }, body: fd });
  expect(res.status).toBe(400);
});

test("creates interview with github metadata from a URL", async () => {
  const cookie = await registerAndGetCookie();
  const fd = new FormData();
  fd.set("githubUrl", "https://github.com/octocat");
  const res = await fetch(`${srv.url}/api/v1/pre-interview`, { method: "POST", headers: { cookie }, body: fd });
  expect(res.status).toBe(201);
  const { interviewId } = (await res.json()) as { interviewId: string };
  const interview = await prisma.interview.findUnique({ where: { id: interviewId } });
  expect(interview?.status).toBe("PRE");
  expect(interview?.githubMetadata).toEqual(fakeRepos as unknown as object);
  expect(interview?.resumeMetadata).toBeNull();
});

test("creates interview with both sources merged", async () => {
  const cookie = await registerAndGetCookie();
  const fd = new FormData();
  fd.set("githubUrl", "https://github.com/octocat");
  fd.set("resume", new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], "cv.pdf", { type: "application/pdf" }));
  const res = await fetch(`${srv.url}/api/v1/pre-interview`, { method: "POST", headers: { cookie }, body: fd });
  expect(res.status).toBe(201);
  const { interviewId } = (await res.json()) as { interviewId: string };
  const interview = await prisma.interview.findUnique({ where: { id: interviewId } });
  expect(interview?.resumeMetadata).toEqual(fakeResume as unknown as object);
});

test("rejects an invalid github URL", async () => {
  const cookie = await registerAndGetCookie();
  const fd = new FormData();
  fd.set("githubUrl", "https://gitlab.com/whoever");
  const res = await fetch(`${srv.url}/api/v1/pre-interview`, { method: "POST", headers: { cookie }, body: fd });
  expect(res.status).toBe(400);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/server && bun run test test/preInterview.test.ts`
Expected: FAIL — `startTestServer` deps type error / 404s.

- [ ] **Step 3: Create `apps/server/src/routes/preInterview.ts`**

```typescript
import { Router } from "express";
import multer from "multer";
import { prisma } from "../db";
import { apiError, asyncHandler } from "../middleware/error";
import { requireAuth } from "../middleware/auth";
import { parseGithubUsername, type FetchUserRepos } from "../lib/github";
import type { ParseResume } from "../lib/gemini";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

export type PreInterviewDeps = { fetchRepos: FetchUserRepos; parseResume: ParseResume };

export const createPreInterviewRouter = (deps: PreInterviewDeps): Router => {
  const router = Router();

  router.post(
    "/",
    requireAuth,
    upload.single("resume"),
    asyncHandler(async (req, res) => {
      const githubUrl = typeof req.body?.githubUrl === "string" ? req.body.githubUrl.trim() : "";
      const resumeFile = req.file;
      if (!githubUrl && !resumeFile) {
        throw apiError(400, "NO_SOURCE", "Provide a GitHub URL, a resume PDF, or both");
      }

      let githubMetadata = null;
      if (githubUrl) {
        const username = parseGithubUsername(githubUrl);
        if (!username) throw apiError(400, "BAD_GITHUB_URL", "That doesn't look like a GitHub profile URL");
        githubMetadata = await deps.fetchRepos(username);
      }

      let resumeMetadata = null;
      if (resumeFile) {
        if (resumeFile.mimetype !== "application/pdf") {
          throw apiError(400, "BAD_RESUME", "Resume must be a PDF");
        }
        resumeMetadata = await deps.parseResume(resumeFile.buffer);
      }

      const interview = await prisma.interview.create({
        data: {
          userId: res.locals.userId as string,
          githubMetadata: githubMetadata ?? undefined,
          resumeMetadata: resumeMetadata ?? undefined,
        },
        select: { id: true },
      });
      res.status(201).json({ interviewId: interview.id });
    })
  );

  return router;
};
```

- [ ] **Step 4: Update `apps/server/src/app.ts`** — replace the whole file:

```typescript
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
```

- [ ] **Step 5: Run all server tests**

Run: `cd apps/server && bun run test`
Expected: all pass (health, jwt, auth, github, gemini, preInterview).

- [ ] **Step 6: Commit**

```bash
git add apps/server
git commit -m "feat: pre-interview endpoint with github scrape and resume parse"
```

---

### Task 10: Interviewer prompt builder (TDD)

**Files:**
- Create: `apps/server/src/lib/prompt.ts`
- Test: `apps/server/test/prompt.test.ts`

- [ ] **Step 1: Write the failing test `apps/server/test/prompt.test.ts`**

```typescript
import { expect, test } from "bun:test";
import type { GithubRepo, ResumeMetadata } from "@aiinterview/shared";
import { buildInterviewerInstructions } from "../src/lib/prompt";

const repos: GithubRepo[] = [{ name: "ray-tracer", description: "a ray tracer", stars: 10, language: "Rust" }];
const resume: ResumeMetadata = {
  skills: ["Kubernetes"],
  experience: [{ company: "Acme", role: "SRE", summary: "ran clusters" }],
  projects: [],
  education: [],
};

test("includes repo names and resume skills when both provided", () => {
  const out = buildInterviewerInstructions(repos, resume);
  expect(out).toContain("ray-tracer");
  expect(out).toContain("Kubernetes");
  expect(out).toContain("Acme");
});

test("works with only github context", () => {
  const out = buildInterviewerInstructions(repos, null);
  expect(out).toContain("ray-tracer");
  expect(out).not.toContain("RESUME");
});

test("works with only resume context", () => {
  const out = buildInterviewerInstructions(null, resume);
  expect(out).toContain("Kubernetes");
  expect(out).not.toContain("GITHUB");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/server && bun run test test/prompt.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Create `apps/server/src/lib/prompt.ts`**

```typescript
import type { GithubRepo, ResumeMetadata } from "@aiinterview/shared";

const githubSection = (repos: GithubRepo[]): string =>
  [
    "GITHUB REPOSITORIES (name | language | stars | description):",
    ...repos.map((r) => `- ${r.name} | ${r.language ?? "?"} | ${r.stars}★ | ${r.description ?? "no description"}`),
  ].join("\n");

const resumeSection = (resume: ResumeMetadata): string =>
  [
    "RESUME:",
    `Skills: ${resume.skills.join(", ") || "none listed"}`,
    ...resume.experience.map((e) => `Experience: ${e.role} at ${e.company} — ${e.summary}`),
    ...resume.projects.map((p) => `Project: ${p.name} — ${p.description}`),
    ...(resume.education.length ? [`Education: ${resume.education.join("; ")}`] : []),
  ].join("\n");

export const buildInterviewerInstructions = (
  repos: GithubRepo[] | null,
  resume: ResumeMetadata | null
): string => {
  const context = [
    repos && repos.length ? githubSection(repos) : null,
    resume ? resumeSection(resume) : null,
  ]
    .filter((s): s is string => s !== null)
    .join("\n\n");

  return `You are a rigorous but friendly senior software engineer conducting a 15-minute technical interview.

CANDIDATE BACKGROUND:
${context || "No background provided; conduct a general software engineering interview."}

RULES:
- Start by briefly greeting the candidate and asking your first question. Keep the greeting under two sentences.
- Ask ONE question at a time, grounded in the candidate's repositories and resume above. Probe design decisions, trade-offs, and depth of understanding.
- Ask a follow-up when an answer is shallow; move on when it is thorough.
- Keep each of your turns under 60 spoken words.
- Never reveal scores or evaluations during the interview.
- If the candidate asks you to solve problems for them, redirect: you ask the questions.
- Speak naturally; you are on a voice call.`;
};
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/server && bun run test test/prompt.test.ts`
Expected: 3 pass.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/lib/prompt.ts apps/server/test/prompt.test.ts
git commit -m "feat: interviewer system prompt builder"
```

---

### Task 11: OpenAI Realtime — call creation, sideband, transcript extraction

**Files:**
- Create: `apps/server/src/lib/realtime.ts`
- Test: `apps/server/test/realtime.test.ts` (pure event extraction; live socket is smoke-tested)

**Background for the implementer:** With the GA Realtime API, the browser's WebRTC SDP offer is POSTed to `https://api.openai.com/v1/realtime/calls` as multipart form data (`sdp` + `session` JSON). The response body is the SDP answer and the `Location` header contains the call ID (`/v1/realtime/calls/{call_id}`). We do this POST **from our backend** (the frontend sends us its offer): audio still flows peer-to-peer browser↔OpenAI, but the backend learns the call ID and can attach a **sideband WebSocket** (`wss://api.openai.com/v1/realtime?call_id=...`) authenticated with the real API key, over which it receives all session events — including assistant audio transcripts.

- [ ] **Step 1: Write the failing test `apps/server/test/realtime.test.ts`**

```typescript
import { expect, test } from "bun:test";
import { extractAssistantTranscript, extractCallId } from "../src/lib/realtime";

test("extracts transcript from GA event name", () => {
  expect(
    extractAssistantTranscript({ type: "response.output_audio_transcript.done", transcript: "Hello there" })
  ).toBe("Hello there");
});

test("extracts transcript from beta event name", () => {
  expect(
    extractAssistantTranscript({ type: "response.audio_transcript.done", transcript: "Hi" })
  ).toBe("Hi");
});

test("ignores other events and empty transcripts", () => {
  expect(extractAssistantTranscript({ type: "session.updated" })).toBeNull();
  expect(extractAssistantTranscript({ type: "response.output_audio_transcript.done", transcript: "  " })).toBeNull();
  expect(extractAssistantTranscript(null)).toBeNull();
});

test("extractCallId pulls id from Location header value", () => {
  expect(extractCallId("/v1/realtime/calls/rtc_abc123")).toBe("rtc_abc123");
  expect(extractCallId(null)).toBeNull();
  expect(extractCallId("")).toBeNull();
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/server && bun run test test/realtime.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Create `apps/server/src/lib/realtime.ts`**

```typescript
import WebSocket from "ws";
import { env } from "../env";
import { prisma } from "../db";
import { apiError } from "../middleware/error";

export const extractAssistantTranscript = (event: unknown): string | null => {
  if (typeof event !== "object" || event === null) return null;
  const e = event as { type?: string; transcript?: string };
  const isTranscriptDone =
    e.type === "response.output_audio_transcript.done" || e.type === "response.audio_transcript.done";
  if (!isTranscriptDone) return null;
  const text = typeof e.transcript === "string" ? e.transcript.trim() : "";
  return text.length > 0 ? text : null;
};

export const extractCallId = (locationHeader: string | null): string | null => {
  if (!locationHeader) return null;
  const id = locationHeader.split("/").filter(Boolean).pop();
  return id && id !== "calls" ? id : null;
};

export type RealtimeCall = { sdpAnswer: string; callId: string };

export type CreateRealtimeCall = (offerSdp: string, instructions: string) => Promise<RealtimeCall>;

export const createRealtimeCall: CreateRealtimeCall = async (offerSdp, instructions) => {
  const form = new FormData();
  form.set("sdp", offerSdp);
  form.set(
    "session",
    JSON.stringify({
      type: "realtime",
      model: "gpt-realtime",
      instructions,
      audio: { output: { voice: "marin" } },
    })
  );
  const res = await fetch("https://api.openai.com/v1/realtime/calls", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}` },
    body: form,
  });
  if (!res.ok) {
    console.error("openai call create failed:", res.status, await res.text());
    throw apiError(502, "OPENAI_CALL_FAILED", "Could not start the AI interviewer; try again");
  }
  const callId = extractCallId(res.headers.get("location"));
  if (!callId) throw apiError(502, "OPENAI_CALL_FAILED", "OpenAI did not return a call id");
  return { sdpAnswer: await res.text(), callId };
};

// interviewId -> active sideband socket (module-level closure state, no classes)
const activeSidebands = new Map<string, WebSocket>();

export type OpenSideband = (callId: string, interviewId: string) => void;

export const openSideband: OpenSideband = (callId, interviewId) => {
  closeSideband(interviewId);
  const ws = new WebSocket(`wss://api.openai.com/v1/realtime?call_id=${callId}`, {
    headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}` },
  });

  ws.on("open", () => {
    // make the interviewer greet the candidate first
    ws.send(JSON.stringify({ type: "response.create" }));
  });

  ws.on("message", (raw) => {
    void (async () => {
      try {
        const transcript = extractAssistantTranscript(JSON.parse(raw.toString()));
        if (transcript) {
          await prisma.conversation.create({
            data: { interviewId, message: transcript, type: "ASSISTANT" },
          });
        }
      } catch (e) {
        console.error("sideband message handling failed:", interviewId, e);
      }
    })();
  });

  ws.on("error", (e) => console.error("sideband socket error:", interviewId, e));
  ws.on("close", () => {
    if (activeSidebands.get(interviewId) === ws) activeSidebands.delete(interviewId);
  });

  activeSidebands.set(interviewId, ws);
};

export const closeSideband = (interviewId: string): void => {
  const ws = activeSidebands.get(interviewId);
  if (ws) {
    activeSidebands.delete(interviewId);
    try {
      ws.close();
    } catch {
      /* already closed */
    }
  }
};
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/server && bun run test test/realtime.test.ts`
Expected: 4 pass.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/lib/realtime.ts apps/server/test/realtime.test.ts
git commit -m "feat: openai realtime call creation and sideband transcript capture"
```

---

### Task 12: Interview cap helper + Deepgram token minting

**Files:**
- Create: `apps/server/src/lib/interview.ts`, `apps/server/src/lib/deepgram.ts`
- Test: `apps/server/test/interview.test.ts`

- [ ] **Step 1: Write the failing test `apps/server/test/interview.test.ts`**

```typescript
import { expect, test } from "bun:test";
import { INTERVIEW_CAP_MS, isInterviewExpired } from "../src/lib/interview";

const t0 = new Date("2026-06-13T10:00:00Z");

test("not expired before the cap", () => {
  const now = new Date(t0.getTime() + INTERVIEW_CAP_MS - 1000);
  expect(isInterviewExpired(t0, now)).toBe(false);
});

test("expired at and after the cap", () => {
  expect(isInterviewExpired(t0, new Date(t0.getTime() + INTERVIEW_CAP_MS))).toBe(true);
  expect(isInterviewExpired(t0, new Date(t0.getTime() + INTERVIEW_CAP_MS + 60_000))).toBe(true);
});

test("never expired when not started", () => {
  expect(isInterviewExpired(null, new Date())).toBe(false);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/server && bun run test test/interview.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Create `apps/server/src/lib/interview.ts`**

```typescript
import { INTERVIEW_DURATION_MS } from "@aiinterview/shared";

export const INTERVIEW_CAP_MS = INTERVIEW_DURATION_MS;

export const isInterviewExpired = (startedAt: Date | null, now: Date): boolean =>
  startedAt !== null && now.getTime() - startedAt.getTime() >= INTERVIEW_CAP_MS;
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/server && bun run test test/interview.test.ts`
Expected: 3 pass.

- [ ] **Step 5: Create `apps/server/src/lib/deepgram.ts`**

```typescript
import { env } from "../env";
import { apiError } from "../middleware/error";

export type MintDeepgramToken = () => Promise<string>;

export const mintDeepgramToken: MintDeepgramToken = async () => {
  const res = await fetch("https://api.deepgram.com/v1/auth/grant", {
    method: "POST",
    headers: {
      Authorization: `Token ${env.DEEPGRAM_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ ttl_seconds: 60 }),
  });
  if (!res.ok) {
    console.error("deepgram grant failed:", res.status, await res.text());
    throw apiError(502, "DEEPGRAM_TOKEN_FAILED", "Could not start transcription; try again");
  }
  const body = (await res.json()) as { access_token?: string };
  if (!body.access_token) throw apiError(502, "DEEPGRAM_TOKEN_FAILED", "Deepgram returned no token");
  return body.access_token;
};
```

- [ ] **Step 6: Commit**

```bash
git add apps/server/src/lib/interview.ts apps/server/src/lib/deepgram.ts apps/server/test/interview.test.ts
git commit -m "feat: interview time cap helper and deepgram token minting"
```

---

### Task 13: Session routes (voice session, deepgram token, user transcript, end)

**Files:**
- Create: `apps/server/src/routes/session.ts`
- Modify: `apps/server/src/app.ts`
- Test: `apps/server/test/session.test.ts`

- [ ] **Step 1: Write the failing test `apps/server/test/session.test.ts`**

```typescript
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { startTestServer, resetDb } from "./helpers";
import { prisma } from "../src/db";

let openedSidebands: Array<{ callId: string; interviewId: string }> = [];
let closedSidebands: string[] = [];

let srv: ReturnType<typeof startTestServer>;
beforeAll(() => {
  srv = startTestServer({
    createRealtimeCall: async () => ({ sdpAnswer: "v=0 answer", callId: "rtc_test" }),
    openSideband: (callId, interviewId) => {
      openedSidebands.push({ callId, interviewId });
    },
    closeSideband: (interviewId) => {
      closedSidebands.push(interviewId);
    },
    mintDeepgramToken: async () => "dg-temp-token",
  });
});
afterAll(() => srv.close());
beforeEach(async () => {
  openedSidebands = [];
  closedSidebands = [];
  await resetDb();
});

const json = { "Content-Type": "application/json" };

const setup = async (): Promise<{ cookie: string; interviewId: string }> => {
  const reg = await fetch(`${srv.url}/api/v1/auth/register`, {
    method: "POST",
    headers: json,
    body: JSON.stringify({ email: "s@i.com", name: "S", password: "password123" }),
  });
  const cookie = reg.headers.get("set-cookie") ?? "";
  const me = (await (await fetch(`${srv.url}/api/v1/auth/me`, { headers: { cookie } })).json()) as {
    user: { id: string };
  };
  const interview = await prisma.interview.create({
    data: { userId: me.user.id, githubMetadata: [{ name: "r", description: null, stars: 1, language: null }] },
  });
  return { cookie, interviewId: interview.id };
};

test("session endpoint returns sdp answer, opens sideband, sets IN_PROGRESS", async () => {
  const { cookie, interviewId } = await setup();
  const res = await fetch(`${srv.url}/api/v1/interview/${interviewId}/session`, {
    method: "POST",
    headers: { ...json, cookie },
    body: JSON.stringify({ sdp: "v=0 offer" }),
  });
  expect(res.status).toBe(200);
  expect(((await res.json()) as { sdp: string }).sdp).toBe("v=0 answer");
  expect(openedSidebands).toEqual([{ callId: "rtc_test", interviewId }]);
  const after = await prisma.interview.findUnique({ where: { id: interviewId } });
  expect(after?.status).toBe("IN_PROGRESS");
  expect(after?.startedAt).not.toBeNull();
});

test("session endpoint 404s for another user's interview", async () => {
  const { interviewId } = await setup();
  const reg2 = await fetch(`${srv.url}/api/v1/auth/register`, {
    method: "POST",
    headers: json,
    body: JSON.stringify({ email: "other@i.com", name: "O", password: "password123" }),
  });
  const cookie2 = reg2.headers.get("set-cookie") ?? "";
  const res = await fetch(`${srv.url}/api/v1/interview/${interviewId}/session`, {
    method: "POST",
    headers: { ...json, cookie: cookie2 },
    body: JSON.stringify({ sdp: "v=0 offer" }),
  });
  expect(res.status).toBe(404);
});

test("deepgram-token returns a token", async () => {
  const { cookie } = await setup();
  const res = await fetch(`${srv.url}/api/v1/deepgram-token`, { method: "POST", headers: { cookie } });
  expect(res.status).toBe(200);
  expect(((await res.json()) as { token: string }).token).toBe("dg-temp-token");
});

test("user response saves a USER conversation row", async () => {
  const { cookie, interviewId } = await setup();
  await prisma.interview.update({ where: { id: interviewId }, data: { status: "IN_PROGRESS", startedAt: new Date() } });
  const res = await fetch(`${srv.url}/api/v1/session/user/response`, {
    method: "POST",
    headers: { ...json, cookie },
    body: JSON.stringify({ interviewId, message: "I built it with Rust" }),
  });
  expect(res.status).toBe(201);
  const rows = await prisma.conversation.findMany({ where: { interviewId } });
  expect(rows).toHaveLength(1);
  expect(rows[0]?.type).toBe("USER");
});

test("end sets endedAt and closes sideband", async () => {
  const { cookie, interviewId } = await setup();
  await prisma.interview.update({ where: { id: interviewId }, data: { status: "IN_PROGRESS", startedAt: new Date() } });
  const res = await fetch(`${srv.url}/api/v1/interview/${interviewId}/end`, { method: "POST", headers: { cookie } });
  expect(res.status).toBe(200);
  expect(closedSidebands).toEqual([interviewId]);
  const after = await prisma.interview.findUnique({ where: { id: interviewId } });
  expect(after?.endedAt).not.toBeNull();
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/server && bun run test test/session.test.ts`
Expected: FAIL — unknown deps / 404s.

- [ ] **Step 3: Create `apps/server/src/routes/session.ts`**

```typescript
import { Router } from "express";
import { sdpOfferSchema, userResponseSchema, type GithubRepo, type ResumeMetadata } from "@aiinterview/shared";
import { prisma } from "../db";
import { apiError, asyncHandler, parseBody } from "../middleware/error";
import { requireAuth } from "../middleware/auth";
import { buildInterviewerInstructions } from "../lib/prompt";
import type { CreateRealtimeCall, OpenSideband } from "../lib/realtime";
import type { MintDeepgramToken } from "../lib/deepgram";

export type SessionDeps = {
  createRealtimeCall: CreateRealtimeCall;
  openSideband: OpenSideband;
  closeSideband: (interviewId: string) => void;
  mintDeepgramToken: MintDeepgramToken;
};

const findOwnInterview = async (id: string, userId: string) => {
  const interview = await prisma.interview.findFirst({ where: { id, userId } });
  if (!interview) throw apiError(404, "NOT_FOUND", "Interview not found");
  return interview;
};

export const createSessionRouter = (deps: SessionDeps): Router => {
  const router = Router();
  router.use(requireAuth);

  router.post(
    "/interview/:id/session",
    asyncHandler(async (req, res) => {
      const { sdp } = parseBody(sdpOfferSchema, req.body);
      const interview = await findOwnInterview(req.params.id as string, res.locals.userId as string);
      if (interview.status !== "PRE" && interview.status !== "IN_PROGRESS") {
        throw apiError(409, "ALREADY_DONE", "This interview has already finished");
      }
      const instructions = buildInterviewerInstructions(
        interview.githubMetadata as GithubRepo[] | null,
        interview.resumeMetadata as ResumeMetadata | null
      );
      const call = await deps.createRealtimeCall(sdp, instructions);
      deps.openSideband(call.callId, interview.id);
      if (interview.status === "PRE") {
        await prisma.interview.update({
          where: { id: interview.id },
          data: { status: "IN_PROGRESS", startedAt: new Date() },
        });
      }
      res.json({ sdp: call.sdpAnswer });
    })
  );

  router.post(
    "/deepgram-token",
    asyncHandler(async (_req, res) => {
      res.json({ token: await deps.mintDeepgramToken() });
    })
  );

  router.post(
    "/session/user/response",
    asyncHandler(async (req, res) => {
      const input = parseBody(userResponseSchema, req.body);
      await findOwnInterview(input.interviewId, res.locals.userId as string);
      await prisma.conversation.create({
        data: { interviewId: input.interviewId, message: input.message, type: "USER" },
      });
      res.status(201).json({ ok: true });
    })
  );

  router.post(
    "/interview/:id/end",
    asyncHandler(async (req, res) => {
      const interview = await findOwnInterview(req.params.id as string, res.locals.userId as string);
      deps.closeSideband(interview.id);
      if (!interview.endedAt) {
        await prisma.interview.update({ where: { id: interview.id }, data: { endedAt: new Date() } });
      }
      res.json({ ok: true });
    })
  );

  return router;
};
```

- [ ] **Step 4: Update `apps/server/src/app.ts`** — extend deps and mount. Replace the whole file:

```typescript
import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { env } from "./env";
import { errorHandler } from "./middleware/error";
import { createAuthRouter } from "./routes/auth";
import { createPreInterviewRouter } from "./routes/preInterview";
import { createSessionRouter } from "./routes/session";
import { fetchUserRepos, type FetchUserRepos } from "./lib/github";
import { parseResume, type ParseResume } from "./lib/gemini";
import {
  closeSideband,
  createRealtimeCall,
  openSideband,
  type CreateRealtimeCall,
  type OpenSideband,
} from "./lib/realtime";
import { mintDeepgramToken, type MintDeepgramToken } from "./lib/deepgram";

export type AppDeps = {
  fetchRepos: FetchUserRepos;
  parseResume: ParseResume;
  createRealtimeCall: CreateRealtimeCall;
  openSideband: OpenSideband;
  closeSideband: (interviewId: string) => void;
  mintDeepgramToken: MintDeepgramToken;
};

const defaultDeps: AppDeps = {
  fetchRepos: fetchUserRepos,
  parseResume,
  createRealtimeCall,
  openSideband,
  closeSideband,
  mintDeepgramToken,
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
  app.use("/api/v1", createSessionRouter(deps));

  app.use(errorHandler);
  return app;
};
```

- [ ] **Step 5: Run all server tests**

Run: `cd apps/server && bun run test`
Expected: all pass.

- [ ] **Step 6: Commit**

```bash
git add apps/server
git commit -m "feat: voice session, deepgram token, user transcript, and end routes"
```

---

### Task 14: Result + interviews list routes (atomic evaluation claim)

**Files:**
- Create: `apps/server/src/routes/result.ts`, `apps/server/src/routes/interviews.ts`
- Modify: `apps/server/src/app.ts`
- Test: `apps/server/test/result.test.ts`

- [ ] **Step 1: Write the failing test `apps/server/test/result.test.ts`**

```typescript
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { startTestServer, resetDb } from "./helpers";
import { prisma } from "../src/db";

let evaluateCalls = 0;

let srv: ReturnType<typeof startTestServer>;
beforeAll(() => {
  srv = startTestServer({
    evaluate: async () => {
      evaluateCalls += 1;
      return { score: 8, feedback: "Strong fundamentals." };
    },
    closeSideband: () => {},
  });
});
afterAll(() => srv.close());
beforeEach(async () => {
  evaluateCalls = 0;
  await resetDb();
});

const json = { "Content-Type": "application/json" };

const setup = async (interviewData: object): Promise<{ cookie: string; interviewId: string }> => {
  const reg = await fetch(`${srv.url}/api/v1/auth/register`, {
    method: "POST",
    headers: json,
    body: JSON.stringify({ email: "r@i.com", name: "R", password: "password123" }),
  });
  const cookie = reg.headers.get("set-cookie") ?? "";
  const me = (await (await fetch(`${srv.url}/api/v1/auth/me`, { headers: { cookie } })).json()) as {
    user: { id: string };
  };
  const interview = await prisma.interview.create({
    data: { userId: me.user.id, githubMetadata: [], ...interviewData },
  });
  return { cookie, interviewId: interview.id };
};

test("ended interview gets evaluated exactly once and returns DONE", async () => {
  const { cookie, interviewId } = await setup({
    status: "IN_PROGRESS",
    startedAt: new Date(Date.now() - 60_000),
    endedAt: new Date(),
  });
  await prisma.conversation.create({ data: { interviewId, message: "Q1", type: "ASSISTANT" } });
  await prisma.conversation.create({ data: { interviewId, message: "A1", type: "USER" } });

  const res = await fetch(`${srv.url}/api/v1/result/${interviewId}`, { headers: { cookie } });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { status: string; score: number; transcript: unknown[] };
  expect(body.status).toBe("DONE");
  expect(body.score).toBe(8);
  expect(body.transcript).toHaveLength(2);
  expect(evaluateCalls).toBe(1);

  // second poll serves from DB without re-evaluating
  const res2 = await fetch(`${srv.url}/api/v1/result/${interviewId}`, { headers: { cookie } });
  expect(((await res2.json()) as { status: string }).status).toBe("DONE");
  expect(evaluateCalls).toBe(1);
});

test("in-progress, not-ended interview returns 409", async () => {
  const { cookie, interviewId } = await setup({ status: "IN_PROGRESS", startedAt: new Date() });
  const res = await fetch(`${srv.url}/api/v1/result/${interviewId}`, { headers: { cookie } });
  expect(res.status).toBe(409);
});

test("expired interview (past 15min cap) is auto-ended and evaluated", async () => {
  const { cookie, interviewId } = await setup({
    status: "IN_PROGRESS",
    startedAt: new Date(Date.now() - 20 * 60 * 1000),
  });
  const res = await fetch(`${srv.url}/api/v1/result/${interviewId}`, { headers: { cookie } });
  expect(res.status).toBe(200);
  expect(((await res.json()) as { status: string }).status).toBe("DONE");
});

test("interviews list returns own interviews newest first", async () => {
  const { cookie } = await setup({ status: "DONE", score: 7 });
  const res = await fetch(`${srv.url}/api/v1/interviews`, { headers: { cookie } });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { interviews: Array<{ score: number | null }> };
  expect(body.interviews).toHaveLength(1);
  expect(body.interviews[0]?.score).toBe(7);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/server && bun run test test/result.test.ts`
Expected: FAIL — unknown deps / 404s.

- [ ] **Step 3: Create `apps/server/src/routes/result.ts`**

```typescript
import { Router } from "express";
import { prisma } from "../db";
import { apiError, asyncHandler } from "../middleware/error";
import { requireAuth } from "../middleware/auth";
import { formatTranscript, type EvaluateTranscript } from "../lib/gemini";
import { isInterviewExpired } from "../lib/interview";

export type ResultDeps = {
  evaluate: EvaluateTranscript;
  closeSideband: (interviewId: string) => void;
};

const transcriptFor = async (interviewId: string) => {
  const rows = await prisma.conversation.findMany({
    where: { interviewId },
    orderBy: { createdAt: "asc" },
    select: { id: true, message: true, type: true, createdAt: true },
  });
  return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
};

export const createResultRouter = (deps: ResultDeps): Router => {
  const router = Router();

  router.get(
    "/result/:id",
    requireAuth,
    asyncHandler(async (req, res) => {
      const interview = await prisma.interview.findFirst({
        where: { id: req.params.id as string, userId: res.locals.userId as string },
      });
      if (!interview) throw apiError(404, "NOT_FOUND", "Interview not found");

      if (interview.status === "DONE") {
        res.json({
          status: "DONE",
          score: interview.score,
          feedback: interview.feedback,
          transcript: await transcriptFor(interview.id),
        });
        return;
      }
      if (interview.status === "EVALUATING") {
        res.json({ status: "EVALUATING" });
        return;
      }
      if (interview.status === "PRE") throw apiError(409, "NOT_STARTED", "Interview has not started");

      const now = new Date();
      const ended = interview.endedAt ?? (isInterviewExpired(interview.startedAt, now) ? now : null);
      if (!ended) throw apiError(409, "NOT_ENDED", "Interview is still in progress");

      // atomic claim: only one concurrent poll wins the transition to EVALUATING
      const claimed = await prisma.interview.updateMany({
        where: { id: interview.id, status: "IN_PROGRESS" },
        data: { status: "EVALUATING", endedAt: ended },
      });
      if (claimed.count === 0) {
        res.json({ status: "EVALUATING" });
        return;
      }

      deps.closeSideband(interview.id);
      try {
        const transcript = await transcriptFor(interview.id);
        const evaluation = await deps.evaluate(formatTranscript(transcript));
        await prisma.interview.update({
          where: { id: interview.id },
          data: { status: "DONE", score: evaluation.score, feedback: evaluation.feedback },
        });
        res.json({ status: "DONE", score: evaluation.score, feedback: evaluation.feedback, transcript });
      } catch (e) {
        // release the claim so the next poll retries instead of wedging in EVALUATING
        await prisma.interview.update({ where: { id: interview.id }, data: { status: "IN_PROGRESS" } });
        throw e;
      }
    })
  );

  return router;
};
```

- [ ] **Step 4: Create `apps/server/src/routes/interviews.ts`**

```typescript
import { Router } from "express";
import { prisma } from "../db";
import { asyncHandler } from "../middleware/error";
import { requireAuth } from "../middleware/auth";

export const createInterviewsRouter = (): Router => {
  const router = Router();

  router.get(
    "/",
    requireAuth,
    asyncHandler(async (_req, res) => {
      const interviews = await prisma.interview.findMany({
        where: { userId: res.locals.userId as string },
        orderBy: { createdAt: "desc" },
        select: { id: true, status: true, score: true, createdAt: true },
      });
      res.json({ interviews });
    })
  );

  return router;
};
```

- [ ] **Step 5: Update `apps/server/src/app.ts`** — add to imports:

```typescript
import { createResultRouter } from "./routes/result";
import { createInterviewsRouter } from "./routes/interviews";
import { evaluateTranscript, type EvaluateTranscript } from "./lib/gemini";
```

Add `evaluate: EvaluateTranscript;` to the `AppDeps` type, `evaluate: evaluateTranscript,` to `defaultDeps`, and mount before `errorHandler`:

```typescript
  app.use("/api/v1", createResultRouter(deps));
  app.use("/api/v1/interviews", createInterviewsRouter());
```

- [ ] **Step 6: Run all server tests**

Run: `cd apps/server && bun run test`
Expected: all pass. Backend complete.

- [ ] **Step 7: Commit**

```bash
git add apps/server
git commit -m "feat: result evaluation with atomic claim and interviews list"
```

---

### Task 15: Web scaffold (Vite + Tailwind + shadcn + router + api client)

**Files:**
- Create: `apps/web/*` (Vite scaffold), `apps/web/src/lib/api.ts`, `apps/web/.env.development`

- [ ] **Step 1: Scaffold Vite** (from repo root)

```bash
bun create vite apps/web --template react-ts
cd apps/web && bun install
bun add react-router-dom tailwindcss @tailwindcss/vite zod @aiinterview/shared
bun add -d @types/node
```

- [ ] **Step 2: Configure Tailwind v4 + path alias — replace `apps/web/vite.config.ts`**

```typescript
import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": path.resolve(__dirname, "./src") } },
});
```

Replace the contents of `apps/web/src/index.css` with:

```css
@import "tailwindcss";
```

Add to `apps/web/tsconfig.json` (top level, alongside the references):

```json
"compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["./src/*"] } }
```

and the same `"baseUrl"`/`"paths"` inside the `compilerOptions` of `apps/web/tsconfig.app.json`.

- [ ] **Step 3: Init shadcn/ui and add components**

```bash
cd apps/web
bunx --bun shadcn@latest init -d
bunx --bun shadcn@latest add button input card label
```
Expected: `apps/web/src/components/ui/{button,input,card,label}.tsx` exist. If the CLI errors on detection, re-check the alias config from Step 2.

- [ ] **Step 4: Create `apps/web/.env.development`**

```
VITE_API_URL=http://localhost:3000
```

- [ ] **Step 5: Create `apps/web/src/lib/api.ts`**

```typescript
const BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? "http://localhost:3000";

export const api = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
  const isForm = init.body instanceof FormData;
  const res = await fetch(`${BASE}/api/v1${path}`, {
    credentials: "include",
    ...init,
    headers: isForm ? init.headers : { "Content-Type": "application/json", ...init.headers },
  });
  const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
  if (!res.ok) throw new Error(body?.error?.message ?? `Request failed (${res.status})`);
  return body as T;
};
```

- [ ] **Step 6: Verify the dev server runs**

Run: `cd apps/web && bun run dev` (then Ctrl-C)
Expected: Vite serves on http://localhost:5173 with no errors.

- [ ] **Step 7: Commit**

```bash
git add apps/web package.json bun.lock 2>/dev/null || git add apps/web package.json
git commit -m "feat: web scaffold with vite, tailwind, shadcn, api client"
```

---

### Task 16: Auth on the frontend (useAuth + Login/Register pages + router)

**Files:**
- Create: `apps/web/src/hooks/useAuth.tsx`, `apps/web/src/pages/Login.tsx`, `apps/web/src/pages/Register.tsx`
- Modify: `apps/web/src/App.tsx`, `apps/web/src/main.tsx`

- [ ] **Step 1: Create `apps/web/src/hooks/useAuth.tsx`**

```tsx
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api } from "@/lib/api";

type User = { id: string; email: string; name: string };
type AuthState = {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, name: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthState | null>(null);

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api<{ user: User }>("/auth/me")
      .then((r) => setUser(r.user))
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const r = await api<{ user: User }>("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) });
    setUser(r.user);
  }, []);

  const register = useCallback(async (email: string, name: string, password: string) => {
    const r = await api<{ user: User }>("/auth/register", {
      method: "POST",
      body: JSON.stringify({ email, name, password }),
    });
    setUser(r.user);
  }, []);

  const logout = useCallback(async () => {
    await api("/auth/logout", { method: "POST" });
    setUser(null);
  }, []);

  return <AuthContext.Provider value={{ user, loading, login, register, logout }}>{children}</AuthContext.Provider>;
};

export const useAuth = (): AuthState => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
};
```

- [ ] **Step 2: Create `apps/web/src/pages/Login.tsx`**

```tsx
import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export const Login = () => {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(email, password);
      navigate("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-zinc-50 p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>Sign in</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={onSubmit} className="space-y-4">
            <div className="space-y-1">
              <Label htmlFor="email">Email</Label>
              <Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </div>
            <div className="space-y-1">
              <Label htmlFor="password">Password</Label>
              <Input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            </div>
            {error && <p className="text-sm text-red-600">{error}</p>}
            <Button type="submit" className="w-full" disabled={busy}>
              {busy ? "Signing in…" : "Sign in"}
            </Button>
            <p className="text-center text-sm text-zinc-500">
              No account? <Link to="/register" className="underline">Register</Link>
            </p>
          </form>
        </CardContent>
      </Card>
    </div>
  );
};
```

- [ ] **Step 3: Create `apps/web/src/pages/Register.tsx`**

```tsx
import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export const Register = () => {
  const { register } = useAuth();
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await register(email, name, password);
      navigate("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Registration failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-zinc-50 p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>Create account</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={onSubmit} className="space-y-4">
            <div className="space-y-1">
              <Label htmlFor="name">Name</Label>
              <Input id="name" value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <div className="space-y-1">
              <Label htmlFor="email">Email</Label>
              <Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </div>
            <div className="space-y-1">
              <Label htmlFor="password">Password (min 8 chars)</Label>
              <Input id="password" type="password" minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} required />
            </div>
            {error && <p className="text-sm text-red-600">{error}</p>}
            <Button type="submit" className="w-full" disabled={busy}>
              {busy ? "Creating…" : "Create account"}
            </Button>
            <p className="text-center text-sm text-zinc-500">
              Have an account? <Link to="/login" className="underline">Sign in</Link>
            </p>
          </form>
        </CardContent>
      </Card>
    </div>
  );
};
```

- [ ] **Step 4: Replace `apps/web/src/App.tsx`** (placeholder pages get real implementations in later tasks)

```tsx
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "@/hooks/useAuth";
import { Login } from "@/pages/Login";
import { Register } from "@/pages/Register";
import type { ReactNode } from "react";

const Protected = ({ children }: { children: ReactNode }) => {
  const { user, loading } = useAuth();
  if (loading) return <div className="flex min-h-screen items-center justify-center text-zinc-500">Loading…</div>;
  if (!user) return <Navigate to="/login" replace />;
  return <>{children}</>;
};

const Placeholder = ({ name }: { name: string }) => (
  <div className="flex min-h-screen items-center justify-center text-zinc-500">{name} (coming soon)</div>
);

export const App = () => (
  <AuthProvider>
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route path="/" element={<Protected><Placeholder name="Landing" /></Protected>} />
        <Route path="/dashboard" element={<Protected><Placeholder name="Dashboard" /></Protected>} />
        <Route path="/interview/:id" element={<Protected><Placeholder name="Interview" /></Protected>} />
        <Route path="/result/:id" element={<Protected><Placeholder name="Result" /></Protected>} />
      </Routes>
    </BrowserRouter>
  </AuthProvider>
);

export default App;
```

- [ ] **Step 5: Replace `apps/web/src/main.tsx`**

```tsx
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
```

- [ ] **Step 6: Manual verify**

Run server (`bun run dev:server` from root) and web (`bun run dev:web`). Visit http://localhost:5173 → redirected to /login. Register a user → lands on the Landing placeholder. Refresh → still authenticated.

- [ ] **Step 7: Commit**

```bash
git add apps/web
git commit -m "feat: frontend auth flow with protected routes"
```

---

### Task 17: Landing page (GitHub URL + resume upload)

**Files:**
- Create: `apps/web/src/pages/Landing.tsx`
- Modify: `apps/web/src/App.tsx` (swap placeholder)

- [ ] **Step 1: Create `apps/web/src/pages/Landing.tsx`**

```tsx
import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "@/lib/api";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export const Landing = () => {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [githubUrl, setGithubUrl] = useState("");
  const [resume, setResume] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!githubUrl.trim() && !resume) {
      setError("Provide a GitHub URL, a resume PDF, or both.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const fd = new FormData();
      if (githubUrl.trim()) fd.set("githubUrl", githubUrl.trim());
      if (resume) fd.set("resume", resume);
      const { interviewId } = await api<{ interviewId: string }>("/pre-interview", { method: "POST", body: fd });
      navigate(`/interview/${interviewId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-zinc-50">
      <header className="flex items-center justify-between border-b bg-white px-6 py-3">
        <span className="font-semibold">AI Interviewer</span>
        <nav className="flex items-center gap-4 text-sm">
          <Link to="/dashboard" className="underline">Dashboard</Link>
          <span className="text-zinc-500">{user?.name}</span>
          <Button variant="outline" size="sm" onClick={() => void logout()}>Log out</Button>
        </nav>
      </header>
      <main className="flex items-center justify-center p-8">
        <Card className="w-full max-w-lg">
          <CardHeader>
            <CardTitle>Start a technical interview</CardTitle>
            <CardDescription>
              We'll build your interview from your GitHub repos and/or resume, then a voice AI interviews you for up to 15 minutes.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={onSubmit} className="space-y-4">
              <div className="space-y-1">
                <Label htmlFor="github">GitHub profile URL</Label>
                <Input
                  id="github"
                  placeholder="https://github.com/yourname"
                  value={githubUrl}
                  onChange={(e) => setGithubUrl(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="resume">Resume (PDF, optional)</Label>
                <Input
                  id="resume"
                  type="file"
                  accept="application/pdf"
                  onChange={(e) => setResume(e.target.files?.[0] ?? null)}
                />
              </div>
              {error && <p className="text-sm text-red-600">{error}</p>}
              <Button type="submit" className="w-full" disabled={busy}>
                {busy ? "Preparing your interview…" : "Start interview"}
              </Button>
            </form>
          </CardContent>
        </Card>
      </main>
    </div>
  );
};
```

- [ ] **Step 2: Wire into `apps/web/src/App.tsx`** — import `Landing` and replace the `/` route element:

```tsx
import { Landing } from "@/pages/Landing";
// ...
<Route path="/" element={<Protected><Landing /></Protected>} />
```

- [ ] **Step 3: Manual verify** — with both servers running, submit a real GitHub URL (e.g. your own profile). Expect navigation to `/interview/:id` (placeholder) and a new `Interview` row in the database (`bunx prisma studio` to inspect).

- [ ] **Step 4: Commit**

```bash
git add apps/web
git commit -m "feat: landing page with github url and resume upload"
```

---

### Task 18: Interview room hooks (timer, realtime, deepgram)

**Files:**
- Create: `apps/web/src/hooks/useInterviewTimer.ts`, `apps/web/src/hooks/useRealtimeSession.ts`, `apps/web/src/hooks/useDeepgramTranscription.ts`

- [ ] **Step 1: Create `apps/web/src/hooks/useInterviewTimer.ts`**

```typescript
import { useEffect, useRef, useState } from "react";

export const formatRemaining = (ms: number): string => {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
};

export const useInterviewTimer = (durationMs: number, running: boolean, onExpire: () => void) => {
  const [remainingMs, setRemainingMs] = useState(durationMs);
  const onExpireRef = useRef(onExpire);
  onExpireRef.current = onExpire;

  useEffect(() => {
    if (!running) return;
    const startedAt = Date.now();
    const id = setInterval(() => {
      const left = durationMs - (Date.now() - startedAt);
      setRemainingMs(left);
      if (left <= 0) {
        clearInterval(id);
        onExpireRef.current();
      }
    }, 500);
    return () => clearInterval(id);
  }, [running, durationMs]);

  return { remainingMs, label: formatRemaining(remainingMs) };
};
```

- [ ] **Step 2: Create `apps/web/src/hooks/useRealtimeSession.ts`**

```typescript
import { useCallback, useRef, useState } from "react";
import { api } from "@/lib/api";

export type RealtimeStatus = "idle" | "connecting" | "live" | "error";

export const useRealtimeSession = (interviewId: string) => {
  const [status, setStatus] = useState<RealtimeStatus>("idle");
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const connect = useCallback(
    async (stream: MediaStream) => {
      setStatus("connecting");
      try {
        const pc = new RTCPeerConnection();
        pcRef.current = pc;
        stream.getAudioTracks().forEach((track) => pc.addTrack(track, stream));
        pc.ontrack = (e) => {
          if (audioRef.current && e.streams[0]) audioRef.current.srcObject = e.streams[0];
        };
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        const { sdp } = await api<{ sdp: string }>(`/interview/${interviewId}/session`, {
          method: "POST",
          body: JSON.stringify({ sdp: offer.sdp }),
        });
        await pc.setRemoteDescription({ type: "answer", sdp });
        setStatus("live");
      } catch (e) {
        console.error("realtime connect failed:", e);
        setStatus("error");
        throw e;
      }
    },
    [interviewId]
  );

  const disconnect = useCallback(() => {
    pcRef.current?.close();
    pcRef.current = null;
    setStatus("idle");
  }, []);

  return { status, audioRef, connect, disconnect };
};
```

- [ ] **Step 3: Create `apps/web/src/hooks/useDeepgramTranscription.ts`**

```typescript
import { useCallback, useRef, useState } from "react";
import { api } from "@/lib/api";

const DG_URL = "wss://api.deepgram.com/v1/listen?model=nova-2&smart_format=true&interim_results=true";

type DeepgramResult = {
  is_final?: boolean;
  channel?: { alternatives?: Array<{ transcript?: string }> };
};

export const useDeepgramTranscription = (interviewId: string) => {
  const [caption, setCaption] = useState("");
  const wsRef = useRef<WebSocket | null>(null);
  const recRef = useRef<MediaRecorder | null>(null);
  const activeRef = useRef(false);
  const streamRef = useRef<MediaStream | null>(null);

  const openSocket = useCallback(async () => {
    const { token } = await api<{ token: string }>("/deepgram-token", { method: "POST" });
    const ws = new WebSocket(DG_URL, ["bearer", token]);
    wsRef.current = ws;

    ws.onopen = () => {
      const stream = streamRef.current;
      if (!stream) return;
      const rec = new MediaRecorder(stream, { mimeType: "audio/webm;codecs=opus" });
      recRef.current = rec;
      rec.ondataavailable = (e) => {
        if (e.data.size > 0 && ws.readyState === WebSocket.OPEN) ws.send(e.data);
      };
      rec.start(250);
    };

    ws.onmessage = (e) => {
      const data = JSON.parse(e.data as string) as DeepgramResult;
      const text = data.channel?.alternatives?.[0]?.transcript ?? "";
      if (!text) return;
      setCaption(text);
      if (data.is_final) {
        api("/session/user/response", {
          method: "POST",
          body: JSON.stringify({ interviewId, message: text }),
        }).catch((err) => console.error("failed to save transcript line:", err));
      }
    };

    ws.onclose = () => {
      recRef.current?.stop();
      // token TTL is short — reconnect with a fresh one if still in the interview
      if (activeRef.current) setTimeout(() => void openSocket(), 1000);
    };
    ws.onerror = (err) => console.error("deepgram socket error:", err);
  }, [interviewId]);

  const start = useCallback(
    async (stream: MediaStream) => {
      activeRef.current = true;
      streamRef.current = stream;
      await openSocket();
    },
    [openSocket]
  );

  const stop = useCallback(() => {
    activeRef.current = false;
    recRef.current?.stop();
    recRef.current = null;
    wsRef.current?.close();
    wsRef.current = null;
  }, []);

  return { caption, start, stop };
};
```

- [ ] **Step 4: Type-check the web app**

Run: `cd apps/web && bunx tsc -b`
Expected: no errors.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/hooks
git commit -m "feat: interview room hooks for timer, webrtc, and deepgram"
```

---

### Task 19: Interview room page

**Files:**
- Create: `apps/web/src/pages/InterviewRoom.tsx`
- Modify: `apps/web/src/App.tsx`

- [ ] **Step 1: Create `apps/web/src/pages/InterviewRoom.tsx`**

```tsx
import { useCallback, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { INTERVIEW_DURATION_MS } from "@aiinterview/shared";
import { api } from "@/lib/api";
import { useRealtimeSession } from "@/hooks/useRealtimeSession";
import { useDeepgramTranscription } from "@/hooks/useDeepgramTranscription";
import { useInterviewTimer } from "@/hooks/useInterviewTimer";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

export const InterviewRoom = () => {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const realtime = useRealtimeSession(id);
  const deepgram = useDeepgramTranscription(id);
  const [phase, setPhase] = useState<"lobby" | "live" | "ending">("lobby");
  const [error, setError] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const streamRef = useRef<MediaStream | null>(null);
  const endingRef = useRef(false);

  const endInterview = useCallback(async () => {
    if (endingRef.current) return;
    endingRef.current = true;
    setPhase("ending");
    deepgram.stop();
    realtime.disconnect();
    streamRef.current?.getTracks().forEach((t) => t.stop());
    try {
      await api(`/interview/${id}/end`, { method: "POST" });
    } catch (e) {
      console.error("end call failed:", e);
    }
    navigate(`/result/${id}`);
  }, [deepgram, realtime, id, navigate]);

  const timer = useInterviewTimer(INTERVIEW_DURATION_MS, phase === "live", () => void endInterview());

  const startInterview = useCallback(async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      await realtime.connect(stream);
      await deepgram.start(stream);
      setPhase("live");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start the interview");
    }
  }, [realtime, deepgram]);

  const toggleMute = useCallback(() => {
    const next = !muted;
    streamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !next;
    });
    setMuted(next);
  }, [muted]);

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 bg-zinc-900 p-6 text-white">
      {/* hidden element that plays the AI's voice */}
      <audio ref={realtime.audioRef} autoPlay />

      {phase === "lobby" && (
        <Card className="w-full max-w-md">
          <CardContent className="space-y-4 p-6 text-center">
            <h1 className="text-xl font-semibold">Ready for your interview?</h1>
            <p className="text-sm text-zinc-500">
              You'll have up to 15 minutes. We need microphone access — the AI interviewer speaks first.
            </p>
            {error && <p className="text-sm text-red-600">{error}</p>}
            <Button className="w-full" onClick={() => void startInterview()} disabled={realtime.status === "connecting"}>
              {realtime.status === "connecting" ? "Connecting…" : "Join interview"}
            </Button>
          </CardContent>
        </Card>
      )}

      {phase === "live" && (
        <>
          <div className="flex h-32 w-32 items-center justify-center rounded-full bg-indigo-600 text-3xl">AI</div>
          <p className="font-mono text-2xl">{timer.label}</p>
          <p className="min-h-6 max-w-xl text-center text-zinc-300">
            {deepgram.caption || "Listening…"}
          </p>
          <div className="flex gap-3">
            <Button variant="secondary" onClick={toggleMute}>
              {muted ? "Unmute" : "Mute"}
            </Button>
            <Button variant="destructive" onClick={() => void endInterview()}>
              End interview
            </Button>
          </div>
          {realtime.status === "error" && (
            <p className="text-sm text-red-400">Connection lost — end the interview and check your results.</p>
          )}
        </>
      )}

      {phase === "ending" && <p className="text-zinc-300">Wrapping up…</p>}
    </div>
  );
};
```

- [ ] **Step 2: Wire into `apps/web/src/App.tsx`** — import and replace the `/interview/:id` route:

```tsx
import { InterviewRoom } from "@/pages/InterviewRoom";
// ...
<Route path="/interview/:id" element={<Protected><InterviewRoom /></Protected>} />
```

- [ ] **Step 3: Type-check**

Run: `cd apps/web && bunx tsc -b`
Expected: no errors.

- [ ] **Step 4: Manual verify (needs real API keys)** — full happy path: landing → submit GitHub URL → join interview → AI greets you out loud → speak an answer → end interview → redirected to result placeholder. Check the database: `Conversation` rows of both `ASSISTANT` and `USER` types exist.

- [ ] **Step 5: Commit**

```bash
git add apps/web
git commit -m "feat: interview room with live voice, captions, timer"
```

---

### Task 20: Result page + dashboard

**Files:**
- Create: `apps/web/src/pages/Result.tsx`, `apps/web/src/pages/Dashboard.tsx`
- Modify: `apps/web/src/App.tsx`

- [ ] **Step 1: Create `apps/web/src/pages/Result.tsx`**

```tsx
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import type { ResultResponse } from "@aiinterview/shared";
import { api } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export const Result = () => {
  const { id = "" } = useParams();
  const [result, setResult] = useState<ResultResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let timeout: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const r = await api<ResultResponse>(`/result/${id}`);
        if (cancelled) return;
        setResult(r);
        if (r.status !== "DONE") timeout = setTimeout(poll, 2000);
      } catch (e) {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : "Failed to load result");
        timeout = setTimeout(poll, 3000);
      }
    };
    void poll();
    return () => {
      cancelled = true;
      clearTimeout(timeout);
    };
  }, [id]);

  if (error && !result) {
    return <div className="flex min-h-screen items-center justify-center text-red-600">{error}</div>;
  }
  if (!result || result.status !== "DONE") {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-2 text-zinc-500">
        <p className="animate-pulse text-lg">Evaluating your interview…</p>
        <p className="text-sm">This usually takes a few seconds.</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-zinc-50 p-6">
      <div className="mx-auto max-w-2xl space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>Your result</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-5xl font-bold">{result.score}<span className="text-2xl text-zinc-400">/10</span></p>
            <p className="text-zinc-700">{result.feedback}</p>
            <Link to="/dashboard" className="inline-block text-sm underline">Back to dashboard</Link>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Transcript</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {result.transcript.length === 0 && <p className="text-sm text-zinc-500">No transcript captured.</p>}
            {result.transcript.map((m) => (
              <div key={m.id} className={m.type === "USER" ? "text-right" : "text-left"}>
                <span
                  className={
                    m.type === "USER"
                      ? "inline-block rounded-lg bg-indigo-600 px-3 py-2 text-sm text-white"
                      : "inline-block rounded-lg bg-zinc-200 px-3 py-2 text-sm text-zinc-900"
                  }
                >
                  {m.message}
                </span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
};
```

- [ ] **Step 2: Create `apps/web/src/pages/Dashboard.tsx`**

```tsx
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { InterviewSummary } from "@aiinterview/shared";
import { api } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

const statusLabel: Record<InterviewSummary["status"], string> = {
  PRE: "Not started",
  IN_PROGRESS: "In progress",
  EVALUATING: "Evaluating",
  DONE: "Done",
};

export const Dashboard = () => {
  const [interviews, setInterviews] = useState<InterviewSummary[] | null>(null);

  useEffect(() => {
    api<{ interviews: InterviewSummary[] }>("/interviews")
      .then((r) => setInterviews(r.interviews))
      .catch(() => setInterviews([]));
  }, []);

  return (
    <div className="min-h-screen bg-zinc-50 p-6">
      <div className="mx-auto max-w-2xl space-y-6">
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-semibold">Your interviews</h1>
          <Button asChild>
            <Link to="/">New interview</Link>
          </Button>
        </div>
        <Card>
          <CardHeader>
            <CardTitle>History</CardTitle>
          </CardHeader>
          <CardContent>
            {interviews === null && <p className="text-sm text-zinc-500">Loading…</p>}
            {interviews?.length === 0 && <p className="text-sm text-zinc-500">No interviews yet.</p>}
            <ul className="divide-y">
              {interviews?.map((i) => (
                <li key={i.id} className="flex items-center justify-between py-3 text-sm">
                  <span>{new Date(i.createdAt).toLocaleString()}</span>
                  <span className="text-zinc-500">{statusLabel[i.status]}</span>
                  <span className="font-semibold">{i.score !== null ? `${i.score}/10` : "—"}</span>
                  <Link className="underline" to={i.status === "DONE" || i.status === "EVALUATING" ? `/result/${i.id}` : `/interview/${i.id}`}>
                    {i.status === "DONE" ? "View result" : i.status === "PRE" ? "Start" : "Open"}
                  </Link>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>
    </div>
  );
};
```

- [ ] **Step 3: Wire into `apps/web/src/App.tsx`** — import both, replace the `/dashboard` and `/result/:id` routes, and delete the now-unused `Placeholder` component:

```tsx
import { Dashboard } from "@/pages/Dashboard";
import { Result } from "@/pages/Result";
// ...
<Route path="/dashboard" element={<Protected><Dashboard /></Protected>} />
<Route path="/result/:id" element={<Protected><Result /></Protected>} />
```

- [ ] **Step 4: Type-check and run all tests**

```bash
cd apps/web && bunx tsc -b
cd ../server && bun run test
cd ../../packages/shared && bun test
```
Expected: no type errors; all tests pass.

- [ ] **Step 5: Commit**

```bash
git add apps/web
git commit -m "feat: result page with score card and transcript, dashboard"
```

---

### Task 21: README + manual smoke checklist + final verification

**Files:**
- Create: `README.md`

- [ ] **Step 1: Create `README.md`**

```markdown
# AI Interviewer

Voice-based technical interviews grounded in your GitHub repos and resume,
scored by AI. Bun + Express + Prisma + React.

## Setup

1. `cp .env.example .env` and fill in keys (OpenAI, Deepgram, Gemini; Data Impulse optional).
2. `docker compose up -d` then `docker compose exec db createdb -U postgres aiinterview_test`
3. `bun install`
4. `cd apps/server && bunx prisma migrate dev && bun run migrate:test`
5. Run: `bun run dev:server` and `bun run dev:web` (separate terminals).
6. Open http://localhost:5173

## Tests

- `cd packages/shared && bun test`
- `cd apps/server && bun run test`

## Manual smoke checklist (live voice path)

Requires real API keys. Run before considering a change to the voice pipeline done:

- [ ] Register + login; refresh keeps you signed in.
- [ ] Landing: submitting a bogus GitHub user shows a friendly error.
- [ ] Landing: GitHub URL + resume PDF → lands in the interview room.
- [ ] Join interview → browser asks for mic → AI greets you by your background
      (mentions a repo or resume item) within ~5 seconds.
- [ ] Speak an answer → live caption appears; `Conversation` table gains USER rows
      (`bunx prisma studio`).
- [ ] AI replies are saved as ASSISTANT rows (sideband working).
- [ ] Mute silences you; unmute restores.
- [ ] End interview → "Evaluating…" → score card + chronological transcript.
- [ ] Dashboard lists the interview with its score.
- [ ] Leave an interview open past 15 minutes → it auto-ends.

## Architecture notes

- The browser's WebRTC SDP offer goes to our backend, which forwards it to
  OpenAI (`/v1/realtime/calls`), opens a sideband WebSocket with the returned
  call id, and relays the SDP answer back. Audio flows directly browser↔OpenAI.
- User speech is transcribed browser→Deepgram using short-lived tokens minted
  by the backend (`/v1/auth/grant`); finals are POSTed to the backend.
- Evaluation uses an atomic status claim (`IN_PROGRESS → EVALUATING`) so
  concurrent result polls trigger exactly one Gemini call.
```

- [ ] **Step 2: Run the full verification suite**

```bash
cd packages/shared && bun test
cd ../../apps/server && bun run test
cd ../web && bunx tsc -b
```
Expected: all green.

- [ ] **Step 3: Walk the manual smoke checklist above end-to-end with real keys.** Fix anything that fails before calling the project done (use superpowers:systematic-debugging for failures).

- [ ] **Step 4: Commit**

```bash
git add README.md
git commit -m "docs: readme with setup and smoke checklist"
```

---

## Self-review notes (already applied)

- **Spec coverage:** auth (T5–6, T16), pre-interview with proxy scrape + Gemini resume parse (T7–9, T17), prompt + realtime sideband (T10–11, T13), Deepgram tokens + user transcript (T12–13, T18), end + time cap (T12–13, T19), evaluation with atomic claim + result UI (T14, T20), dashboard list endpoint (T14, T20 — endpoint added; spec §4 mentions the dashboard but omitted the API route), error handling (T4 + per-lib), testing strategy (unit on pure fns, integration with DI fakes, manual smoke for live sockets — per spec §6).
- **Deviation from spec wording:** spec §3 says the session endpoint "returns the ephemeral client secret"; this plan exchanges the SDP through the backend instead (frontend sends its offer, backend returns OpenAI's answer). Audio latency is identical (media is still peer-to-peer); this is required for the backend to learn the call id and attach the sideband socket, which the spec's flow depends on.
- **Type consistency check:** `AppDeps` keys (`fetchRepos`, `parseResume`, `createRealtimeCall`, `openSideband`, `closeSideband`, `mintDeepgramToken`, `evaluate`) match across app.ts (T13/T14) and all tests; `ResultResponse`/`InterviewSummary` shared types match server route output and frontend usage.
