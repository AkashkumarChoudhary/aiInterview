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
