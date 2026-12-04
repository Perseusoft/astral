import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs helper without type declarations
import { routesBlock } from "../set-route.mjs";

describe("wrangler routes (#154)", () => {
  const toml = readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8");

  it("wrangler.toml routes both download hosts and the admin panel", () => {
    for (const p of ["downloads.astrallab.dev/astral-releases/*", "downloads.perseusoft.tech/astral-releases/*", "admin.astrallab.dev"]) {
      expect(toml).toContain(`pattern = "${p}"`);
    }
    expect(toml).toContain('{ pattern = "admin.astrallab.dev", custom_domain = true }');
    expect(toml).not.toMatch(/pattern = "astrallab\.dev\//);
    expect(toml).toMatch(/\[observability\]\s+enabled = true/);
  });

  it("both stages cover both hosts", () => {
    for (const stage of ["narrow", "wide"]) {
      const block: string = routesBlock(stage);
      expect(block).toContain("downloads.astrallab.dev/astral-releases/");
      expect(block).toContain("downloads.perseusoft.tech/astral-releases/");
      expect(block).toContain('{ pattern = "admin.astrallab.dev", custom_domain = true }');
      expect(block).not.toMatch(/pattern = "astrallab\.dev\//);
    }
  });
});
