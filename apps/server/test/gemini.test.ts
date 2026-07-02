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
