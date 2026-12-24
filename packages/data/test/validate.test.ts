import { describe, expect, it } from "vitest";
import { events, validateEvents } from "../src/index.js";

describe("dataset", () => {
  it("is valid", () => {
    expect(validateEvents(events)).toEqual([]);
  });
});

describe("validateEvents: versions", () => {
  const base = events.find((e) => e.versions?.length)!;
  it("accepts versions on a model event", () => {
    expect(validateEvents([base])).toEqual([]);
  });
  it("rejects empty or blank versions, and versions on other kinds", () => {
    expect(validateEvents([{ ...base, versions: [] }])).toEqual([`event ${base.id}: versions must not be empty`]);
    expect(validateEvents([{ ...base, versions: [" 2024-05-13"] }])).toEqual([`event ${base.id}: bad version " 2024-05-13"`]);
    expect(validateEvents([{ ...base, kind: "price-change", versions: ["1"] }])).toEqual([`event ${base.id}: versions only belong on model-retirement events`]);
  });
});

describe("validateEvents: endpoints and detect rules", () => {
  const base = events.find((e) => e.id === "val-town-2027-01-10-shutdown")!;
  const id = base.id;
  it("accepts paths, hosts and hosts with a path, with or without https://", () => {
    expect(validateEvents([{ ...base, endpoints: ["/v1/audio/translations", "api.val.town", "https://www.googleapis.com/customsearch/v1"] }])).toEqual([]);
  });
  it("rejects an endpoint that is neither a path nor a host", () => {
    expect(validateEvents([{ ...base, endpoints: ["val town"] }])).toEqual([`event ${id}: endpoint "val town" must start with / or be host[/path]`]);
  });
  it("needs files or pattern, a pattern that compiles and cannot match nothing, and a real label", () => {
    expect(validateEvents([{ ...base, detect: [{ files: "railway.json" }, { pattern: "heroku-22", label: "the stack" }] }])).toEqual([]);
    expect(validateEvents([{ ...base, detect: [] }])).toEqual([`event ${id}: detect must be a non-empty list`]);
    expect(validateEvents([{ ...base, detect: [{ label: "x" }] }])).toEqual([`event ${id}: each detect rule needs files or pattern`]);
    expect(validateEvents([{ ...base, detect: [{ pattern: "(" }] }])).toEqual([`event ${id}: detect pattern does not compile: (`]);
    expect(validateEvents([{ ...base, detect: [{ pattern: "a*" }] }])).toEqual([`event ${id}: detect pattern must not match the empty string`]);
    expect(validateEvents([{ ...base, detect: [{ files: "x", label: " " }] }])).toEqual([`event ${id}: detect label must not be empty`]);
  });
  it("accepts severity \"changes\" on a rule and nothing else", () => {
    expect(validateEvents([{ ...base, detect: [{ files: "x", severity: "changes" }] }])).toEqual([]);
    const bad = { files: "x", severity: "breaks" } as unknown as { files: string; severity: "changes" };
    expect(validateEvents([{ ...base, detect: [bad] }])).toEqual([`event ${id}: detect severity must be "changes" or left out`]);
  });
});

describe("detect rules in the dataset", () => {
  const rule = (eventId: string, i = 0) => {
    const e = events.find((x) => x.id === eventId);
    const r = e?.detect?.[i];
    if (!r?.pattern) throw new Error(`no pattern rule ${i} on ${eventId}`);
    return new RegExp(r.pattern, "gm");
  };
  it("finds the ubuntu-22.04 runner in the forms workflows use, and not 24.04", () => {
    const re = rule("github-2027-04-17-ubuntu-22-04-retired");
    for (const yes of ["    runs-on: ubuntu-22.04", "runs-on: 'ubuntu-22.04'", 'runs-on: ["ubuntu-22.04"]', "runs-on: ubuntu-22.04-arm"]) {
      expect(new RegExp(re.source, "gm").test(yes), yes).toBe(true);
    }
    for (const no of ["runs-on: ubuntu-24.04", "runs-on: ubuntu-latest", "# ubuntu-22.04 is old"]) expect(new RegExp(re.source, "gm").test(no), no).toBe(false);
  });
  it("finds Lambda runtimes from AWS's lists, and not provided.al2023 or nodejs24.x", () => {
    const update = rule("aws-2027-08-31-lambda-block-update");
    const samUpdate = rule("aws-2027-08-31-lambda-block-update", 1);
    expect(new RegExp(update.source, "gm").test("provider:\n  runtime: nodejs18.x\n")).toBe(true);
    expect(new RegExp(samUpdate.source, "gm").test("      Runtime: python3.9\n")).toBe(true);
    expect(new RegExp(samUpdate.source, "gm").test("      Runtime: go1.x\n")).toBe(true);
    for (const no of ["  runtime: provided.al2023", "  runtime: nodejs24.x", "  runtime: python3.12", "  runtime: java21"]) {
      expect(new RegExp(update.source, "gm").test(no), no).toBe(false);
    }
    const create = rule("aws-2027-07-29-lambda-block-create");
    expect(new RegExp(create.source, "gm").test("  runtime: nodejs22.x")).toBe(true);
    expect(new RegExp(create.source, "gm").test("  runtime: go1.x")).toBe(false);
  });
  it("finds Python 3.10 and the heroku-22 stack", () => {
    expect(new RegExp(rule("heroku-2027-01-06-python-3-10").source, "gm").test("python-3.10.14\n")).toBe(true);
    expect(new RegExp(rule("heroku-2027-01-06-python-3-10").source, "gm").test("python-3.11.9\n")).toBe(false);
    expect(new RegExp(rule("heroku-2027-02-01-heroku-22-build-errors").source, "gm").test('{ "stack": "heroku-22" }')).toBe(true);
  });
});

