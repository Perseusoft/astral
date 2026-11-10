import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { createDownloadClickHandler, trackDownload, type DownloadClick } from "./download-analytics";

/**
 * The seam between the GA snippet in `BaseLayout.astro` and this module.
 *
 * This file exists because of a bug that was invisible from either side alone.
 * The snippet used the canonical Google wording, `function gtag(){...}`, which is
 * global in a normal `<script>`. But Astro compiles an inline script carrying
 * `define:vars` into an IIFE — `(function(){ const gaId = "..."; ... })()` — so
 * the declaration was function-scoped and `window.gtag` was never set. gtag.js
 * does not define `window.gtag` either; it only reads `window.dataLayer`. Net
 * effect: `window.gtag` was undefined on every page, and any code outside that
 * one script was unable to send an event at all.
 *
 * So the assertion below is not style policing. Reverting to the function
 * declaration would silently stop every download event while leaving pageviews
 * working, which is the hardest kind of analytics failure to notice.
 */

const LAYOUT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../layouts/BaseLayout.astro",
);

/** The body of the `is:inline define:vars` GA script, verbatim from source. */
function gaSnippetSource(): string {
  const layout = readFileSync(LAYOUT, "utf8");
  const match = layout.match(
    /<script is:inline define:vars=\{\{ gaId \}\}>([\s\S]*?)<\/script>/,
  );
  expect(match, "GA inline script not found in BaseLayout.astro").toBeTruthy();
  return match![1];
}

/**
 * Run the snippet the way the browser will: wrapped in the IIFE Astro adds, with
 * `gaId` injected the way `define:vars` injects it, against a fresh fake window.
 */
function runSnippet(fakeWindow: Record<string, unknown>): void {
  const body = gaSnippetSource();
  // Mirrors Astro's output exactly: const prelude, whole body inside an IIFE.
  const compiled = `(function(){const gaId = "G-TEST";\n${body}\n})()`;
  // `window` and the bare global scope are the same object in a browser, so the
  // fake stands in for both.
  // The snippet defers loading gtag.js to the window `load` event.
  fakeWindow.addEventListener ??= () => {};
  const run = new Function("window", `with (window) { ${compiled} }`);
  run(fakeWindow);
}

const CLICK: DownloadClick = {
  platform: "linux_deb",
  platformLabel: "Linux · Debian/Ubuntu",
  version: "v0.1.5",
  versionSource: "manifest",
  assetSource: "manifest",
  fileName: "Astral_v0.1.5_linux.deb",
  linkLocation: "platform_list",
};

afterEach(() => {
  delete (globalThis as { gtag?: unknown }).gtag;
  delete (globalThis as { dataLayer?: unknown }).dataLayer;
});

describe("the GA snippet in BaseLayout.astro", () => {
  it("assigns gtag onto window, not into the IIFE's local scope", () => {
    const fake: Record<string, unknown> = {};
    runSnippet(fake);
    expect(typeof fake.gtag).toBe("function");
  });

  it("still initialises dataLayer and configures the property", () => {
    const fake: Record<string, unknown> = {};
    runSnippet(fake);
    const pushed = (fake.dataLayer as IArguments[]).map((args) => Array.from(args));
    expect(pushed[0]?.[0]).toBe("js");
    expect(pushed[1]?.[0]).toBe("config");
    expect(pushed[1]?.[1]).toBe("G-TEST");
  });

  it("keeps anonymize_ip on the config call", () => {
    const fake: Record<string, unknown> = {};
    runSnippet(fake);
    const config = Array.from((fake.dataLayer as IArguments[])[1]!);
    expect(config[2]).toMatchObject({ anonymize_ip: true });
  });

  it("does not clobber an existing dataLayer", () => {
    const fake: Record<string, unknown> = { dataLayer: ["pre-existing"] };
    runSnippet(fake);
    expect((fake.dataLayer as unknown[])[0]).toBe("pre-existing");
  });
});

describe("snippet + trackDownload, end to end", () => {
  it("lands the download event in dataLayer in gtag's own format", () => {
    const fake: Record<string, unknown> = {};
    runSnippet(fake);
    // Publish the snippet's gtag the way the real page does, then send.
    (globalThis as { gtag?: unknown }).gtag = fake.gtag;

    expect(trackDownload(CLICK)).toBe(true);

    const pushed = (fake.dataLayer as IArguments[]).map((args) => Array.from(args));
    const event = pushed.find((args) => args[0] === "event");
    expect(event?.[1]).toBe("astral_download");
    expect(event?.[2]).toEqual({
      platform: "linux_deb",
      platform_label: "Linux · Debian/Ubuntu",
      release_version: "v0.1.5",
      version_source: "manifest",
      asset_source: "manifest",
      file_name: "Astral_v0.1.5_linux.deb",
      file_extension: "deb",
      link_location: "platform_list",
    });
  });

  /**
   * The ad-blocker case, end to end. A blocker that strips googletagmanager.com
   * leaves the inline snippet running, so gtag exists and pushes into a dataLayer
   * nothing ever drains — harmless. A blocker aggressive enough to strip the
   * inline script too leaves nothing at all. Both must be clicks that download.
   */
  it("still downloads when the whole snippet never ran", () => {
    expect((globalThis as { gtag?: unknown }).gtag).toBeUndefined();
    const target = new EventTarget();
    target.addEventListener("click", createDownloadClickHandler(() => CLICK));
    const event = new Event("click", { cancelable: true });
    expect(target.dispatchEvent(event)).toBe(true);
    expect(event.defaultPrevented).toBe(false);
  });
});
