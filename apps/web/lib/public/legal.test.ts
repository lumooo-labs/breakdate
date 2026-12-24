import { describe, expect, it } from "vitest";
import { LEGAL_NOT_SET, LEGAL_UPDATED, legalDetails, POLICY_SOURCE } from "./legal";

describe("legal details", () => {
  it("are null while either variable is missing or blank", () => {
    expect(legalDetails({})).toBeNull();
    expect(legalDetails({ LEGAL_ENTITY_NAME: "Acme Test Co" })).toBeNull();
    expect(legalDetails({ LEGAL_COUNTRY: "Testland" })).toBeNull();
    expect(legalDetails({ LEGAL_ENTITY_NAME: "   ", LEGAL_COUNTRY: "Testland" })).toBeNull();
    expect(legalDetails({ LEGAL_ENTITY_NAME: "Acme Test Co", LEGAL_COUNTRY: "" })).toBeNull();
  });

  it("are the trimmed values when both are set", () => {
    expect(legalDetails({ LEGAL_ENTITY_NAME: "  Acme Test Co ", LEGAL_COUNTRY: " Testland\t" })).toEqual({
      entity: "Acme Test Co",
      country: "Testland",
    });
  });

  it("treat an over-long or multi-line value as not set", () => {
    expect(legalDetails({ LEGAL_ENTITY_NAME: "A".repeat(201), LEGAL_COUNTRY: "Testland" })).toBeNull();
    expect(legalDetails({ LEGAL_ENTITY_NAME: "Acme\nTest Co", LEGAL_COUNTRY: "Testland" })).toBeNull();
    expect(legalDetails({ LEGAL_ENTITY_NAME: "A".repeat(200), LEGAL_COUNTRY: "Testland" })?.entity).toHaveLength(200);
  });

  it("read process.env by default", () => {
    const before = { ...process.env };
    try {
      process.env.LEGAL_ENTITY_NAME = "Acme Test Co";
      process.env.LEGAL_COUNTRY = "Testland";
      expect(legalDetails()).toEqual({ entity: "Acme Test Co", country: "Testland" });
      delete process.env.LEGAL_COUNTRY;
      expect(legalDetails()).toBeNull();
    } finally {
      for (const k of ["LEGAL_ENTITY_NAME", "LEGAL_COUNTRY"]) {
        if (before[k] === undefined) delete process.env[k];
        else process.env[k] = before[k];
      }
    }
  });

  it("name no company or country of their own", () => {
    expect(LEGAL_NOT_SET).toBe("Legal details not set yet.");
    expect(LEGAL_UPDATED).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("credit the open-licensed policy set the pages are adapted from", () => {
    expect(POLICY_SOURCE).toEqual({
      name: "Basecamp open-source policies",
      url: "https://github.com/basecamp/policies",
      licence: "CC BY 4.0",
      licenceUrl: "https://creativecommons.org/licenses/by/4.0/",
    });
  });
});
