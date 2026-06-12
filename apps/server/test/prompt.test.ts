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
