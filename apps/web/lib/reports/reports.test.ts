// Client reports: token hashing, link lifecycle, white-label gating, report numbers and summary.
import type { Finding, ScanResult } from "@breakdate/core";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { clients, fixPrs, projects, reportLinks, reportSettings, scans } from "@/lib/db/schema";
import { useTestDb } from "@/test/helpers/db";
import { giveSubscription, makeUser } from "@/lib/billing/test-helpers";
import { resolveBranding, textColorOn } from "./branding";
import { buildReport, countMergedFixPrs, groupRisks } from "./data";
import { createReportLink, listReportLinks, MAX_ACTIVE_LINKS, resolveReportToken, revokeReportLink } from "./links";
import { periodBounds, recentMonths, reportPeriod } from "./period";
import { getReportSettings, saveReportSettings } from "./settings";
import { summarize } from "./summary";
import { hashReportToken, isReportTokenFormat, newReportToken } from "./tokens";

const t = useTestDb();
const TODAY = "2026-12-22";

describe("tokens", () => {
  it("are 32 random bytes in base64url, and only a SHA-256 hash is derived for storage", () => {
    const a = newReportToken();
    const b = newReportToken();
    expect(a.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(a.token, "base64url")).toHaveLength(32);
    expect(a.token).not.toBe(b.token);
    expect(a.hash).toBe(hashReportToken(a.token));
    expect(a.hash).not.toContain(a.token);
    // Known SHA-256 vector, base64url: sha256("abc").
    expect(hashReportToken("abc")).toBe("ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0");
  });

  it("rejects anything that is not token-shaped before any lookup", () => {
    expect(isReportTokenFormat(newReportToken().token)).toBe(true);
    for (const bad of ["", "short", "a".repeat(44), `${"a".repeat(42)}=`, `${"a".repeat(42)}/`, null, 42]) {
      expect(isReportTokenFormat(bad)).toBe(false);
    }
  });
});

describe("report links", () => {
  async function careUser(login = "care") {
    const user = await makeUser(t.db, login);
    await giveSubscription(t.db, user.id, { plan: "care" });
    return user;
  }

  it("creates a link, stores only the hash, resolves it, and stops resolving after revoke", async () => {
    const user = await careUser();
    const [client] = await t.db.insert(clients).values({ userId: user.id, name: "Shop Co" }).returning();
    const made = await createReportLink(user.id, client!.id);
    if (!made.ok) throw new Error(made.reason);
    expect(made.url).toBe(`https://breakdate.dev/r/${made.token}`);

    const [row] = await t.db.select().from(reportLinks);
    expect(row!.tokenHash).toBe(hashReportToken(made.token));
    expect(JSON.stringify(row)).not.toContain(made.token);

    const resolved = await resolveReportToken(made.token);
    expect(resolved).toMatchObject({ clientName: "Shop Co", link: { id: made.id, userId: user.id, clientId: client!.id } });

    expect(await revokeReportLink(user.id, made.id)).toBe(true);
    expect(await resolveReportToken(made.token)).toBeNull();
    expect(await revokeReportLink(user.id, made.id)).toBe(false);
    const list = await listReportLinks(user.id);
    expect(list).toHaveLength(1);
    expect(list[0]!.revokedAt).not.toBeNull();
  });

  it("an unknown or tampered token resolves to nothing", async () => {
    const user = await careUser();
    const made = await createReportLink(user.id, null);
    if (!made.ok) throw new Error(made.reason);
    const flipped = (made.token[0] === "A" ? "B" : "A") + made.token.slice(1);
    expect(await resolveReportToken(flipped)).toBeNull();
    expect(await resolveReportToken(newReportToken().token)).toBeNull();
    expect(await resolveReportToken("../../etc/passwd")).toBeNull();
  });

  it("only the owner can revoke", async () => {
    const owner = await careUser("owner");
    const other = await careUser("other");
    const made = await createReportLink(owner.id, null);
    if (!made.ok) throw new Error(made.reason);
    expect(await revokeReportLink(other.id, made.id)).toBe(false);
    expect(await resolveReportToken(made.token)).not.toBeNull();
  });

  it("needs Care or Agency, and the client must be the user's own", async () => {
    const free = await makeUser(t.db, "free");
    expect(await createReportLink(free.id, null)).toEqual({ ok: false, reason: "Client reports are on the Care and Agency plans." });
    const user = await careUser("c2");
    const stranger = await makeUser(t.db, "stranger");
    const [theirs] = await t.db.insert(clients).values({ userId: stranger.id, name: "Not yours" }).returning();
    expect((await createReportLink(user.id, theirs!.id)).ok).toBe(false);
    expect((await createReportLink(user.id, "not-a-uuid")).ok).toBe(false);
  });

  it("deleting a client deletes its links, so a link never widens to all projects", async () => {
    const user = await careUser();
    const [client] = await t.db.insert(clients).values({ userId: user.id, name: "Gone Co" }).returning();
    const made = await createReportLink(user.id, client!.id);
    if (!made.ok) throw new Error(made.reason);
    await t.db.delete(clients).where(eq(clients.id, client!.id));
    expect(await resolveReportToken(made.token)).toBeNull();
    expect(await t.db.select().from(reportLinks)).toHaveLength(0);
  });

  it("caps open links", async () => {
    const user = await careUser();
    await t.db.insert(reportLinks).values(Array.from({ length: MAX_ACTIVE_LINKS }, (_, i) => ({ userId: user.id, tokenHash: `h${i}` })));
    const res = await createReportLink(user.id, null);
    expect(res.ok).toBe(false);
  });
});

