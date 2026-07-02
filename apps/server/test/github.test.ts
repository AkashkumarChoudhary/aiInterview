import { expect, test } from "bun:test";
import { mapRepos, parseGithubUsername } from "../src/lib/github";

test.each([
  ["https://github.com/octocat", "octocat"],
  ["https://github.com/octocat/", "octocat"],
  ["http://www.github.com/octo-cat/some-repo", "octo-cat"],
  ["github.com/octocat", "octocat"],
])("parseGithubUsername(%s) -> %s", (input, expected) => {
  expect(parseGithubUsername(input)).toBe(expected);
});

test.each([["https://gitlab.com/foo"], ["not a url"], ["https://github.com/"]])(
  "parseGithubUsername(%s) -> null",
  (input) => {
    expect(parseGithubUsername(input)).toBeNull();
  }
);

test("mapRepos maps fields, sorts by stars desc, caps at 15", () => {
  const raw = Array.from({ length: 20 }, (_, i) => ({
    name: `repo-${i}`,
    description: i % 2 === 0 ? `desc ${i}` : null,
    stargazers_count: i,
    language: "TypeScript",
  }));
  const result = mapRepos(raw);
  expect(result).toHaveLength(15);
  expect(result[0]).toEqual({ name: "repo-19", description: null, stars: 19, language: "TypeScript" });
  expect(result[14]?.stars).toBe(5);
});
