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