describe("white-label gating", () => {
  const stored = { agencyName: "Acme Dev", logoUrl: "https://acme.example/logo.png", accentColor: "#1f4e8c" };

  it("Agency gets name, logo and colour and no Breakdate mark", () => {
    expect(resolveBranding({ clientReports: "white-label" }, stored)).toEqual({
      whiteLabel: true,
      agencyName: "Acme Dev",
      logoUrl: "https://acme.example/logo.png",
      accentColor: "#1f4e8c",
      onAccentColor: "#ffffff",
      preparedWithBreakdate: false,
    });
  });

  it("Care keeps the agency name but drops logo and colour, and says Prepared with Breakdate", () => {
    expect(resolveBranding({ clientReports: "branded" }, stored)).toEqual({
      whiteLabel: false,
      agencyName: "Acme Dev",
      logoUrl: null,
      accentColor: null,
      onAccentColor: null,
      preparedWithBreakdate: true,
    });
  });

  it("re-checks stored values: no http logos, no CSS in the colour, no markup in the name", () => {
    const bad = { agencyName: "<script>x</script>", logoUrl: "javascript:alert(1)", accentColor: "red;background:url(x)" };
    expect(resolveBranding({ clientReports: "white-label" }, bad)).toMatchObject({ agencyName: null, logoUrl: null, accentColor: null });
    expect(resolveBranding({ clientReports: "white-label" }, { ...bad, logoUrl: "http://acme.example/logo.png" }).logoUrl).toBeNull();
  });

  it("picks readable text on the accent colour", () => {
    expect(textColorOn("#ffee00")).toBe("#000000");
    expect(textColorOn("#102040")).toBe("#ffffff");
  });

  it("saving on Care ignores logo and colour; saving on Agency stores them; Free cannot save", async () => {
    const user = await makeUser(t.db, "brand");
    expect((await saveReportSettings(user.id, { agencyName: "Acme" })).ok).toBe(false);

    const sub = await giveSubscription(t.db, user.id, { plan: "agency" });
    const saved = await saveReportSettings(user.id, { agencyName: " Acme Dev ", logoUrl: "https://acme.example/l.png", accentColor: "#1F4E8C" });
    expect(saved).toMatchObject({ ok: true, settings: { agencyName: "Acme Dev", logoUrl: "https://acme.example/l.png", accentColor: "#1f4e8c" } });

    const { subscriptions } = await import("@/lib/db/schema");
    await t.db.update(subscriptions).set({ plan: "care" }).where(eq(subscriptions.id, sub.id));
    const care = await saveReportSettings(user.id, { agencyName: "Acme 2", logoUrl: "https://evil.example/x.png", accentColor: "#000000" });
    expect(care).toMatchObject({ ok: true, ignoredWhiteLabel: true });
    const row = await getReportSettings(user.id);
    // Name changed; the Agency-era logo and colour stay stored (shown again on Agency), the new ones were ignored.
    expect(row).toMatchObject({ agencyName: "Acme 2", logoUrl: "https://acme.example/l.png", accentColor: "#1f4e8c" });
  });

  it("returns field errors inline for bad input", async () => {
    const user = await makeUser(t.db, "errs");
    await giveSubscription(t.db, user.id, { plan: "agency" });
    const res = await saveReportSettings(user.id, { agencyName: "x".repeat(81), logoUrl: "ftp://a/b.png", accentColor: "blue" });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(Object.keys(res.errors).sort()).toEqual(["accentColor", "agencyName", "logoUrl"]);
    expect(await t.db.select().from(reportSettings)).toHaveLength(0);
  });
});

