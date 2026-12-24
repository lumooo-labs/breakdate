// Rendering of check results, with hostile repo content. Paths, matches and diffs come from other
// people's repos and must never become markup or leave github.com links.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { scan, type Finding, type ManualStep, type ScanResult } from "@breakdate/core";
import { events, getEvent } from "@breakdate/data";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { findingsPath, groupDays, GROUPS_SHOWN, PREVIEW_ROWS, summarizeGroups } from "@/lib/checker/pages";
import type { CheckSuccess } from "@/lib/checker";
import { githubBlobUrl, visibleText } from "@/lib/checker/links";
import { CheckFailure } from "./CheckFailure";
import { CheckResult } from "./CheckResult";
import { FindingTable, GroupDetails } from "./FindingGroups";
import { FindingsList } from "./FindingsList";
import { GroupList } from "./GroupList";
import { StepsList } from "./StepsList";
import { StartCheck } from "./StartCheck";
import { FixPreview } from "./FixPreview";
import { badgeMarkdown } from "./NextSteps";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const TODAY = "2026-12-22";
const EVIL_PATH = `src/<img src=x onerror=alert(1)>/"q'&.py`;

function finding(over: Partial<Finding> = {}): Finding {
  return {
    ruleId: "model-id",
    eventId: "openai-2027-01-14-gpt-4o",
    file: "src/chat.py",
    line: 3,
    column: 41,
    match: "gpt-4o",
    model: "gpt-4o",
    date: "2027-01-14",
    daysLeft: 23,
    severity: "breaks",
    context: "code",
    message: "gpt-4o stops working on 14 Jan 2027 (23 days). Replace with gpt-6-luna.",
    replacement: "gpt-6-luna",
    fixable: true,
    confidence: "official",
    docsUrl: "https://developers.openai.com/api/docs/deprecations",
    ...over,
  };
}

function success(result: ScanResult, over: Partial<CheckSuccess> = {}): CheckSuccess {
  return {
    breakingCount: result.findings.filter((f) => f.severity === "breaks").length,
    fixableCount: result.findings.filter((f) => f.fixable).length,
    ok: true,
    scanId: "00000000-0000-4000-8000-000000000000",
    repo: "Acme/App",
    commitSha: SHA,
    result,
    cached: false,
    scannedAt: "2026-12-22T10:00:00.000Z",
    scanDay: TODAY,
    dataAsOf: "2026-12-22",
    defaultBranch: "main",
    fix: { diff: "", diffTruncated: false, edits: 0, filesChanged: 0, manual: [], manualTotal: 0 },
    archive: { totalFiles: 10, textFiles: 8, skipped: { binary: 2 }, compressedBytes: 1000 },
    totalFindings: result.findings.length,
    ...over,
  };
}

describe("links from repo paths", () => {
  it("percent-encodes every path segment and stays on github.com", () => {
    const url = githubBlobUrl("Acme/App", SHA, "a b/c#d?e/%2e%2e.py", 7)!;
    expect(url).toBe(`https://github.com/Acme/App/blob/${SHA}/a%20b/c%23d%3Fe/%252e%252e.py#L7`);
    expect(new URL(url).host).toBe("github.com");
  });

  it("refuses bad repos, commits and dot segments", () => {
    expect(githubBlobUrl("Acme/App/x", SHA, "a.py")).toBeNull();
    expect(githubBlobUrl("evil.example/../x", SHA, "a.py")).toBeNull();
    expect(githubBlobUrl("Acme/App", "main", "a.py")).toBeNull();
    expect(githubBlobUrl("Acme/App", SHA, "../a.py")).toBeNull();
    expect(githubBlobUrl("Acme/App", SHA, "a//b.py")).toBeNull();
  });

  it("shows invisible and direction-changing characters instead of obeying them", () => {
    expect(visibleText("admin\u202Etxt.py")).toBe("admin<U+202E>txt.py");
    expect(visibleText("a\u200Bb\uFEFF")).toBe("a<U+200B>b<U+FEFF>");
    expect(visibleText("plain/path.py")).toBe("plain/path.py");
  });
});

