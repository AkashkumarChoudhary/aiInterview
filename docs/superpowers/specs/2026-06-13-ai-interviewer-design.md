# AI Interviewer Platform — Design

**Date:** 2026-06-13
**Status:** Approved

## Overview

A full-stack platform where a user signs in, provides a GitHub URL and/or a resume PDF, and takes a real-time voice interview with an AI agent that asks technical questions grounded in their repos and resume. Afterward, the system evaluates the transcript and shows a score out of 10 with written feedback.

## Decisions (resolved during brainstorming)

| Decision | Choice |
|---|---|
| Resume feature scope | In v1; GitHub URL and resume can both be provided and their context is **merged** (at least one required) |
| Interview conclusion | User-triggered "End Interview" button **plus** a 15-minute hard time cap |
| Accounts | Full auth with user accounts and an interview-history dashboard |
| Auth method | Email + password (argon2id via `Bun.password`), JWT in an httpOnly cookie |
| Deepgram credentials | Backend mints short-lived tokens via Deepgram's auth-grant endpoint; frontend connects directly to Deepgram with the temp token |
| Resume parsing | Gemini multimodal: PDF bytes sent to Gemini with a Zod-derived JSON schema, returning structured `{skills, experience, projects, education}` |
| Server framework | Express running on Bun |

## Coding constraints

- **TypeScript everywhere** (frontend and backend).
- **Strictly functional**: no classes, no OOP. Pure functions, React hooks, and function components only. Express handlers are plain async functions; business logic lives in pure functions under `lib/`.
- Shared Zod schemas define every API request/response shape once — validated on the server, typed on the client.

## Tech stack

- **Backend:** Bun runtime, Express, Prisma ORM
- **Frontend:** React (Vite), Tailwind CSS, shadcn/ui
- **Database:** PostgreSQL via Docker (local)
- **Voice AI:** OpenAI Realtime API over WebRTC (frontend) + backend WebSocket sideband
- **Speech-to-text (user):** Deepgram streaming WebSocket
- **Evaluation + resume parsing:** Google Gemini API with structured JSON outputs (Zod schemas)
- **Scraping utilities:** Axios + `https-proxy-agent` routed through Data Impulse proxies; Zod; multer (uploads)

## 1. Repo structure

Bun workspaces monorepo:

```
aiinterview/
├── apps/
│   ├── server/        # Bun + Express + Prisma
│   └── web/           # Vite + React + Tailwind + shadcn/ui
├── packages/
│   └── shared/        # Zod schemas + TS types shared by both apps
├── docker-compose.yml # PostgreSQL
└── package.json       # workspace root
```

## 2. Database schema (Prisma)

- **User**: `id` (UUID), `email` (unique), `passwordHash`, `name`, `createdAt`.
- **Interview**: `id` (UUID), `userId` (FK → User), `githubMetadata` (Json?), `resumeMetadata` (Json?), `status` (enum: `PRE`, `IN_PROGRESS`, `EVALUATING`, `DONE`), `score` (Int?), `feedback` (String?), `startedAt` (DateTime?), `endedAt` (DateTime?), `createdAt`.
- **Conversation**: `id` (UUID), `interviewId` (FK → Interview), `message` (String), `type` (enum: `USER`, `ASSISTANT`), `createdAt`.

Notes:
- `EVALUATING` exists so the polling result endpoint is idempotent: the first poll after the interview ends atomically flips `IN_PROGRESS` → `EVALUATING` and starts the Gemini call; concurrent polls see `EVALUATING` and wait. This prevents duplicate evaluations.
- "At least one of `githubMetadata` / `resumeMetadata`" is enforced in the pre-interview endpoint, not as a DB constraint.

## 3. Backend API

All routes under `/api/v1`. Request bodies validated with shared Zod schemas. `requireAuth` is a middleware function verifying the JWT cookie; all non-auth routes require it.

### Auth
- `POST /auth/register` — email, name, password → create user (argon2id hash), set JWT cookie.
- `POST /auth/login` — verify credentials, set JWT cookie.
- `POST /auth/logout` — clear cookie.
- `GET /auth/me` — current user.

