import { describe, expect, it } from "vitest";
import { badgePath, checkPath, parseRepoInput, parseRepoParams } from "./repo-name";

describe("parseRepoInput", () => {
  it.each([
    ["openai/openai-python", "openai/openai-python"],
    ["  openai/openai-python  ", "openai/openai-python"],
    ["openai/openai-python/", "openai/openai-python"],
    ["github.com/openai/openai-python", "openai/openai-python"],
    ["www.github.com/openai/openai-python", "openai/openai-python"],
    ["https://github.com/openai/openai-python", "openai/openai-python"],
    ["http://github.com/openai/openai-python", "openai/openai-python"],
    ["https://github.com/openai/openai-python.git", "openai/openai-python"],
    ["https://github.com/openai/openai-python/tree/main/src?tab=readme#top", "openai/openai-python"],
    ["git@github.com:openai/openai-python.git", "openai/openai-python"],
    ["Lumooo-Labs/Breakdate", "Lumooo-Labs/Breakdate"],
    ["a/b", "a/b"],
    ["a-b/c.d_e-f", "a-b/c.d_e-f"],
    ["x/.github", "x/.github"],
  ])("accepts %j", (input, fullName) => {
    const ref = parseRepoInput(input);
    expect(ref?.fullName).toBe(fullName);
    expect(ref?.key).toBe(fullName.toLowerCase());
  });

  it.each([
    "",
    "   ",
    "openai",
    "openai/",
    "/openai-python",
    "openai/openai python",
    "openai/openai-python/extra",
    "a/..",
    "a/.",
    "../etc",
    "a/b%2F..",
    "own_er/repo",
    "owner/re po",
    "owner/<script>",
    'owner/"x"',
    "owner/repo\u0000",
    "owner/re\npo",
    "owner/re\u202epo",
    "a".repeat(40) + "/repo",
    "owner/" + "r".repeat(101),
    "https://gitlab.com/owner/repo",
    "https://github.com.evil.example/owner/repo",
    "https://evil.example/github.com/owner/repo",
    "https://user:pass@github.com/owner/repo",
    "https://github.com:8443/owner/repo",
    "ftp://github.com/owner/repo",
    "javascript:alert(1)//github.com/a/b",
    "https://github.com/owner",
    "github.com/owner",
    "owner/repo?x=1",
    "https://github.com/own%20er/repo",
    "x".repeat(301),
  ])("rejects %j", (input) => {
    expect(parseRepoInput(input)).toBeNull();
  });

  it("rejects non-strings", () => {
    expect(parseRepoInput(undefined)).toBeNull();
    expect(parseRepoInput(42)).toBeNull();
    expect(parseRepoInput({ repo: "a/b" })).toBeNull();
  });

  it("accepts the longest valid owner and name", () => {
    const owner = "o".repeat(39);
    const name = "n".repeat(100);
    expect(parseRepoInput(`${owner}/${name}`)?.fullName).toBe(`${owner}/${name}`);
  });
});

describe("parseRepoParams", () => {
  it("validates route segments", () => {
    expect(parseRepoParams("openai", "openai-python")?.fullName).toBe("openai/openai-python");
    expect(parseRepoParams("openai", "..")).toBeNull();
    expect(parseRepoParams("open ai", "x")).toBeNull();
    expect(parseRepoParams("a", "b%2F..")).toBeNull();
    expect(parseRepoParams("a", "%E0%A4%A")).toBeNull();
    expect(parseRepoParams(undefined, "x")).toBeNull();
  });

  it("builds paths", () => {
    expect(checkPath("a/b")).toBe("/check/a/b");
    expect(badgePath("a/b")).toBe("/badge/a/b.svg");
  });
});
