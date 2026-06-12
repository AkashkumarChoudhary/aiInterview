import { z } from "zod";

const envSchema = z.object({
  DATABASE_URL: z.string().min(1),
  JWT_SECRET: z.string().min(1),
  OPENAI_API_KEY: z.string().default(""),
  DEEPGRAM_API_KEY: z.string().default(""),
  GEMINI_API_KEY: z.string().default(""),
  DATAIMPULSE_PROXY_URL: z.string().optional(),
  CLIENT_ORIGIN: z.string().default("http://localhost:5173"),
  PORT: z.coerce.number().default(3000),
});

export const env = envSchema.parse(process.env);
