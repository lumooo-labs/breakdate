// The legal draft banner: shown while LEGAL_ENTITY_NAME or LEGAL_COUNTRY is missing, gone once both are set.
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { DraftNotice } from "./DraftNotice";

const TITLE = "Draft. The company name and country are not filled in yet.";

function setLegal(entity?: string, country?: string) {
  if (entity === undefined) delete process.env.LEGAL_ENTITY_NAME;
  else process.env.LEGAL_ENTITY_NAME = entity;
  if (country === undefined) delete process.env.LEGAL_COUNTRY;
  else process.env.LEGAL_COUNTRY = country;
}

afterEach(() => setLegal());

describe("DraftNotice", () => {
  it("says the company name and country are missing while either one is", () => {
    for (const [entity, country] of [
      [undefined, undefined],
      ["Acme Test Co", undefined],
      [undefined, "Testland"],
      ["   ", "Testland"],
    ] as const) {
      setLegal(entity, country);
      const m = renderToStaticMarkup(<DraftNotice />);
      expect(m).toContain(TITLE);
      expect(m).not.toContain("lawyer");
      expect(m).not.toMatch(/[\u2013\u2014]/);
    }
  });

  it("keeps the page's own note under the title", () => {
    const m = renderToStaticMarkup(
      <DraftNotice>
        <p>Page note.</p>
      </DraftNotice>,
    );
    expect(m).toContain(TITLE);
    expect(m).toContain("<p>Page note.</p>");
  });

  it("renders nothing once both are set", () => {
    setLegal("Acme Test Co", "Testland");
    expect(renderToStaticMarkup(<DraftNotice />)).toBe("");
  });
});
