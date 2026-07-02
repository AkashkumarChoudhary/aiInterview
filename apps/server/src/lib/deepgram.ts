import { env } from "../env";
import { apiError } from "../middleware/error";

export type MintDeepgramToken = () => Promise<string>;

export const mintDeepgramToken: MintDeepgramToken = async () => {
  const res = await fetch("https://api.deepgram.com/v1/auth/grant", {
    method: "POST",
    headers: {
      Authorization: `Token ${env.DEEPGRAM_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ ttl_seconds: 60 }),
  });
  if (!res.ok) {
    console.error("deepgram grant failed:", res.status, await res.text());
    throw apiError(502, "DEEPGRAM_TOKEN_FAILED", "Could not start transcription; try again");
  }
  const body = (await res.json()) as { access_token?: string };
  if (!body.access_token) throw apiError(502, "DEEPGRAM_TOKEN_FAILED", "Deepgram returned no token");
  return body.access_token;
};
