import { describe, expect, it } from "vitest";
import { fill, ink, tint } from "./tone";

describe("tone helpers", () => {
  it("references theme tokens instead of colour values", () => {
    expect(fill("accent")).toBe("var(--accent)");
    expect(ink("horizon")).toBe("var(--horizon-ink)");
    expect(tint("tangerine", 25)).toBe("color-mix(in srgb, var(--tangerine) 25%, transparent)");
  });
});
