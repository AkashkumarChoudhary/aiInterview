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
