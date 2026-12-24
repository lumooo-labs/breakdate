import { describe, expect, it } from "vitest";
import { SUBSCRIBE_ERRORS, SUBSCRIBE_OK, subscribeErrorMessage } from "./messages";
import { CONFIRM_RESEND_MINUTES, CONFIRM_VALID_DAYS } from "./subscribe";

const DASHES = /[\u2012\u2013\u2014\u2015]/;

describe("sign-up messages", () => {
  it("match the numbers in the code", () => {
    expect(SUBSCRIBE_OK).toContain(`works for ${CONFIRM_VALID_DAYS} days`);
    expect(SUBSCRIBE_OK).toContain(`after ${CONFIRM_RESEND_MINUTES} minutes`);
  });

  it("are plain and known by code", () => {
    for (const m of [SUBSCRIBE_OK, ...Object.values(SUBSCRIBE_ERRORS)]) expect(m).not.toMatch(DASHES);
    expect(subscribeErrorMessage("busy")).toBe(SUBSCRIBE_ERRORS.busy);
    expect(subscribeErrorMessage("send-failed")).toBeUndefined();
    expect(subscribeErrorMessage("toString")).toBeUndefined();
  });
});
