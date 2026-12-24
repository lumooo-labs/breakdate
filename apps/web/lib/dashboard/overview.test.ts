import type { ScanResult } from "@breakdate/core";
import { describe, expect, it } from "vitest";
import { clients, fixPrs, scans, type Project, type Scan } from "@/lib/db/schema";
import { useTestDb } from "@/test/helpers/db";
import { buildFunnel, shiftDay } from "./admin";
import { earliestAcross, getProjectDetail, groupByClient, listProjectRows, projectState, projectsUsed, type ProjectRow } from "./overview";
import { makeProject, makeUser } from "./testing/fixtures";

const t = useTestDb();
const NOW = new Date("2026-12-22T12:00:00Z");

function scan(values: Partial<Scan>): Scan {
  return {
    id: "s",
    projectId: "p",
    repoFullName: "a/b",
    commitSha: null,
    status: "done",
    filesScanned: 1,
    earliestDate: null,
    breakingCount: 0,
    fixableCount: 0,
    result: { findings: [], filesScanned: 1, filesSkipped: 0, byEvent: {} },
    dataAsOf: null,
    error: null,
    createdAt: new Date("2026-12-22T11:00:00Z"),
    ...values,
  };
}
const proj = (v: Partial<Project> = {}) => ({ installationId: 77, private: false, ...v });

describe("projectState", () => {
  it("covers every state", () => {
    expect(projectState(proj(), null, null, NOW)).toBe("not-scanned");
    expect(projectState(proj(), scan({ status: "running", createdAt: new Date("2026-12-22T11:58:00Z") }), null, NOW)).toBe("scanning");
    expect(projectState(proj(), scan({ status: "error" }), null, NOW)).toBe("error");
    const breaking = scan({ breakingCount: 2 });
    expect(projectState(proj(), breaking, breaking, NOW)).toBe("breaks");
    const changes = scan({ result: { findings: [{}] } as unknown as ScanResult });
    expect(projectState(proj(), changes, changes, NOW)).toBe("changes");
    expect(projectState(proj(), scan({}), scan({}), NOW)).toBe("safe");
    expect(projectState(proj({ installationId: null, private: true }), scan({}), scan({}), NOW)).toBe("no-access");
    // A public repo without the app still shows its scan state.
    expect(projectState(proj({ installationId: null }), breaking, breaking, NOW)).toBe("breaks");
    // A private repo whose owner failed the last access check is paused; a public one still shows its scans.
    expect(projectState(proj({ private: true }), breaking, breaking, NOW, "no-access")).toBe("no-access");
    expect(projectState(proj({ private: true }), breaking, breaking, NOW, "signin-again")).toBe("no-access");
    expect(projectState(proj({ private: true }), breaking, breaking, NOW, "ok")).toBe("breaks");
    expect(projectState(proj(), breaking, breaking, NOW, "no-access")).toBe("breaks");
    // A scan stuck in "running" for over 10 minutes no longer counts as running.
    expect(projectState(proj(), scan({ status: "running", createdAt: new Date("2026-12-22T09:00:00Z") }), breaking, NOW)).toBe("breaks");
  });
});

