import { describe, expect, it, vi } from "vitest";
import { createGitHubClient, getAllPages, GitHubApiError, isRepoFullName, repoPath } from "./client";
import { createFixPullRequest, isSafeFixBranch } from "./git-data";

describe("client helpers", () => {
  it("accepts owner/name and nothing else", () => {
    expect(isRepoFullName("acme/app.web")).toBe(true);
    expect(isRepoFullName("acme/../x")).toBe(false);
    expect(isRepoFullName("acme/..")).toBe(false);
    expect(isRepoFullName("acme")).toBe(false);
    expect(isRepoFullName("a/b/c")).toBe(false);
    expect(() => repoPath("https://evil.example/x")).toThrow();
    expect(repoPath("acme/app")).toBe("/repos/acme/app");
  });

  it("pages through list endpoints and stops at the total", async () => {
    const pages = [Array.from({ length: 100 }, (_, i) => ({ id: i })), [{ id: 100 }]];
    const f = vi.fn(async (url: string) => {
      const page = Number(new URL(url).searchParams.get("page"));
      return Response.json({ total_count: 101, items: pages[page - 1] ?? [] });
    });
    const items = await getAllPages<{ id: number }>(createGitHubClient("tok", { fetch: f as unknown as typeof fetch }), "/x", "items");
    expect(items).toHaveLength(101);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("throws GitHubApiError with the status and never the token", async () => {
    const f = vi.fn(async () => Response.json({ message: "Bad credentials" }, { status: 401 }));
    const client = createGitHubClient("secret-token", { fetch: f as unknown as typeof fetch });
    const err = await client.request("GET", "/user").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GitHubApiError);
    expect((err as GitHubApiError).status).toBe(401);
    expect(String((err as Error).message)).not.toContain("secret-token");
  });
});

describe("fix branches", () => {
  it("only allows new breakdate/ branches that are not the base branch", () => {
    expect(isSafeFixBranch("breakdate/fix-2026-12-22", "main")).toBe(true);
    expect(isSafeFixBranch("breakdate/fix-2026-12-22-2", "main")).toBe(true);
    expect(isSafeFixBranch("main", "main")).toBe(false);
    expect(isSafeFixBranch("breakdate/fix", "breakdate/fix")).toBe(false);
    expect(isSafeFixBranch("fix-2026-12-22", "main")).toBe(false);
    expect(isSafeFixBranch("breakdate/../main", "main")).toBe(false);
    expect(isSafeFixBranch("breakdate/x.lock", "main")).toBe(false);
  });

  it("refuses an unsafe branch before calling GitHub", async () => {
    const f = vi.fn();
    const client = createGitHubClient("t", { fetch: f as unknown as typeof fetch });
    await expect(
      createFixPullRequest(client, {
        repoFullName: "acme/app",
        baseBranch: "main",
        baseSha: "1".repeat(40),
        branch: "main",
        files: [{ path: "a.py", content: "x" }],
        commitMessage: "m",
        title: "t",
        body: "b",
      }),
    ).rejects.toMatchObject({ code: "unsafe-branch" });
    expect(f).not.toHaveBeenCalled();
  });
});
