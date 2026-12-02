import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs helper without type declarations
import { routesBlock } from "../set-route.mjs";

describe("wrangler routes (#154)", () => {
  const toml = readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8");

  it("wrangler.toml routes both download hosts and the admin panel", () => {
    for (const p of ["downloads.astrallab.dev/astral-releases/*", "downloads.perseusoft.tech/astral-releases/*", "astrallab.dev/admin/*"]) {
      expect(toml).toContain(`pattern = "${p}"`);
    }
  });

  it("both stages cover both hosts", () => {
    for (const stage of ["narrow", "wide"]) {
      const block: string = routesBlock(stage);
      expect(block).toContain("downloads.astrallab.dev/astral-releases/");
      expect(block).toContain("downloads.perseusoft.tech/astral-releases/");
      expect(block).toContain("astrallab.dev/admin/*");
    }
  });
});