describe("FindingTable", () => {
  it("escapes hostile file paths and matches, and links them safely", () => {
    const html = renderToStaticMarkup(
      <FindingTable
        repo="Acme/App"
        commitSha={SHA}
        caption="Findings"
        findings={[finding({ file: EVIL_PATH, match: "<script>alert(1)</script>" }), finding({ file: "x/\u202Eyp.evil", line: 9 })]}
      />,
    );
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<script>");
    expect(html).toContain("src/&lt;img src=x onerror=alert(1)&gt;/&quot;q&#x27;&amp;.py:3");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("x/&lt;U+202E&gt;yp.evil:9");
    expect(html).not.toContain("\u202E");
    const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]!.replaceAll("&amp;", "&"));
    const blobs = hrefs.filter((h) => h.includes("/blob/"));
    expect(blobs).toHaveLength(2);
    for (const h of blobs) expect(h.startsWith(`https://github.com/Acme/App/blob/${SHA}/`)).toBe(true);
    expect(blobs[0]).toContain("%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E");
    expect(hrefs.every((h) => h.startsWith("https://"))).toBe(true);
  });

  it("starts each date and event with a heading row that links the event and gives its confidence and source", () => {
    const html = renderToStaticMarkup(
      <FindingTable
        repo="Acme/App"
        commitSha={SHA}
        caption="Findings"
        eventHref={(id) => findingsPath("Acme/App", { event: id })}
        findings={[finding(), finding({ line: 4 }), finding({ eventId: "openai-2027-01-14-gpt-4o-mini", match: "gpt-4o-mini", fixable: false, file: ".env" })]}
      />,
    );
    expect(html.match(/scope="rowgroup"/g)).toHaveLength(2);
    expect(html).toContain('href="/check/Acme/App/findings?event=openai-2027-01-14-gpt-4o"');
    expect(html).toContain("14 Jan 2027");
    expect(html).toContain("Official");
    expect(html).toContain("https://developers.openai.com/api/docs/deprecations");
    expect(html).toContain("Safe fix");
    expect(html).toContain("By hand");
  });

  it("gives every finding its own date for the stacked phone layout, inside the table's columns", () => {
    const html = renderToStaticMarkup(
      <FindingTable repo="Acme/App" commitSha={SHA} caption="Findings" findings={[finding(), finding({ line: 4, date: "2027-02-26", eventId: "x" })]} />,
    );
    expect(html).toMatch(/<table class="[^"]*findingTable/);
    const rows = html.split("<tr>").slice(2);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatch(/class="[^"]*rowDate[^"]*">Date: 14 Jan 2027</);
    expect(rows[1]).toMatch(/class="[^"]*rowDate[^"]*">Date: 26 Feb 2027</);
    // Five cells a row, like the five column headings.
    for (const r of rows) expect(r.match(/<td/g)).toHaveLength(5);
  });
});

