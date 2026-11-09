import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DESKTOP_MANIFEST_URL, DOWNLOADS, desktopDownloads, toolDownloads } from "./downloads";

const manifestExample = JSON.parse(
  readFileSync(
    fileURLToPath(new URL("../../../../.github/release-manifest.example.json", import.meta.url)),
    "utf8",
  ),
) as { assets: Record<string, string>; base_url: string };

describe("downloads data", () => {
  it("has unique ids", () => {
    const ids = DOWNLOADS.map((d) => d.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("never gives an unavailable item a link", () => {
    for (const d of DOWNLOADS.filter((x) => !x.available)) {
      expect(d.url, d.id).toBeNull();
    }
  });

  it("gives every available item an https link", () => {
    for (const d of DOWNLOADS.filter((x) => x.available)) {
      expect(d.url, d.id).toMatch(/^https:\/\//);
    }
  });

  it("resolves desktop installers through the release manifest the pipeline publishes", () => {
    const desktop = desktopDownloads();
    expect(desktop.length).toBeGreaterThan(0);
    for (const d of desktop) {
      expect(d.url, d.id).toBe(DESKTOP_MANIFEST_URL);
      expect(d.assetKey, d.id).toBeDefined();
      expect(Object.keys(manifestExample.assets), d.id).toContain(d.assetKey);
      // The fallback filename must match what release.yml names the asset.
      const listed = manifestExample.assets[d.assetKey as string];
      expect(listed.endsWith(`_${d.fileSuffix}`), d.id).toBe(true);
    }
    expect(manifestExample.base_url.startsWith(DESKTOP_MANIFEST_URL.replace("/latest.json", ""))).toBe(true);
  });

  it("keeps tools out of the desktop list and vice versa", () => {
    expect(desktopDownloads().every((d) => d.group === "desktop")).toBe(true);
    expect(toolDownloads().every((d) => d.group !== "desktop")).toBe(true);
  });
});
