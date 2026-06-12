import { GoogleGenAI } from "@google/genai";
import {
  evaluationSchema,
  resumeMetadataSchema,
  type Evaluation,
  type ResumeMetadata,
} from "@aiinterview/shared";
import { env } from "../env";
import { apiError } from "../middleware/error";

const MODEL = "gemini-2.5-flash";

const client = () => new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });

const responseText = (text: string | undefined): string => {
  if (!text || !text.trim()) {
    throw new Error("Gemini returned an empty response (possibly content-filtered)");
  }
  return text;
};

const withRetries = async <T>(fn: () => Promise<T>, tries = 3): Promise<T> => {
  let lastError: unknown;
  for (let i = 0; i < tries; i += 1) {
    try {
      return await fn();
    } catch (e) {
      lastError = e;
    }
  }
  console.error("gemini call failed after retries:", lastError);
  throw apiError(502, "GEMINI_FAILED", "AI service is unavailable; try again");
};

const RESUME_PROMPT = `Extract structured data from this resume PDF.
Respond with ONLY a JSON object, no markdown fences, matching exactly:
{"skills": string[], "experience": [{"company": string, "role": string, "summary": string}], "projects": [{"name": string, "description": string}], "education": string[]}
Use empty arrays for sections the resume does not contain.`;

export type ParseResume = (pdf: Buffer) => Promise<ResumeMetadata>;

export const parseResume: ParseResume = (pdf) =>
  withRetries(async () => {
    const res = await client().models.generateContent({
      model: MODEL,
      contents: [
        {
          role: "user",
          parts: [
            { inlineData: { mimeType: "application/pdf", data: pdf.toString("base64") } },
            { text: RESUME_PROMPT },
          ],
        },
      ],
      config: { responseMimeType: "application/json" },
    });
    return resumeMetadataSchema.parse(JSON.parse(responseText(res.text)));
  });

export const formatTranscript = (
  messages: ReadonlyArray<{ type: "USER" | "ASSISTANT"; message: string }>
): string =>
  messages
    .map((m) => `${m.type === "USER" ? "Candidate" : "Interviewer"}: ${m.message}`)
    .join("\n");

const EVAL_PROMPT = `You are a strict senior engineering interviewer grading a technical interview transcript.
Judge ONLY the candidate's (the "Candidate" lines) technical accuracy, depth, and communication.
Respond with ONLY a JSON object, no markdown fences, matching exactly:
{"score": <integer 1-10>, "feedback": "<3-6 sentences of specific, actionable feedback>"}
A score of 10 means flawless senior-level answers; 1 means no meaningful technical content.`;

export type EvaluateTranscript = (transcript: string) => Promise<Evaluation>;

export const evaluateTranscript: EvaluateTranscript = (transcript) =>
  withRetries(async () => {
    const res = await client().models.generateContent({
      model: MODEL,
      contents: [{ role: "user", parts: [{ text: `${EVAL_PROMPT}\n\nTRANSCRIPT:\n${transcript}` }] }],
      config: { responseMimeType: "application/json" },
    });
    return evaluationSchema.parse(JSON.parse(responseText(res.text)));
  });
