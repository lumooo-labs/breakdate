import { describe, expect, it } from "vitest";
import { END, START, datasetRows, formatDay, renderDataset, replaceBlock } from "./readme-dataset.mjs";

const ev = (provider, kind, confidence = "official") => ({ provider, kind, confidence });

function sample() {
  const list = [];
  for (let i = 0; i < 12; i++) list.push(ev("openai", "model-retirement"));
  for (let i = 0; i < 10; i++) list.push(ev("azure-openai", "model-retirement", i < 2 ? "tracker" : "official"));
  list.push(ev("acme-ai", "model-retirement", "tracker"));
  list.push(ev("heroku", "endpoint-retirement"), ev("heroku", "service-shutdown"), ev("val-town", "service-shutdown"));
  return list;
}

describe("formatDay", () => {
  it("writes day, short month and year", () => {
    expect(formatDay("2026-12-22")).toBe("22 Dec 2026");
    expect(formatDay("2027-01-06")).toBe("6 Jan 2027");
    expect(() => formatDay("22/12/2026")).toThrow();
  });
});

describe("datasetRows", () => {
  it("gives big AI providers their own rows and groups the rest", () => {
    const rows = datasetRows(sample());
    expect(rows.map((r) => [r.label, r.total, r.official, r.tracker])).toEqual([
      ["OpenAI", 12, 12, 0],
      ["Azure OpenAI", 10, 8, 2],
      ["Other AI providers: acme-ai", 1, 0, 1],
      ["Developer services (2 providers): shutdowns, endpoint retirements, price changes", 3, 3, 0],
      ["**Total**", 26, 23, 3],
    ]);
  });
});

describe("renderDataset", () => {
  it("wraps the table in the markers with the as-of date and totals", () => {
    const block = renderDataset(sample(), "2026-12-22");
    expect(block.startsWith(START)).toBe(true);
    expect(block.endsWith(END)).toBe(true);
    expect(block).toContain("Data as of 22 Dec 2026: 26 dated events from 5 providers. 23 official, 3 reported.");
    expect(block).toContain("| **Total** | **26** | **23** | **3** |");
  });
});

describe("replaceBlock", () => {
  it("replaces only the text between the markers", () => {
    const readme = `# Title\n\n${START}\nold\n${END}\n\nAfter.\n`;
    expect(replaceBlock(readme, `${START}\nnew\n${END}`)).toBe(`# Title\n\n${START}\nnew\n${END}\n\nAfter.\n`);
  });

  it("refuses a README without markers", () => {
    expect(() => replaceBlock("# Title\n", "x")).toThrow(/markers/);
  });
});