describe("validateEvents: redirect", () => {
  // A model whose calls the vendor answers with another model from the date (Google's Gemini API does this).
  const base = events.find((e) => e.id === "google-2026-12-15-gemini-4-argon")!;
  const id = base.id;
  type Loose = Record<string, unknown>;
  const withRedirect = (redirect: unknown, extra: Loose = {}) => ({ ...base, ...extra, redirect }) as unknown as typeof base;

  it("accepts a redirect with a target and true or false flags on a model event", () => {
    expect(validateEvents([withRedirect({ to: "gemini-4-carbon", billedAsTarget: true, newProjectsFail: true })])).toEqual([]);
    expect(validateEvents([withRedirect({ to: "gemini-4-carbon", billedAsTarget: false })])).toEqual([]);
    // With no `to`, core falls back to the first replacement.
    expect(validateEvents([withRedirect({})])).toEqual([]);
  });

  it("rejects a redirect on any kind other than model-retirement", () => {
    const val = events.find((e) => e.id === "val-town-2027-01-10-shutdown")!;
    const bad = { ...val, redirect: { to: "x" } } as unknown as typeof val;
    expect(validateEvents([bad])).toEqual([`event ${val.id}: redirect only belongs on model-retirement events`]);
  });

  it("rejects a redirect that is not an object", () => {
    for (const r of [true, null, "gemini-4-carbon", ["gemini-4-carbon"]]) {
      expect(validateEvents([withRedirect(r)]), JSON.stringify(r)).toEqual([`event ${id}: redirect must be an object`]);
    }
  });

  it("needs `to` to be a non-empty model ID with no spaces around it, and not one of the event's own models", () => {
    for (const to of ["", "  ", " gemini-4-carbon", 7]) {
      expect(validateEvents([withRedirect({ to })]), JSON.stringify(to)).toEqual([`event ${id}: redirect.to must be a non-empty model ID`]);
    }
    expect(validateEvents([withRedirect({ to: "gemini-4-argon" })])).toEqual([`event ${id}: redirect.to must not be a model this event retires`]);
  });

  it("needs a target: `to` or a first replacement", () => {
    expect(validateEvents([withRedirect({}, { replacements: undefined })])).toEqual([`event ${id}: redirect needs to or a replacement`]);
  });

  it("takes only true or false for billedAsTarget and newProjectsFail", () => {
    expect(validateEvents([withRedirect({ to: "gemini-4-carbon", billedAsTarget: "yes" })])).toEqual([`event ${id}: redirect.billedAsTarget must be true or false`]);
    expect(validateEvents([withRedirect({ to: "gemini-4-carbon", newProjectsFail: 1 })])).toEqual([`event ${id}: redirect.newProjectsFail must be true or false`]);
  });
});

describe("dataset: redirect events", () => {
  it("are only the Gemini API models Google's deprecations page says it reroutes", () => {
    const ids = events.filter((e) => (e as { redirect?: unknown }).redirect !== undefined).map((e) => e.id).sort();
    expect(ids).toEqual([
      "google-2026-11-06-gemini-embedding-2-preview",
      "google-2026-12-01-gemini-2.5-flash",
      "google-2026-12-01-gemini-2.5-pro",
      "google-2026-12-10-gemini-omni-1.1-flash",
      "google-2026-12-15-gemini-4-argon",
    ]);
  });
});
