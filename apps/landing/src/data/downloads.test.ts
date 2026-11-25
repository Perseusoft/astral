import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  ASTRAL_TEST_LATEST_BASE,
  ASTRAL_TEST_MANIFEST_URL,
  ASTRAL_TEST_PUBLISHED,
  DESKTOP_MANIFEST_URL,
  DOWNLOADS,
  desktopDownloads,
  toolDownloads,
  webInstallerUrl,
} from "./downloads";

const manifestExample = JSON.parse(
  readFileSync(
    fileURLToPath(new URL("../../../../.github/release-manifest.example.json", import.meta.url)),
    "utf8",
  ),
) as { assets: Record<string, string>; base_url: string };

// The shape release.yml's `upload-astral-test` publishes
// (scripts/ci/astral-test-manifest.sh writes it and checks it).
const astralTestExample = JSON.parse(
  readFileSync(
    fileURLToPath(new URL("../../../../.github/astral-test-manifest.example.json", import.meta.url)),
    "utf8",
  ),
) as {
  base_url: string;
  latest_url: string;
  assets: Record<string, { target: string; file: string; latest: string; sha256: string }>;
};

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

  it("points every astral-test row at its manifest and a stable-name asset it lists", () => {
    const rows = DOWNLOADS.filter((d) => d.id.startsWith("astral-test-"));
    expect(rows.map((d) => d.platform).sort()).toEqual(["linux-x64", "macos-arm64", "macos-x64", "windows-x64"]);
    expect(ASTRAL_TEST_MANIFEST_URL).toBe(`${astralTestExample.latest_url}.json`);
    expect(ASTRAL_TEST_LATEST_BASE).toBe(astralTestExample.latest_url);
    expect(astralTestExample.base_url.startsWith(ASTRAL_TEST_MANIFEST_URL.replace("/latest.json", "/"))).toBe(true);
    for (const d of rows) {
      expect(d.group, d.id).toBe("cli");
      expect(d.manifest?.url, d.id).toBe(ASTRAL_TEST_MANIFEST_URL);
      const asset = astralTestExample.assets[d.manifest?.assetKey ?? ""];
      expect(asset, d.id).toBeDefined();
      expect(d.manifest?.fileName, d.id).toBe(asset.latest);
      expect(asset.file.endsWith(`-${asset.target}${asset.latest.slice(`astral-test-${asset.target}`.length)}`), d.id).toBe(true);
      // Available exactly when its key is listed as published.
      expect(d.available, d.id).toBe(ASTRAL_TEST_PUBLISHED.includes(d.manifest?.assetKey as never));
      if (d.available) {
        expect(d.url, d.id).toBe(`${ASTRAL_TEST_LATEST_BASE}/${asset.latest}`);
      }
    }
  });

  it("only marks published the astral-test assets the manifest can list", () => {
    // windows_x64 is optional in the manifest (#34): a release without it must
    // leave the Windows row unavailable, so the list is a subset, never a flag
    // that turns all four rows on at once.
    for (const key of ASTRAL_TEST_PUBLISHED) {
      expect(Object.keys(astralTestExample.assets)).toContain(key);
    }
  });
});

describe("webInstallerUrl", () => {
  it("joins base and file and marks the download as coming from the website", () => {
    expect(webInstallerUrl("https://h/astral-releases/v1/", "/Astral_v1_linux.deb")).toBe(
      "https://h/astral-releases/v1/Astral_v1_linux.deb?src=web",
    );
  });

  it("keeps the manifest's asset names bare so the file name is still the last path segment", () => {
    for (const file of Object.values(manifestExample.assets)) {
      const url = new URL(webInstallerUrl(manifestExample.base_url, file));
      expect(url.pathname.endsWith(file)).toBe(true);
      expect(url.search).toBe("?src=web");
    }
  });
});
