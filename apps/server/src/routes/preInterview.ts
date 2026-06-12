import { Router } from "express";
import multer from "multer";
import { prisma } from "../db";
import { apiError, asyncHandler } from "../middleware/error";
import { requireAuth } from "../middleware/auth";
import { parseGithubUsername, type FetchUserRepos } from "../lib/github";
import type { ParseResume } from "../lib/gemini";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

export type PreInterviewDeps = { fetchRepos: FetchUserRepos; parseResume: ParseResume };

export const createPreInterviewRouter = (deps: PreInterviewDeps): Router => {
  const router = Router();

  router.post(
    "/",
    requireAuth,
    upload.single("resume"),
    asyncHandler(async (req, res) => {
      const githubUrl = typeof req.body?.githubUrl === "string" ? req.body.githubUrl.trim() : "";
      const resumeFile = req.file;
      if (!githubUrl && !resumeFile) {
        throw apiError(400, "NO_SOURCE", "Provide a GitHub URL, a resume PDF, or both");
      }

      let githubMetadata = null;
      if (githubUrl) {
        const username = parseGithubUsername(githubUrl);
        if (!username) throw apiError(400, "BAD_GITHUB_URL", "That doesn't look like a GitHub profile URL");
        githubMetadata = await deps.fetchRepos(username);
      }

      let resumeMetadata = null;
      if (resumeFile) {
        if (resumeFile.mimetype !== "application/pdf") {
          throw apiError(400, "BAD_RESUME", "Resume must be a PDF");
        }
        resumeMetadata = await deps.parseResume(resumeFile.buffer);
      }

      const interview = await prisma.interview.create({
        data: {
          userId: res.locals.userId as string,
          githubMetadata: githubMetadata ?? undefined,
          resumeMetadata: resumeMetadata ?? undefined,
        },
        select: { id: true },
      });
      res.status(201).json({ interviewId: interview.id });
    })
  );

  return router;
};
