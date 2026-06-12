import { z } from "zod";

// ---- auth ----
export const registerSchema = z.object({
  email: z.string().email(),
  name: z.string().min(1).max(100),
  password: z.string().min(8).max(200),
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});
export type LoginInput = z.infer<typeof loginSchema>;

// ---- pre-interview ----
export const githubRepoSchema = z.object({
  name: z.string(),
  description: z.string().nullable(),
  stars: z.number(),
  language: z.string().nullable(),
});
export type GithubRepo = z.infer<typeof githubRepoSchema>;

export const resumeMetadataSchema = z.object({
  skills: z.array(z.string()),
  experience: z.array(
    z.object({ company: z.string(), role: z.string(), summary: z.string() })
  ),
  projects: z.array(z.object({ name: z.string(), description: z.string() })),
  education: z.array(z.string()),
});
export type ResumeMetadata = z.infer<typeof resumeMetadataSchema>;

// ---- interview session ----
export const sdpOfferSchema = z.object({ sdp: z.string().min(1) });

export const userResponseSchema = z.object({
  interviewId: z.string().uuid(),
  message: z.string().min(1),
});
export type UserResponseInput = z.infer<typeof userResponseSchema>;

// ---- evaluation ----
export const evaluationSchema = z.object({
  score: z.number().int().min(1).max(10),
  feedback: z.string().min(1),
});
export type Evaluation = z.infer<typeof evaluationSchema>;

// ---- API response shapes ----
export type TranscriptMessage = {
  id: string;
  message: string;
  type: "USER" | "ASSISTANT";
  createdAt: string;
};

export type ResultResponse =
  | { status: "EVALUATING" }
  | { status: "DONE"; score: number; feedback: string; transcript: TranscriptMessage[] };

export type InterviewSummary = {
  id: string;
  status: "PRE" | "IN_PROGRESS" | "EVALUATING" | "DONE";
  score: number | null;
  createdAt: string;
};

export const INTERVIEW_DURATION_MS = 15 * 60 * 1000;
