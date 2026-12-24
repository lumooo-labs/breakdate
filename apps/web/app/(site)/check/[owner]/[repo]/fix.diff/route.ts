// GET /check/owner/name/fix.diff: the stored fix diff of the newest check, as plain text. The result
// page shows only its first part and links here. Owner: web-weight.
// Reads the stored result only: it never starts a check or calls GitHub. The diff holds code from a
// public repo, so it is served as text/plain with nosniff, never as HTML.
import { getLatestPublicCheck } from "@/lib/checker";
import { checkPath, parseRepoParams } from "@/lib/checker/repo-name";
import { absoluteUrl } from "@/lib/site";

export const dynamic = "force-dynamic";

type Params = Promise<{ owner: string; repo: string }>;

function text(body: string, status: number, filename?: string): Response {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
      ...(filename ? { "Content-Disposition": `inline; filename="${filename}"` } : {}),
    },
  });
}

export async function GET(_req: Request, { params }: { params: Params }): Promise<Response> {
  const { owner, repo } = await params;
  const ref = parseRepoParams(owner, repo);
  if (!ref) return text("That is not a GitHub repo name. Use /check/owner/name/fix.diff.\n", 400);
  const check = await getLatestPublicCheck(ref.fullName).catch(() => null);
  if (!check) return text(`No saved check for ${ref.fullName}. Check it first: ${absoluteUrl(checkPath(ref.fullName))}\n`, 404);
  if (!check.fix) return text(`The fix plan is not available for this result. Run npx breakdate fix in the repo.\n`, 404);
  if (!check.fix.diff) return text(`No safe automatic edits for ${check.repo} at ${check.commitSha.slice(0, 7)}.\n`, 404);
  // Lines before the first "---" are ignored by git apply and patch.
  const head = [
    `Breakdate safe fixes for ${check.repo} at commit ${check.commitSha}, checked ${check.scanDay}.`,
    check.fix.diffTruncated ? "This diff is cut short. Run npx breakdate fix in the repo to see every edit." : "",
    "",
  ]
    .filter((l, i, a) => l !== "" || i === a.length - 1)
    .join("\n");
  const [o, n] = check.repo.split("/") as [string, string];
  return text(`${head}\n${check.fix.diff}`, 200, `breakdate-${o}-${n}.diff`.replace(/[^A-Za-z0-9._-]/g, "-"));
}