describe("period", () => {
  it("defaults to the last 30 days and accepts recent calendar months", () => {
    expect(reportPeriod(TODAY)).toEqual({ from: "2026-11-23", to: "2026-12-22", label: "Last 30 days", month: null });
    expect(reportPeriod(TODAY, "2026-11")).toEqual({ from: "2026-11-01", to: "2026-11-30", label: "November 2026", month: "2026-11" });
    expect(reportPeriod(TODAY, "2026-12")).toMatchObject({ from: "2026-12-01", to: "2026-12-22" });
    expect(reportPeriod(TODAY, "2027-01").month).toBeNull();
    expect(reportPeriod(TODAY, "2020-01").month).toBeNull();
    expect(reportPeriod(TODAY, "2026-13").month).toBeNull();
    expect(recentMonths("2027-01-05", 3)).toEqual(["2027-01", "2026-12", "2026-11"]);
    const b = periodBounds({ from: "2026-12-01", to: "2026-12-22" });
    expect([b.start.toISOString(), b.end.toISOString()]).toEqual(["2026-12-01T00:00:00.000Z", "2026-12-23T00:00:00.000Z"]);
  });
});

function finding(over: Partial<Finding> = {}): Finding {
  return {
    ruleId: "model-id",
    eventId: "openai-2027-01-14-gpt-4o",
    file: "src/chat.py",
    line: 3,
    column: 10,
    match: "gpt-4o",
    model: "gpt-4o",
    date: "2027-01-14",
    daysLeft: 23,
    severity: "breaks",
    context: "code",
    message: "gpt-4o stops working on 14 Jan 2027.",
    replacement: "gpt-6-luna",
    fixable: true,
    confidence: "official",
    ...over,
  };
}

function result(findings: Finding[]): ScanResult {
  return { findings, filesScanned: 10, filesSkipped: 0, byEvent: {} };
}