### Pre-interview
- `POST /pre-interview` — multipart form: `githubUrl` (optional string), `resume` (optional PDF via multer). At least one required.
  - **GitHub path:** pure function extracts username from the URL → Axios + `https-proxy-agent` (Data Impulse) → `GET api.github.com/users/{username}/repos` → map to `{name, description, stars, language}` for the user's repos.
  - **Resume path:** PDF bytes → Gemini multimodal with Zod-derived JSON schema → structured `{skills, experience, projects, education}`.
  - Creates an `Interview` (status `PRE`) with whichever metadata was produced. Returns `{interviewId}`; frontend navigates to `/interview/:id`.

### Voice session
- `POST /interview/:id/session` —
  1. Backend calls OpenAI to create a Realtime session and obtains the ephemeral client secret; returns it to the frontend for its WebRTC SDP handshake.
  2. Backend opens its **sideband WebSocket** to the same Realtime session.
  3. Backend pushes `session.update` containing the system prompt: technical-interviewer persona + merged GitHub/resume context + interview conduct rules.
  4. Backend listens for assistant transcript completion events (`response.output_audio_transcript.done`) and saves each as an `ASSISTANT` row in `Conversation`.
  5. Status → `IN_PROGRESS`, `startedAt` set.

### User transcription
- `POST /deepgram-token` — mints a short-TTL Deepgram access token (auth-grant endpoint) and returns it.
- `POST /session/user/response` — `{interviewId, message}` → saves a `USER` row in `Conversation` (the row's `createdAt` provides chronological ordering).

### End & results
- `POST /interview/:id/end` — sets `endedAt`, closes the sideband socket.
- `GET /result/:id` —
  - `DONE` → return `{score, feedback, transcript}` (transcript sorted by `createdAt`).
  - Ended but not evaluating → atomically flip to `EVALUATING`, send the timestamp-sorted transcript to Gemini with a strict system prompt and Zod structured output (`{score: 1–10 int, feedback: string}`), save results, set `DONE`.
  - `EVALUATING` → return a pending response; the frontend keeps polling.

### Time cap
15 minutes. The room runs a client countdown that auto-triggers the end flow at zero. Server-side, any `IN_PROGRESS` interview whose `startedAt` is older than the cap is treated as ended when `/end` or `/result/:id` is hit — an abandoned tab cannot leave a session live indefinitely.

## 4. Frontend

### Pages
- `/login`, `/register` — auth forms.
- `/` — landing: GitHub URL input + resume PDF dropzone + start button (requires at least one input).
- `/dashboard` — interview history with statuses and scores.
- `/interview/:id` — the interview room.
- `/result/:id` — score card + chronological transcript; polls every 2s while evaluating.

### Interview room hooks (one concern each)
- `useRealtimeSession(interviewId)` — fetches the ephemeral token, performs the WebRTC handshake with OpenAI, plays remote audio via an `<audio>` element, exposes connection state and AI-speaking state.
- `useDeepgramTranscription(interviewId)` — fetches the short-lived Deepgram token, opens `wss://api.deepgram.com/v1/listen`, streams mic audio (MediaRecorder chunks), POSTs each final transcript to `/session/user/response`, exposes live interim captions.
- `useInterviewTimer(durationMs, onExpire)` — countdown driving the UI and the auto-end.

### Room UI
AI avatar with speaking indicator, live caption strip, mute toggle, countdown timer, End Interview button.

## 5. Error handling

- Shared `asyncHandler` wrapper; all errors map to a typed `{error: {code, message}}` JSON shape.
- **GitHub scrape:** retry once through the proxy on failure, then fall back to a direct unproxied call, then fail with a clear message. Unknown username → 404 surfaced as a friendly landing-page error.
- **Gemini (resume parse + evaluation):** Zod-validate responses; on validation failure or API error retry up to 2 times. An evaluation failure resets the interview out of `EVALUATING` so the next poll retries instead of wedging.
- **Realtime/Deepgram drops:** the room shows a reconnect banner; the Deepgram hook reconnects automatically with a freshly minted token.

## 6. Testing

`bun:test` throughout.
- **Unit:** pure functions — GitHub URL parsing, repo-metadata mapping, system-prompt building, transcript assembly/sorting, shared Zod schemas.
- **Integration:** auth and pre-interview endpoints against a test database.
- **Manual smoke checklist:** the live voice path (WebRTC handshake, sideband transcript capture, Deepgram streaming) — mocking three live socket protocols yields little confidence per unit of effort.

## Out of scope for v1

- GitHub OAuth sign-in, password reset flows
- Deep repo analysis (cloning code, reading file contents)
- Multiple interviewer personas / difficulty levels
- Email delivery of results
