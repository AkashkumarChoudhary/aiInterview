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
