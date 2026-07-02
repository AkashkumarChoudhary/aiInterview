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
