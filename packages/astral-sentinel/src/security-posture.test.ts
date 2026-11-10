import { describe, expect, test } from "bun:test";
import { postureWarnings } from "./security-posture.js";

describe("sentinel boot posture warnings", () => {
  test("is quiet outside production", () => {
    expect(postureWarnings({})).toEqual([]);
  });
  test("names each open setting in production", () => {
    const w = postureWarnings({ NODE_ENV: "production" });
    expect(w).toHaveLength(3);
    expect(w.join("\n")).toContain("SENTINEL_APP_KEYS is unset");
    expect(w.join("\n")).toContain("JWT_REQUIRE_ISS_AUD");
    expect(w.join("\n")).toContain("SENTINEL_STRICT_REGISTRATION");
  });
  test("is quiet when hardened", () => {
    expect(
      postureWarnings({
        NODE_ENV: "production",
        SENTINEL_APP_KEYS: `a:${"k".repeat(32)}`,
        SENTINEL_SIG_MODE: "required",
        JWT_REQUIRE_ISS_AUD: "true",
        SENTINEL_STRICT_REGISTRATION: "true",
      })
    ).toEqual([]);
  });
  test("warns for a weaker signature mode and for a malformed key", () => {
    const hardened = {
      NODE_ENV: "production",
      SENTINEL_APP_KEYS: `a:${"k".repeat(32)}`,
      JWT_REQUIRE_ISS_AUD: "true",
      SENTINEL_STRICT_REGISTRATION: "true",
    };
    expect(postureWarnings(hardened)).toEqual([]); // required is the default with a key
    expect(postureWarnings({ ...hardened, SENTINEL_SIG_MODE: "optional" }).join()).toContain("SENTINEL_SIG_MODE=optional");
    expect(postureWarnings({ ...hardened, SENTINEL_APP_KEYS: "short" }).join()).toContain("will not start");
  });
});
