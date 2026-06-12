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