describe("GroupList", () => {
  const list = (findings: Finding[], byEvent?: Record<string, number>) =>
    renderToStaticMarkup(<GroupList findingsHref="/check/Acme/App/findings" {...groupDays(summarizeGroups(findings, byEvent), TODAY)} />);

  it("lists one line per date and event, with days left, counts, confidence and a link to its findings", () => {
    const html = list([finding(), finding({ line: 4, fixable: false }), finding({ eventId: "openai-2027-01-14-gpt-4o-mini", match: "gpt-4o-mini", file: ".env" })]);
    expect(html.match(/<h3/g)).toHaveLength(1);
    expect(html).toContain("14 Jan 2027");
    expect(html).toContain("23 days left");
    expect(html).toContain("OpenAI shuts down gpt-4o</a>");
    expect(html).toContain("2 findings.");
    expect(html).not.toContain("safe fix");
    expect(html).toContain('href="/check/Acme/App/findings?event=openai-2027-01-14-gpt-4o"');
    expect(html).toContain('href="/check/Acme/App/findings?event=openai-2027-01-14-gpt-4o-mini"');
    expect(html).toContain('href="https://developers.openai.com/api/docs/deprecations">Official source</a>');
  });

  it("takes a group's count from the whole scan when the stored list was capped", () => {
    const html = list([finding(), finding({ line: 4 })], { "openai-2027-01-14-gpt-4o": 336 });
    expect(html).toContain("336 findings.");
  });

  it("labels tracker dates as reported", () => {
    const html = list([finding({ eventId: "unknown-event", confidence: "tracker" })]);
    expect(html).toContain("Reported, check vendor");
    expect(html).toContain("unknown-event");
  });

  it("is a client component that imports only types and CSS, so the dataset never reaches the browser", () => {
    const src = readFileSync(fileURLToPath(new URL("./GroupList.tsx", import.meta.url)), "utf8");
    expect(src.startsWith('"use client";')).toBe(true);
    for (const line of src.match(/^import .*$/gm) ?? []) expect(line).toMatch(/^import type |\.module\.css";$/);
  });
});

describe("GroupDetails", () => {
  it("gives what to do, the replacement, the migration guide and every source with its date", () => {
    const html = renderToStaticMarkup(<GroupDetails eventId="openai-2027-01-14-gpt-4o" confidence="official" first={finding()} />);
    const e = getEvent("openai-2027-01-14-gpt-4o")!;
    expect(html).toContain("What to do");
    expect(html).toContain("Replacement: <code>gpt-6-luna</code>");
    expect(html).toContain("migration guide");
    for (const s of e.sources) expect(html).toContain(s.url);
    expect(html).toContain("(checked ");
  });

  it("falls back to the finding's message and labels tracker dates", () => {
    const html = renderToStaticMarkup(<GroupDetails eventId="unknown-event" confidence="tracker" first={finding({ message: "Plain message." })} />);
    expect(html).toContain("Plain message.");
    expect(html).toContain("Reported, check vendor");
  });
});

describe("FixPreview", () => {
  it("collapses the diff and escapes it", () => {
    const diff = `--- a/x.py\n+++ b/x.py\n@@ -1 +1 @@\n-model="gpt-4o" # </code><script>alert(1)</script>\n+model="gpt-6-luna" # </code><script>alert(1)</script>\n`;
    const html = renderToStaticMarkup(
      <FixPreview
        repo="Acme/App"
        commitSha={SHA}
        fix={{
          diff,
          diffTruncated: true,
          edits: 1,
          filesChanged: 1,
          manual: [{ file: EVIL_PATH, line: 2, message: "Set reasoning effort.", ruleId: "manual-migration", docsUrl: "javascript:alert(1)" }],
          manualTotal: 1,
        }}
      />,
    );
    expect(html).toContain("<details");
    expect(html).toContain("2 changed lines");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;/code&gt;&lt;script&gt;");
    expect(html).toContain("The preview is cut short");
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("<img");
  });
});

describe("CheckResult", () => {
  it("renders a real scan with the verdict, findings, fixes and next steps", () => {
    const files = [{ path: "src/chat.py", content: 'client.chat.completions.create(model="gpt-4o", messages=[])\n' }];
    const html = renderToStaticMarkup(<CheckResult check={success(scan(files, { today: TODAY }))} today={TODAY} />);
    expect(html).toContain("Breaks in 23 days");
    expect(html).toContain("What breaks, by date");
    expect(html).toContain("Next steps");
    expect(html).toContain(`https://github.com/Acme/App/tree/${SHA}`);
    // "Check the latest commit" is a GET form (crawlers do not submit forms), not a link.
    expect(html).toMatch(/<form[^>]* action="\/check\/Acme\/App" method="get"><input type="hidden" name="fresh" value="1"\/><button type="submit"[^>]*>Check the latest commit<\/button><\/form>/);
    expect(html).not.toContain("?fresh=1");
    // The watch form belongs to the alerts area; only check that it gets this repo.
    expect(html).toContain('name="repo" value="Acme/App"');
    expect(html).toContain("/signin?returnTo=%2Fapp%3Fadd%3DAcme%252FApp");
    expect(html).toContain('src="/badge/Acme/App.svg"');
    expect(html).toContain("npx breakdate check");
    expect(html).not.toMatch(/[\u2013\u2014]/);
  });

  it("words a date that has already passed in the past tense", () => {
    const files = [{ path: "a.py", content: 'client.chat.completions.create(model="gpt-4o", messages=[])\n' }];
    const html = renderToStaticMarkup(<CheckResult check={success(scan(files, { today: "2027-01-20" }), { scanDay: "2027-01-20" })} today="2027-01-20" />);
    expect(html).toContain("Broke 6 days ago");
    expect(html).toContain("1 line stopped working on 14 Jan 2027: OpenAI shuts down gpt-4o.");
  });

  it("shows the empty state with what was checked", () => {
    const html = renderToStaticMarkup(
      <CheckResult check={success({ findings: [], filesScanned: 8, filesSkipped: 0, byEvent: {} })} today={TODAY} />,
    );
    expect(html).toContain("No dated breakages found in 8 files");
    expect(html).toContain("Breakdate read 8 text files of the 10 files at this commit");
    expect(html).toContain("Skipped: 2 binary files.");
    expect(html).toContain("Data as of");
    expect(html).not.toContain("What breaks, by date");
  });

  it("builds the badge Markdown from the site URL, in the same form as the CLI and README", () => {
    expect(badgeMarkdown("Acme/App")).toBe("[![Breakdate](https://breakdate.dev/badge/Acme/App.svg)](https://breakdate.dev/check/Acme/App)");
  });

  it("takes the headline and group counts from the whole scan when the stored list is capped", () => {
    const stored = Array.from({ length: 54 }, (_, i) => finding({ line: i + 1 }));
    const result: ScanResult = {
      findings: stored,
      filesScanned: 900,
      filesSkipped: 0,
      earliest: { date: "2027-01-14", daysLeft: 23, eventId: "openai-2027-01-14-gpt-4o" },
      byEvent: { "openai-2027-01-14-gpt-4o": 336, "openai-2027-01-14-gpt-4o-mini": 6540 },
    };
    const html = renderToStaticMarkup(
      <CheckResult
        check={success(result, {
          totalFindings: 6876,
          breakingCount: 6800,
          fixableCount: 6000,
          fix: { diff: "", diffTruncated: false, edits: 5900, filesChanged: 420, manual: [], manualTotal: 900 },
        })}
        today={TODAY}
      />,
    );
    expect(html).toContain("6,876 findings. 6,800 lines stop working. The first date is 14 Jan 2027");
    expect(html).not.toContain("54 lines");
    expect(html).toContain("Breakdate can make 5,900 safe edits in 420 files. 900 steps still need you, listed below.");
    expect(html).toContain("This repo has 6,876 findings.");
    expect(html).toContain("336 findings.");
    expect(html).toContain('href="/api/check?repo=Acme%2FApp"');
    expect(html).toContain('href="/check/Acme/App/findings"');
    // Only the first rows are on the page; the rest are one link away.
    expect(html.match(/\/blob\//g)?.length).toBe(PREVIEW_ROWS);
    expect(html).toContain("See all 54 findings");
  });
});

const plainText = (m: string) => m.replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const CHAT = [{ path: "src/chat.py", content: 'client.chat.completions.create(model="gpt-4o", messages=[])\n' }];
const fixOf = (edits: number, manualTotal = 0) => ({ diff: "", diffTruncated: false, edits, filesChanged: edits ? 1 : 0, manual: [], manualTotal });

describe("next steps after a check", () => {
  it("offers Fix-now and Care first in Next steps, before the alerts box, where Breakdate can change lines", () => {
    const html = renderToStaticMarkup(<CheckResult check={success(scan(CHAT, { today: TODAY }), { fix: fixOf(2) })} today={TODAY} />);
    const t = plainText(html);
    expect(t).toContain("Fix it or hand it off");
    expect(t).toContain("Private repo? Fix-now is $19 once: Breakdate opens a pull request for the lines it can change safely and lists the rest.");
    expect(t).toContain("Look after client apps? Care is $29 a month for 10 repos, private ones included, with a weekly check and a monthly client report.");
    expect(html).toContain('href="/pricing#plan-fixnow"');
    expect(html).toContain('href="/r/example"');
    const box = html.indexOf("Fix it or hand it off");
    expect(box).toBeGreaterThan(html.indexOf('id="next-title"'));
    expect(box).toBeLessThan(html.indexOf('name="repo" value="Acme/App"'));
    expect(html).not.toMatch(/[\u2013\u2014]/);
  });

  it("offers Care alone, and a dashboard sign-up instead of an empty pull request, when no line can be changed safely", () => {
    const html = renderToStaticMarkup(<CheckResult check={success(scan(CHAT, { today: TODAY }), { fix: fixOf(0, 1) })} today={TODAY} />);
    const t = plainText(html);
    expect(t).toContain("Fix it or hand it off");
    expect(t).toContain("Care is $29 a month");
    expect(html).not.toContain("Fix-now");
    expect(html).not.toContain("plan-fixnow");
    expect(t).not.toContain("Sign in to open a pull request");
    expect(t).toContain("Keep this list in the dashboard");
    expect(t).toContain("Sign in with GitHub for a weekly check and an email before each date. Free for up to 3 public repos.");
    expect(html).toContain("/signin?returnTo=%2Fapp%3Fadd%3DAcme%252FApp");
  });

  it("does not offer a warning for a date that has passed: it says to fix it today and watches the next date", () => {
    const past = renderToStaticMarkup(
      <CheckResult check={success(scan(CHAT, { today: "2027-01-20" }), { scanDay: "2027-01-20", fix: fixOf(2) })} today="2027-01-20" />,
    );
    expect(plainText(past)).toContain("It already broke. Fix it today");
    expect(plainText(past)).toContain("Follow the steps above, or let Breakdate open a pull request for the parts it can change.");
    expect(past).toContain("Email me before the next date");
    expect(past).not.toContain("Email me before it breaks");
    const pastNoEdits = renderToStaticMarkup(
      <CheckResult check={success(scan(CHAT, { today: "2027-01-20" }), { scanDay: "2027-01-20", fix: fixOf(0, 1) })} today="2027-01-20" />,
    );
    expect(plainText(pastNoEdits)).toContain("It already broke. Fix it today");
    expect(plainText(pastNoEdits)).not.toContain("let Breakdate open a pull request");
    const ahead = renderToStaticMarkup(<CheckResult check={success(scan(CHAT, { today: TODAY }), { fix: fixOf(2) })} today={TODAY} />);
    expect(ahead).toContain("Email me before it breaks");
    expect(ahead).not.toContain("It already broke");
  });

  it("captions a single preview row without a number", () => {
    const html = renderToStaticMarkup(<CheckResult check={success(scan(CHAT, { today: TODAY }))} today={TODAY} />);
    expect(html).toContain("The first finding by date");
    expect(html).not.toContain("The first 1 finding");
  });

  it("reads repo name, then the verdict, then the commit details, at every width", () => {
    const html = renderToStaticMarkup(<CheckResult check={success(scan(CHAT, { today: TODAY }))} today={TODAY} />);
    // CSS module class names look like "_headMeta_b1e187" under Vitest.
    const at = ["<h1", 'id="verdict-title"', html.match(/<div class="[^"]*(?:\b|_)headMeta(?:\b|_)/)?.[0] ?? "no headMeta"].map((m) => html.indexOf(m));
    expect(at[0]).toBeGreaterThan(-1);
    expect(at[1]).toBeGreaterThan(at[0]!);
    expect(at[2]).toBeGreaterThan(at[1]!);
  });

  it("ends the findings and steps pages with the same paid lines, with Fix-now only where Breakdate can change lines", () => {
    const check = success(scan(CHAT, { today: TODAY }), { fix: { ...fixOf(2), manual: [{ file: "a.py", line: 1, message: "Do it.", ruleId: "manual" }], manualTotal: 1 } });
    for (const page of [<FindingsList key="f" check={check} today={TODAY} />, <StepsList key="s" check={check} today={TODAY} />]) {
      const html = renderToStaticMarkup(page);
      expect(plainText(html)).toContain("Private repo? Fix-now is $19 once");
      expect(html).toContain('href="/r/example"');
      expect(html.lastIndexOf("Fix-now")).toBeGreaterThan(html.lastIndexOf("/blob/"));
    }
    const none = success(scan(CHAT, { today: TODAY }), { fix: fixOf(0, 1) });
    const html = renderToStaticMarkup(<FindingsList check={none} today={TODAY} />);
    expect(html).not.toContain("Fix-now");
    expect(plainText(html)).toContain("Care is $29 a month");
  });
});

/**
 * A result shaped like openai/openai-python on 22 Dec 2026: 101 date and event groups, 2,645 stored
 * findings of 2,744, 500 stored manual steps of 1,684, and a fix preview at the 256 KB storage cap.
 */
function bigCheck(): CheckSuccess {
  const evs = events.filter((e) => e.kind === "model-retirement" && (e.models?.length ?? 0) > 0).slice(0, 101);
  const findings: Finding[] = [];
  for (const [n, e] of evs.entries()) {
    const model = e.models![0]!;
    for (let i = 0; i < (n === 0 ? 100 : 25) + (n % 3); i++) {
      findings.push(
        finding({
          eventId: e.id,
          date: e.date,
          daysLeft: 0,
          confidence: e.confidence,
          file: `src/openai/resources/chat/completions/completions_${n}_${i}.py`,
          line: 100 + i,
          match: model,
          model,
          fixable: i % 4 === 0,
          message: `${model} stops working on ${e.date}. Move to gpt-6-luna. This is not a simple rename, so Breakdate does not change it. Follow the vendor's notes.`,
        }),
      );
    }
  }
  const manual: ManualStep[] = Array.from({ length: 500 }, (_, i) => ({
    file: `examples/demo_${i}.py`,
    line: i + 1,
    message: "gpt-5.1 stops working on 1 Apr 2027. Move to gpt-6.2-sol. This is not a simple rename, so Breakdate does not change it. Follow the vendor's migration notes.",
    docsUrl: "https://developers.openai.com/api/docs/deprecations",
    ruleId: "manual-migration",
  }));
  const diffLines: string[] = [];
  for (let i = 0; diffLines.join("\n").length < 256 * 1024; i++) {
    diffLines.push(`--- a/src/f${i}.py`, `+++ b/src/f${i}.py`, `@@ -1 +1 @@`, `-client.chat.completions.create(model="gpt-4o", messages=messages, temperature=0)`, `+client.chat.completions.create(model="gpt-6-luna", reasoning_effort="none", messages=messages, temperature=0)`);
  }
  const result: ScanResult = {
    findings,
    filesScanned: 3038,
    filesSkipped: 17,
    earliest: { date: evs[0]!.date, daysLeft: -800, eventId: evs[0]!.id },
    byEvent: Object.fromEntries(evs.map((e, n) => [e.id, n === 0 ? 199 : findings.filter((f) => f.eventId === e.id).length])),
  };
  return success(result, {
    totalFindings: findings.length + 99,
    breakingCount: findings.length + 99,
    fixableCount: 700,
    fix: { diff: diffLines.join("\n"), diffTruncated: true, edits: 1200, filesChanged: 400, manual, manualTotal: 1684 },
  });
}

describe("page weight", () => {
  it("keeps a result with thousands of findings light, with plain links to everything left out", () => {
    const check = bigCheck();
    const html = renderToStaticMarkup(<CheckResult check={check} today={TODAY} />);
    // Served bytes are at most the layout (under 50 KB) plus about 2.7 times this markup (the HTML and
    // React's copy of it); the group list is a client component, so its copy is compact rows instead.
    // Before this change this markup was 2.9 MB.
    expect(Buffer.byteLength(html)).toBeLessThan(90_000);
    expect(html).toContain('href="/check/Acme/App/findings"');
    expect(html).toContain('href="/check/Acme/App/steps"');
    expect(html).toContain('href="/check/Acme/App/fix.diff"');
    expect(html).toContain('href="/api/check?repo=Acme%2FApp"');
    expect(html).not.toMatch(/[\u2013\u2014]/);
  });

  it("lists at most 150 groups on the result page and links the rest", () => {
    const evs = events.filter((e) => e.kind === "model-retirement" && (e.models?.length ?? 0) > 0);
    expect(evs.length).toBeGreaterThan(GROUPS_SHOWN + 20);
    const findings = evs.map((e, i) =>
      finding({ eventId: e.id, date: e.date, confidence: e.confidence, file: `src/models/m${i}.py`, match: e.models![0]!, model: e.models![0]! }),
    );
    const result: ScanResult = { findings, filesScanned: 900, filesSkipped: 0, byEvent: {}, earliest: { date: evs[0]!.date, daysLeft: 0, eventId: evs[0]!.id } };
    const html = renderToStaticMarkup(<CheckResult check={success(result)} today={TODAY} />);
    expect(Buffer.byteLength(html)).toBeLessThan(90_000);
    expect(html).toContain(`${evs.length - GROUPS_SHOWN} more groups are not listed here.`);
    expect(html).toContain('href="/check/Acme/App/findings"');
    // Every group is still one choice away on the findings page.
    const list = renderToStaticMarkup(<FindingsList check={success(result)} today={TODAY} />);
    expect(list.match(/<option /g)).toHaveLength(evs.length + 1);
    // The options are a client component: the payload carries a short [value, label] pair for each,
    // not a second copy of the markup. Everything else counts about 2.7 times.
    const options = Buffer.byteLength((list.match(/<option[^>]*>.*?<\/option>/g) ?? []).join(""));
    const rest = Buffer.byteLength(list) - options;
    expect(rest).toBeLessThan(90_000);
    expect(50_000 + 2.7 * rest + 2 * options).toBeLessThan(300_000);
  });

  it("keeps each full-list page light too: 50 table rows a page, every group in the picker", () => {
    const check = bigCheck();
    // Worst case for heading rows: one finding per event, so each finding brings a heading row.
    const spread = { ...check, result: { ...check.result, findings: check.result.findings.filter((f, i, a) => a.findIndex((g) => g.eventId === f.eventId) === i) } };
    for (const [c, rows] of [
      [check, 49],
      [spread, 25],
    ] as const) {
      const all = renderToStaticMarkup(<FindingsList check={c} today={TODAY} />);
      expect(Buffer.byteLength(all)).toBeLessThan(90_000);
      expect(all.match(/\/blob\//g)).toHaveLength(rows);
    }
    const one = renderToStaticMarkup(<FindingsList check={check} event={check.result.findings[0]!.eventId} page="2" today={TODAY} />);
    expect(Buffer.byteLength(one)).toBeLessThan(90_000);
    expect(one).toContain("Page 2 of 2");
    const stepsHtml = renderToStaticMarkup(<StepsList check={check} page="10" today={TODAY} />);
    expect(Buffer.byteLength(stepsHtml)).toBeLessThan(90_000);
    expect(stepsHtml).toContain('<ol class="');
    expect(stepsHtml).toContain('start="451"');
    expect(stepsHtml).toContain("Breakdate keeps the first 500.");
  });
});

describe("CheckFailure", () => {
  it.each([
    ["not-found", "Repo not found"],
    ["private", "This repo is private"],
    ["too-large", "Too large to check here"],
    ["rate-limited", "Too many checks right now"],
    ["error", "Could not check this repo"],
  ] as const)("renders %s inline with a way forward", (reason, title) => {
    const html = renderToStaticMarkup(
      <CheckFailure failure={{ ok: false, reason, message: "Plain reason.", retryAfterSeconds: 120 }} repo="acme/app" today={TODAY} />,
    );
    expect(html).toContain(title);
    expect(html).toContain('role="alert"');
    expect(html).toContain("Plain reason.");
    expect(html).toContain("npx breakdate check");
    // Retries are forms, so crawlers never skip the lookup cache.
    expect(html).not.toContain("?fresh=1");
  });

  it("offers Fix-now and Care when a repo is not found, because a private repo looks missing", () => {
    for (const reason of ["not-found", "private"] as const) {
      const html = renderToStaticMarkup(<CheckFailure failure={{ ok: false, reason, message: "Plain reason." }} repo="acme/app" today={TODAY} />);
      expect(html).toContain("Fix-now is $19 once for a fix pull request on one repo, or Care is $29/month for 10 projects.");
      expect(html).toContain('href="/signin?returnTo=%2Fapp%2Fbilling"');
      expect(html).toContain("Sign in with GitHub");
      // The command line option stays above the offer.
      expect(html.indexOf("npx breakdate check")).toBeLessThan(html.indexOf("Fix-now"));
    }
    const tooLarge = renderToStaticMarkup(<CheckFailure failure={{ ok: false, reason: "too-large", message: "Big." }} repo="acme/app" today={TODAY} />);
    expect(tooLarge).not.toContain("Fix-now");
  });

  it("puts a bad name back in the form with an inline error, escaped", () => {
    const html = renderToStaticMarkup(
      <CheckFailure failure={{ ok: false, reason: "invalid", message: "Not a repo." }} input={'"><script>x</script>'} today={TODAY} />,
    );
    expect(html).not.toContain("<script>");
    expect(html).toContain("Not a repo.");
    expect(html).toContain('aria-invalid="true"');
  });
});

describe("StartCheck", () => {
  it("asks for one click to start the first check, with a same-site form", () => {
    const html = renderToStaticMarkup(<StartCheck repo="Acme/App" />);
    expect(html).toContain("Not checked yet");
    expect(html).toMatch(/<form[^>]* action="\/check\/Acme\/App" method="get"><button type="submit"[^>]*>Check Acme\/App now<\/button><\/form>/);
    expect(html).toContain("npx breakdate check");
    expect(html).not.toMatch(/[\u2013\u2014]/);
  });
});
