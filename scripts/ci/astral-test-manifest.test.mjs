/**
 * scripts/ci/astral-test-manifest.sh, run the way release.yml's
 * `upload-astral-test` runs it, on fake archives in a temp dir.
 *
 * Pins the rule from #34: macOS and Linux are required, Windows is optional
 * (left out of the manifest with a warning when its build leg failed), and a
 * Windows archive that IS there is checked like any other.
 *
 * Needs bash, jq and python3 (present on the CI runner and on macOS dev
 * machines); skipped where they are not.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, appendFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SCRIPT = fileURLToPath(new URL("./astral-test-manifest.sh", import.meta.url));
const VERSION = "v0.9.9";
const TARGETS = {
  macos_arm: "aarch64-apple-darwin.tar.gz",
  macos_intel: "x86_64-apple-darwin.tar.gz",
  linux_x64: "x86_64-unknown-linux-gnu.tar.gz",
  windows_x64: "x86_64-pc-windows-msvc.zip",
};

const hasTools = ["bash", "jq", "python3"].every(
  (t) => spawnSync(process.platform === "win32" ? "where" : "which", [t]).status === 0,
);

function dist(keys) {
  const dir = mkdtempSync(join(tmpdir(), "astral-test-manifest-"));
  for (const key of keys) {
    const name = `astral-test-${VERSION}-${TARGETS[key]}`;
    const leg = join(dir, "dist", `astral-test-${TARGETS[key]}`);
    mkdirSync(leg, { recursive: true });
    const bytes = `fake ${key}\n`;
    writeFileSync(join(leg, name), bytes);
    const sum = createHash("sha256").update(bytes).digest("hex");
    writeFileSync(join(leg, `${name}.sha256`), `${sum}  ${name}\n`);
  }
  return dir;
}

function run(dir) {
  return spawnSync("bash", [SCRIPT, VERSION, join(dir, "dist"), join(dir, "publish")], { encoding: "utf8" });
}

describe.skipIf(!hasTools)("astral-test-manifest.sh", () => {
  it("publishes all four platforms when all four were built", () => {
    const dir = dist(Object.keys(TARGETS));
    const r = run(dir);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    const doc = JSON.parse(readFileSync(join(dir, "publish", "latest.json"), "utf8"));
    expect(Object.keys(doc.assets).sort()).toEqual(Object.keys(TARGETS).sort());
    expect(doc.assets.windows_x64.latest).toBe("astral-test-x86_64-pc-windows-msvc.zip");
    const sums = readFileSync(join(dir, "publish", VERSION, "SHA256SUMS"), "utf8");
    expect(sums.trim().split("\n")).toHaveLength(4);
  });

  it("publishes without windows_x64, with a warning, when the Windows leg produced nothing", () => {
    const dir = dist(["macos_arm", "macos_intel", "linux_x64"]);
    const r = run(dir);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.stdout).toContain("::warning::");
    expect(r.stdout).toContain("windows_x64");
    const doc = JSON.parse(readFileSync(join(dir, "publish", "latest.json"), "utf8"));
    expect(Object.keys(doc.assets).sort()).toEqual(["linux_x64", "macos_arm", "macos_intel"]);
    const latest = readFileSync(join(dir, "publish", "latest", "SHA256SUMS"), "utf8");
    expect(latest).not.toContain("windows");
  });

  it("refuses to publish without a required platform", () => {
    const dir = dist(["macos_arm", "macos_intel", "windows_x64"]);
    const r = run(dir);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("x86_64-unknown-linux-gnu");
  });

  it("checks a Windows archive that is present like any other", () => {
    const dir = dist(Object.keys(TARGETS));
    appendFileSync(
      join(dir, "dist", `astral-test-${TARGETS.windows_x64}`, `astral-test-${VERSION}-${TARGETS.windows_x64}`),
      "tampered",
    );
    const r = run(dir);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("sha256");
  });
});