describe("risks and summary", () => {
  it("groups findings by event with dates, titles and sources from @breakdate/data", () => {
    const risks = groupRisks(
      [
        { repoFullName: "acme/shop", findings: [finding(), finding({ line: 9 }), finding({ eventId: "openai-2027-01-06-tts-1", model: "tts-1", severity: "changes" })] },
        { repoFullName: "acme/blog", findings: [finding({ date: "2099-01-01" }), finding({ severity: "info", eventId: "x" })] },
      ],
      TODAY,
    );
    expect(risks.map((r) => [r.eventId, r.date, r.daysLeft, r.lines, r.apps, r.severity])).toEqual([
      ["openai-2027-01-06-tts-1", "2027-01-06", 15, 1, ["acme/shop"], "changes"],
      // The stored finding said 2099; the date shown comes from the dataset.
      ["openai-2027-01-14-gpt-4o", "2027-01-14", 23, 3, ["acme/blog", "acme/shop"], "breaks"],
    ]);
    expect(risks[1]).toMatchObject({
      title: "OpenAI shuts down gpt-4o",
      confidence: "official",
      sourceUrl: "https://developers.openai.com/api/docs/deprecations",
      replacement: "gpt-6-luna",
    });
  });

  it("summarises in plain English with numbers taken from the data", () => {
    const risks = groupRisks([{ repoFullName: "acme/shop", findings: [finding(), finding({ line: 9 })] }], TODAY);
    const lines = summarize({
      today: TODAY,
      dataAsOf: TODAY,
      period: reportPeriod(TODAY),
      clientName: "Shop Co",
      projects: [
        { id: "1", repoFullName: "acme/shop", private: true, lastCheckedOn: TODAY, status: "at-risk", earliestDate: "2027-01-14", lines: 2 },
        { id: "2", repoFullName: "acme/blog", private: false, lastCheckedOn: TODAY, status: "clear", earliestDate: null, lines: 0 },
      ],
      projectsChecked: 2,
      scansRun: 8,
      risks,
      fixesMerged: 1,
      nextDates: risks,
    });
    expect(lines).toEqual([
      "8 checks ran on both apps from 23 Nov 2026 to 22 Dec 2026.",
      "1 app uses an AI model or service with a set shutdown or change date.",
      "The next date is 14 Jan 2027, 23 days from today: OpenAI shuts down gpt-4o. 2 lines of code in 1 app stop working then unless changed.",
      "1 fix was merged in this period.",
    ]);
    for (const line of lines) {
      expect(line).not.toMatch(/[\u2013\u2014]/);
      expect(line).not.toMatch(/breakdate/i);
    }
  });

  it("labels tracker dates and leaves out fixes when they are not tracked", () => {
    const risk = {
      eventId: "x",
      date: "2026-12-31",
      daysLeft: 9,
      title: "Reported: Mistral retires mistral-code-fim-latest",
      confidence: "tracker" as const,
      sourceUrl: "https://example.com",
      severity: "breaks" as const,
      lines: 1,
      apps: ["acme/a"],
      replacement: null,
    };
    const lines = summarize({
      today: TODAY,
      dataAsOf: TODAY,
      period: reportPeriod(TODAY),
      clientName: null,
      projects: [{ id: "1", repoFullName: "acme/a", private: false, lastCheckedOn: TODAY, status: "at-risk", earliestDate: risk.date, lines: 1 }],
      projectsChecked: 1,
      scansRun: 1,
      risks: [risk],
      fixesMerged: null,
      nextDates: [risk],
    });
    expect(lines.join(" ")).toContain("31 Dec 2026 (reported, check vendor)");
    expect(lines.join(" ")).not.toContain("fix");
    expect(lines[0]).toBe("1 check ran on the app from 23 Nov 2026 to 22 Dec 2026.");
  });

  it("says plainly when nothing has been checked", () => {
    const base = { today: TODAY, dataAsOf: TODAY, period: reportPeriod(TODAY), clientName: null, projectsChecked: 0, scansRun: 0, risks: [], fixesMerged: null, nextDates: [] };
    expect(summarize({ ...base, projects: [] })).toEqual(["There are no apps in this report yet."]);
    expect(
      summarize({ ...base, projects: [{ id: "1", repoFullName: "a/b", private: false, lastCheckedOn: null, status: "not-checked", earliestDate: null, lines: 0 }] }),
    ).toEqual(["The app has not been checked yet, so there is nothing to report."]);
  });
});