describe("grouping", () => {
  const row = (name: string, client: string | null, earliest: string | null, eventId = "e"): ProjectRow =>
    ({
      project: { id: name, repoFullName: name, private: false } as Project,
      clientName: client,
      latest: null,
      lastDone: earliest ? scan({ earliestDate: earliest, result: { findings: [], filesScanned: 1, filesSkipped: 0, byEvent: {}, earliest: { date: earliest, daysLeft: 1, eventId } } }) : null,
      state: "breaks",
      openFixPrs: 0,
      access: null,
    }) as ProjectRow;

  it("groups by client A to Z, no client last, earliest break first inside a group", () => {
    const groups = groupByClient([row("z/1", "Beta", "2027-03-01"), row("a/1", null, null), row("b/1", "Alpha", null), row("c/1", "Beta", "2027-01-14")]);
    expect(groups.map((g) => [g.clientName, g.rows.map((r) => r.project.repoFullName)])).toEqual([
      ["Alpha", ["b/1"]],
      ["Beta", ["c/1", "z/1"]],
      [null, ["a/1"]],
    ]);
  });

  it("finds the earliest date across projects and counts them", () => {
    expect(earliestAcross([row("a", null, "2027-02-01"), row("b", null, "2027-01-14", "x"), row("c", null, "2027-01-14", "x")])).toEqual({ date: "2027-01-14", eventIds: ["x"], projects: 2 });
    expect(earliestAcross([row("b", null, "2027-01-14", "x"), row("c", null, "2027-01-14", "y")])).toEqual({ date: "2027-01-14", eventIds: ["x", "y"], projects: 2 });
    expect(earliestAcross([row("a", null, null)])).toBeNull();
  });

  it("counts projects against the plan the way billing does", () => {
    const rows = [{ project: { private: true } as Project }, { project: { private: false } as Project }];
    expect(projectsUsed(rows, { privateRepos: false })).toBe(1);
    expect(projectsUsed(rows, { privateRepos: true })).toBe(2);
  });
});

describe("queries are scoped to the user", () => {
  it("lists only the user's projects, with their own client names and newest scans", async () => {
    const a = await makeUser(t.db, "alice");
    const b = await makeUser(t.db, "bob");
    const [ca] = await t.db.insert(clients).values({ userId: a.id, name: "Acme" }).returning();
    const pa = await makeProject(t.db, { userId: a.id, repoFullName: "alice/app", clientId: ca!.id, installationId: null });
    const pb = await makeProject(t.db, { userId: b.id, repoFullName: "bob/app", installationId: null });
    await t.db.insert(scans).values([
      { projectId: pa.id, repoFullName: "alice/app", status: "done", breakingCount: 3, createdAt: new Date("2026-12-20T00:00:00Z") },
      { projectId: pa.id, repoFullName: "alice/app", status: "error", error: "x", createdAt: new Date("2026-12-21T00:00:00Z") },
      { projectId: pb.id, repoFullName: "bob/app", status: "done", createdAt: new Date("2026-12-21T00:00:00Z") },
    ]);
    await t.db.insert(fixPrs).values({ projectId: pa.id, repoId: 1, repoFullName: "alice/app", number: 3, url: "u", branch: "breakdate/fix-a", baseBranch: "main", baseSha: "a".repeat(40), commitSha: "b".repeat(40) });

    const rows = await listProjectRows(a.id, NOW);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ clientName: "Acme", state: "error", openFixPrs: 1 });
    expect(rows[0]!.latest!.status).toBe("error");
    expect(rows[0]!.lastDone!.breakingCount).toBe(3);

    expect(await getProjectDetail(a.id, pb.id)).toBeNull();
    expect((await getProjectDetail(a.id, pa.id))!.fixPrs).toHaveLength(1);
  });
});

describe("admin funnel", () => {
  it("builds 30 days, newest first, with zeros for quiet days and totals", () => {
    const { rows, totals } = buildFunnel(
      [
        { day: "2026-12-22", event: "check_run", count: 4 },
        { day: "2026-12-22", event: "check_cached", count: 1 },
        { day: "2026-12-20", event: "signup", count: 2 },
        { day: "2026-11-01", event: "signup", count: 9 },
        { day: "2026-12-21", event: "something_else", count: 7 },
      ],
      "2026-12-22",
      30,
    );
    expect(rows).toHaveLength(30);
    expect(rows[0]).toMatchObject({ day: "2026-12-22", values: { checks: 5, signups: 0 } });
    expect(rows[2]).toMatchObject({ day: "2026-12-20", values: { signups: 2 } });
    expect(rows[29]!.day).toBe("2026-11-23");
    expect(totals).toMatchObject({ checks: 5, signups: 2, badges: 0 });
    expect(shiftDay("2027-01-01", -1)).toBe("2026-12-31");
  });
});
