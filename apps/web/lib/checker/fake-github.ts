// Tests only: a fake api.github.com and codeload.github.com behind a fetch function. Owner: web-checker.
// Imported by *.test.ts files in this area; nothing in the app imports it.
import { githubTarball } from "@/test/helpers/tar";

export interface FakeRepo {
  fullName: string;
  private?: boolean;
  defaultBranch?: string;
  sha?: string;
  files?: Record<string, string>;
  /** Replace the tarball response. */
  tarball?: () => Response;
  /** Make the commits call answer 409 (empty repo). */
  empty?: boolean;
}

export interface FakeCall {
  url: string;
  init?: RequestInit;
}

export const FAKE_SHA = "0123456789abcdef0123456789abcdef01234567";

export function fakeGitHub(repos: FakeRepo[]) {
  const calls: FakeCall[] = [];
  const byKey = new Map(repos.map((r) => [r.fullName.toLowerCase(), r]));
  const fetch = async (url: string, init?: RequestInit): Promise<Response> => {
    calls.push({ url, init });
    const u = new URL(url);
    if (u.origin === "https://api.github.com") {
      const commits = /^\/repos\/([^/]+)\/([^/]+)\/commits$/.exec(u.pathname);
      const repoPath = /^\/repos\/([^/]+)\/([^/]+)$/.exec(u.pathname);
      const m = commits ?? repoPath;
      const repo = m ? byKey.get(`${m[1]}/${m[2]}`.toLowerCase()) : undefined;
      const authed = Boolean((init?.headers as Record<string, string> | undefined)?.Authorization);
      // Like GitHub: a private repo is a 404 unless the token can read it.
      if (!repo || (repo.private && !authed)) return Response.json({ message: "Not Found" }, { status: 404 });
      if (commits) {
        if (repo.empty) return Response.json({ message: "Git Repository is empty." }, { status: 409 });
        return Response.json([{ sha: repo.sha ?? FAKE_SHA }]);
      }
      return Response.json({
        full_name: repo.fullName,
        private: repo.private ?? false,
        visibility: repo.private ? "private" : "public",
        default_branch: repo.defaultBranch ?? "main",
      });
    }
    if (u.origin === "https://codeload.github.com") {
      const m = /^\/([^/]+)\/([^/]+)\/tar\.gz\/([0-9a-f]{40})$/.exec(u.pathname);
      const repo = m ? byKey.get(`${m[1]}/${m[2]}`.toLowerCase()) : undefined;
      if (!repo || repo.private || m![3] !== (repo.sha ?? FAKE_SHA)) return new Response("Not Found", { status: 404 });
      if (repo.tarball) return repo.tarball();
      const top = `${repo.fullName.replace("/", "-")}-${(repo.sha ?? FAKE_SHA).slice(0, 7)}`;
      return new Response(new Uint8Array(githubTarball(repo.files ?? {}, { top, sha: repo.sha ?? FAKE_SHA })), {
        headers: { "content-type": "application/x-gzip" },
      });
    }
    return new Response("unexpected host", { status: 599 });
  };
  return {
    fetch,
    calls,
    apiCalls: () => calls.filter((c) => c.url.startsWith("https://api.github.com/")),
    downloads: () => calls.filter((c) => c.url.startsWith("https://codeload.github.com/")),
  };
}

/** A stream that yields `chunk` until cancelled or `max` chunks were sent. Counts what was pulled. */
export function endlessStream(chunk: Uint8Array, max = Number.POSITIVE_INFINITY) {
  const state = { pulled: 0, cancelled: false };
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (state.pulled >= max) {
        controller.close();
        return;
      }
      state.pulled++;
      controller.enqueue(chunk);
    },
    cancel() {
      state.cancelled = true;
    },
  });
  return { stream, state };
}
