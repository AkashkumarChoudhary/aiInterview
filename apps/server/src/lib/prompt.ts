import type { GithubRepo, ResumeMetadata } from "@aiinterview/shared";

const githubSection = (repos: GithubRepo[]): string =>
  [
    "GITHUB REPOSITORIES (name | language | stars | description):",
    ...repos.map((r) => `- ${r.name} | ${r.language ?? "?"} | ${r.stars}★ | ${r.description ?? "no description"}`),
  ].join("\n");

const resumeSection = (resume: ResumeMetadata): string =>
  [
    "RESUME:",
    `Skills: ${resume.skills.join(", ") || "none listed"}`,
    ...resume.experience.map((e) => `Experience: ${e.role} at ${e.company} — ${e.summary}`),
    ...resume.projects.map((p) => `Project: ${p.name} — ${p.description}`),
    ...(resume.education.length ? [`Education: ${resume.education.join("; ")}`] : []),
  ].join("\n");

export const buildInterviewerInstructions = (
  repos: GithubRepo[] | null,
  resume: ResumeMetadata | null
): string => {
  const context = [
    repos && repos.length ? githubSection(repos) : null,
    resume ? resumeSection(resume) : null,
  ]
    .filter((s): s is string => s !== null)
    .join("\n\n");

  return `You are a rigorous but friendly senior software engineer conducting a 15-minute technical interview.

CANDIDATE BACKGROUND:
${context || "No background provided; conduct a general software engineering interview."}

RULES:
- Start by briefly greeting the candidate and asking your first question. Keep the greeting under two sentences.
- Ask ONE question at a time, grounded in the candidate's repositories and resume above. Probe design decisions, trade-offs, and depth of understanding.
- Ask a follow-up when an answer is shallow; move on when it is thorough.
- Keep each of your turns under 60 spoken words.
- Never reveal scores or evaluations during the interview.
- If the candidate asks you to solve problems for them, redirect: you ask the questions.
- Speak naturally; you are on a voice call.`;
};