describe("buildReport", () => {
  it("counts scans in the period, uses each app's latest check, and scopes to the client", async () => {
    const user = await makeUser(t.db, "agency");
    const [client] = await t.db.insert(clients).values({ userId: user.id, name: "Shop Co" }).returning();
    const [shop] = await t.db.insert(projects).values({ userId: user.id, repoFullName: "acme/shop", private: true, clientId: client!.id }).returning();
    const [blog] = await t.db.insert(projects).values({ userId: user.id, repoFullName: "acme/blog", clientId: client!.id }).returning();
    await t.db.insert(projects).values({ userId: user.id, repoFullName: "acme/fresh", clientId: client!.id });
    const [other] = await t.db.insert(projects).values({ userId: user.id, repoFullName: "acme/other-client" }).returning();
    const at = (iso: string) => new Date(`${iso}T12:00:00Z`);
    await t.db.insert(scans).values([
      // Before the period: counted for "latest" only if nothing newer.
      { projectId: shop!.id, repoFullName: "acme/shop", status: "done", createdAt: at("2026-11-01"), result: result([finding(), finding(), finding()]) },
      { projectId: shop!.id, repoFullName: "acme/shop", status: "done", createdAt: at("2026-12-10"), result: result([finding(), finding({ line: 7 })]) },
      { projectId: shop!.id, repoFullName: "acme/shop", status: "error", createdAt: at("2026-12-15"), error: "Download failed" },
      { projectId: blog!.id, repoFullName: "acme/blog", status: "done", createdAt: at("2026-12-01"), result: result([]) },
      { projectId: blog!.id, repoFullName: "acme/blog", status: "done", createdAt: at("2026-12-20"), result: result([]) },
      { projectId: other!.id, repoFullName: "acme/other-client", status: "done", createdAt: at("2026-12-20"), result: result([finding()]) },
    ]);

    const report = await buildReport({ userId: user.id, clientId: client!.id, clientName: "Shop Co", period: reportPeriod(TODAY), today: TODAY });
    expect(report.scansRun).toBe(3);
    expect(report.projectsChecked).toBe(2);
    expect(report.projects.map((p) => [p.repoFullName, p.status, p.lines, p.lastCheckedOn, p.earliestDate])).toEqual([
      ["acme/blog", "clear", 0, "2026-12-20", null],
      ["acme/fresh", "not-checked", 0, null, null],
      ["acme/shop", "at-risk", 2, "2026-12-10", "2027-01-14"],
    ]);
    expect(report.risks).toHaveLength(1);
    expect(report.risks[0]).toMatchObject({ eventId: "openai-2027-01-14-gpt-4o", lines: 2, apps: ["acme/shop"] });
    expect(report.nextDates).toHaveLength(1);
    expect(report.fixesMerged).toBe(0);
    expect(report.summary[0]).toBe("3 checks ran on 2 of 3 apps from 23 Nov 2026 to 22 Dec 2026.");
    expect(report.summary.at(-1)).toBe("1 app has not been checked yet.");

    const november = await buildReport({ userId: user.id, clientId: client!.id, period: reportPeriod(TODAY, "2026-11"), today: TODAY });
    expect(november.scansRun).toBe(1);
    expect(november.risks[0]!.lines).toBe(3);

    const all = await buildReport({ userId: user.id, clientId: null, period: reportPeriod(TODAY), today: TODAY });
    expect(all.projects).toHaveLength(4);
  });

  it("counts fix pull requests merged in the period, and only merged ones", async () => {
    const user = await makeUser(t.db);
    const [p] = await t.db.insert(projects).values({ userId: user.id, repoFullName: "acme/shop" }).returning();
    const { start, end } = periodBounds(reportPeriod(TODAY));
    expect(await countMergedFixPrs([p!.id], start, end)).toBe(0);
    const pr = (n: number, status: "open" | "merged" | "closed", closedAt: Date | null) => ({
      projectId: p!.id,
      repoId: 1,
      repoFullName: "acme/shop",
      number: n,
      url: `https://github.com/acme/shop/pull/${n}`,
      status,
      branch: `breakdate/fix-${n}`,
      baseBranch: "main",
      baseSha: "a".repeat(40),
      commitSha: "b".repeat(40),
      closedAt,
    });
    await t.db.insert(fixPrs).values([
      pr(1, "merged", new Date("2026-12-21T10:00:00Z")),
      pr(2, "merged", new Date("2026-10-01T10:00:00Z")),
      pr(3, "closed", new Date("2026-12-20T10:00:00Z")),
      pr(4, "open", null),
    ]);
    expect(await countMergedFixPrs([p!.id], start, end)).toBe(1);
    const report = await buildReport({ userId: user.id, clientId: null, period: reportPeriod(TODAY), today: TODAY });
    expect(report.fixesMerged).toBe(1);
  });
});
