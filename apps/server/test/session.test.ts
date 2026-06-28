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
