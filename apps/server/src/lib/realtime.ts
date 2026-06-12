import WebSocket from "ws";
import { env } from "../env";
import { prisma } from "../db";
import { apiError } from "../middleware/error";

export const extractAssistantTranscript = (event: unknown): string | null => {
  if (typeof event !== "object" || event === null) return null;
  const e = event as { type?: string; transcript?: string };
  const isTranscriptDone =
    e.type === "response.output_audio_transcript.done" || e.type === "response.audio_transcript.done";
  if (!isTranscriptDone) return null;
  const text = typeof e.transcript === "string" ? e.transcript.trim() : "";
  return text.length > 0 ? text : null;
};

export const extractCallId = (locationHeader: string | null): string | null => {
  if (!locationHeader) return null;
  const id = locationHeader.split("/").filter(Boolean).pop();
  return id && id !== "calls" ? id : null;
};

export type RealtimeCall = { sdpAnswer: string; callId: string };

export type CreateRealtimeCall = (offerSdp: string, instructions: string) => Promise<RealtimeCall>;

export const createRealtimeCall: CreateRealtimeCall = async (offerSdp, instructions) => {
  const form = new FormData();
  form.set("sdp", offerSdp);
  form.set(
    "session",
    JSON.stringify({
      type: "realtime",
      model: "gpt-realtime",
      instructions,
      audio: { output: { voice: "marin" } },
    })
  );
  const res = await fetch("https://api.openai.com/v1/realtime/calls", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}` },
    body: form,
  });
  if (!res.ok) {
    console.error("openai call create failed:", res.status, await res.text());
    throw apiError(502, "OPENAI_CALL_FAILED", "Could not start the AI interviewer; try again");
  }
  const callId = extractCallId(res.headers.get("location"));
  if (!callId) throw apiError(502, "OPENAI_CALL_FAILED", "OpenAI did not return a call id");
  return { sdpAnswer: await res.text(), callId };
};

// interviewId -> active sideband socket (module-level closure state, no classes)
const activeSidebands = new Map<string, WebSocket>();

export type OpenSideband = (callId: string, interviewId: string) => void;

export const openSideband: OpenSideband = (callId, interviewId) => {
  closeSideband(interviewId);
  const ws = new WebSocket(`wss://api.openai.com/v1/realtime?call_id=${encodeURIComponent(callId)}`, {
    headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}` },
  });

  ws.on("open", () => {
    // make the interviewer greet the candidate first
    ws.send(JSON.stringify({ type: "response.create" }));
  });

  ws.on("message", (raw) => {
    void (async () => {
      try {
        const transcript = extractAssistantTranscript(JSON.parse(raw.toString()));
        if (transcript) {
          await prisma.conversation.create({
            data: { interviewId, message: transcript, type: "ASSISTANT" },
          });
        }
      } catch (e) {
        console.error("sideband message handling failed:", interviewId, e);
      }
    })();
  });

  ws.on("error", (e) => console.error("sideband socket error:", interviewId, e));
  ws.on("close", () => {
    if (activeSidebands.get(interviewId) === ws) activeSidebands.delete(interviewId);
  });

  activeSidebands.set(interviewId, ws);
};

export const closeSideband = (interviewId: string): void => {
  const ws = activeSidebands.get(interviewId);
  if (ws) {
    activeSidebands.delete(interviewId);
    try {
      ws.close();
    } catch {
      /* already closed */
    }
  }
};
