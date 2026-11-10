import { describe, expect, test } from "bun:test";
import { postureWarnings } from "./security-posture.js";

describe("sentinel boot posture warnings", () => {
  test("is quiet outside production", () => {
    expect(postureWarnings({})).toEqual([]);
  });
  test("names each open setting in production", () => {
    const w = postureWarnings({ NODE_ENV: "production" });
    expect(w).toHaveLength(2);
    expect(w.join("\n")).toContain("JWT_REQUIRE_ISS_AUD");
    expect(w.join("\n")).toContain("SENTINEL_STRICT_REGISTRATION");
  });
  test("is quiet when hardened", () => {
    expect(
      postureWarnings({
        NODE_ENV: "production",
        JWT_REQUIRE_ISS_AUD: "true",
        SENTINEL_STRICT_REGISTRATION: "true",
      })
    ).toEqual([]);
  });
});
