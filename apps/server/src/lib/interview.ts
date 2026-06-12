import { INTERVIEW_DURATION_MS } from "@aiinterview/shared";

export const INTERVIEW_CAP_MS = INTERVIEW_DURATION_MS;

export const isInterviewExpired = (startedAt: Date | null, now: Date): boolean =>
  startedAt !== null && now.getTime() - startedAt.getTime() >= INTERVIEW_CAP_MS;
