import { describe, expect, test } from "bun:test";
import { checkIssAud } from "./claims.js";

describe("checkIssAud", () => {
  test("legacy token without iss/aud is accepted when not required", () => {
    expect(checkIssAud({}, false)).toBe(true);
  });
  test("legacy token is rejected when required", () => {
    expect(checkIssAud({}, true)).toBe(false);
  });
  test("matching claims pass", () => {
    expect(checkIssAud({ iss: "astral-sentinel", aud: "astral" }, true)).toBe(true);
    expect(checkIssAud({ iss: "astral-sentinel", aud: ["x", "astral"] }, true)).toBe(true);
  });
  test("mismatched claims are rejected even when not required", () => {
    expect(checkIssAud({ iss: "evil", aud: "astral" }, false)).toBe(false);
    expect(checkIssAud({ iss: "astral-sentinel", aud: "other" }, false)).toBe(false);
  });
});
