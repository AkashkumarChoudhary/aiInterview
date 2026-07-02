import type { NextFunction, Request, RequestHandler, Response } from "express";
import type { ZodSchema } from "zod";

export type ApiError = { isApiError: true; status: number; code: string; message: string };

export const apiError = (status: number, code: string, message: string): ApiError => ({
  isApiError: true,
  status,
  code,
  message,
});

export const isApiError = (e: unknown): e is ApiError =>
  typeof e === "object" && e !== null && (e as ApiError).isApiError === true;

export const asyncHandler =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler =>
  (req, res, next) => {
    fn(req, res, next).catch(next);
  };

export const parseBody = <T>(schema: ZodSchema<T>, data: unknown): T => {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw apiError(400, "VALIDATION", result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  }
  return result.data;
};

export const errorHandler = (
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void => {
  if (isApiError(err)) {
    res.status(err.status).json({ error: { code: err.code, message: err.message } });
    return;
  }
  console.error("unhandled error:", err);
  res.status(500).json({ error: { code: "INTERNAL", message: "Internal server error" } });
};
