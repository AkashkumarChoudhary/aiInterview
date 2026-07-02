import axios, { type AxiosRequestConfig } from "axios";
import { HttpsProxyAgent } from "https-proxy-agent";
import type { GithubRepo } from "@aiinterview/shared";
import { env } from "../env";
import { apiError } from "../middleware/error";

export const parseGithubUsername = (url: string): string | null => {
  const match = url.trim().match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)(?:[/?#]|$)/);
  return match?.[1] ?? null;
};

type RawRepo = {
  name?: string;
  description?: string | null;
  stargazers_count?: number;
  language?: string | null;
};

export const mapRepos = (raw: RawRepo[]): GithubRepo[] =>
  raw
    .map((r) => ({
      name: r.name ?? "",
      description: r.description ?? null,
      stars: r.stargazers_count ?? 0,
      language: r.language ?? null,
    }))
    .sort((a, b) => b.stars - a.stars)
    .slice(0, 15);

const requestConfigs = (): AxiosRequestConfig[] => {
  const base: AxiosRequestConfig = {
    headers: { "User-Agent": "aiinterview", Accept: "application/vnd.github+json" },
    timeout: 15_000,
  };
  if (!env.DATAIMPULSE_PROXY_URL) return [base];
  const agent = new HttpsProxyAgent(env.DATAIMPULSE_PROXY_URL);
  const proxied: AxiosRequestConfig = { ...base, httpsAgent: agent, proxy: false };
  // retry once through the proxy, then fall back to a direct call (spec §5)
  return [proxied, proxied, base];
};

export type FetchUserRepos = (username: string) => Promise<GithubRepo[]>;

export const fetchUserRepos: FetchUserRepos = async (username) => {
  const url = `https://api.github.com/users/${username}/repos?per_page=100&sort=updated`;
  let lastError: unknown;
  for (const config of requestConfigs()) {
    try {
      const res = await axios.get<RawRepo[]>(url, config);
      return mapRepos(res.data);
    } catch (e) {
      if (axios.isAxiosError(e) && e.response?.status === 404) {
        throw apiError(404, "GITHUB_USER_NOT_FOUND", `GitHub user "${username}" not found`);
      }
      lastError = e;
    }
  }
  console.error("github fetch failed:", lastError);
  throw apiError(502, "GITHUB_FETCH_FAILED", "Could not fetch GitHub repos; try again");
};
