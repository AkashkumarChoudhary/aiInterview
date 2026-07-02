import { Router, type Response } from "express";
import { Prisma } from "@prisma/client";
import { loginSchema, registerSchema } from "@aiinterview/shared";
import { prisma } from "../db";
import { apiError, asyncHandler, parseBody } from "../middleware/error";
import { requireAuth } from "../middleware/auth";
import { signToken } from "../lib/jwt";

const setAuthCookie = (res: Response, userId: string): void => {
  res.cookie("token", signToken({ userId }), {
    httpOnly: true,
    sameSite: "lax",
    maxAge: 7 * 24 * 60 * 60 * 1000,
    secure: process.env.NODE_ENV === "production",
  });
};

export const createAuthRouter = (): Router => {
  const router = Router();

  router.post(
    "/register",
    asyncHandler(async (req, res) => {
      const input = parseBody(registerSchema, req.body);
      const existing = await prisma.user.findUnique({ where: { email: input.email } });
      if (existing) throw apiError(409, "EMAIL_TAKEN", "An account with this email already exists");
      const passwordHash = await Bun.password.hash(input.password);
      let user;
      try {
        user = await prisma.user.create({
          data: { email: input.email, name: input.name, passwordHash },
          select: { id: true, email: true, name: true },
        });
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
          throw apiError(409, "EMAIL_TAKEN", "An account with this email already exists");
        }
        throw e;
      }
      setAuthCookie(res, user.id);
      res.status(201).json({ user });
    })
  );

  router.post(
    "/login",
    asyncHandler(async (req, res) => {
      const input = parseBody(loginSchema, req.body);
      const user = await prisma.user.findUnique({
        where: { email: input.email },
        select: { id: true, email: true, name: true, passwordHash: true },
      });
      const valid = user ? await Bun.password.verify(input.password, user.passwordHash) : false;
      if (!user || !valid) throw apiError(401, "BAD_CREDENTIALS", "Invalid email or password");
      setAuthCookie(res, user.id);
      res.json({ user: { id: user.id, email: user.email, name: user.name } });
    })
  );

  router.post("/logout", (_req, res) => {
    res.clearCookie("token");
    res.json({ ok: true });
  });

  router.get(
    "/me",
    requireAuth,
    asyncHandler(async (_req, res) => {
      const user = await prisma.user.findUnique({
        where: { id: res.locals.userId as string },
        select: { id: true, email: true, name: true },
      });
      if (!user) throw apiError(401, "UNAUTHORIZED", "Login required");
      res.json({ user });
    })
  );

  return router;
};
