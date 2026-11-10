/**
 * Lazy singleton Chromium browser for Playwright-based content extraction.
 * Used as fallback when direct fetch gets 403/blocked by sites like Forbes.
 *
 * This path carries its OWN destination policy rather than trusting the one
 * the direct fetch applied, and that is not belt-and-braces: the fallback runs
 * precisely because the direct fetch did not complete, so "it would have been
 * screened on the way in" is the one assumption that cannot be made here. A
 * browser is also a strictly bigger capability than a fetch — `page.goto`
 * renders whatever it gets, follows redirects inside Chromium where no
 * `Location` header is ever visible to us, and will happily read a `file:` URL.
 */

import { chromium, type Browser } from "playwright";
import { BlockedUrlError, assertPublicHttpUrl, assertUrlShape } from "./url-guard.js";

/**
 * GATEWAY_BROWSER_FALLBACK=false switches the headless-browser fallback off
 * entirely (default on). Read per call so it can be flipped in tests.
 */
export function browserFallbackEnabled(
  env: Record<string, string | undefined> = process.env
): boolean {
  return (env.GATEWAY_BROWSER_FALLBACK ?? "true").trim().toLowerCase() !== "false";
}

let _browser: Browser | null = null;
let _launching: Promise<Browser> | null = null;

/** Cap on the serialised DOM handed back, mirroring the direct fetch's cap. */
const MAX_CONTENT_CHARS = 5 * 1024 * 1024;

export async function getBrowser(): Promise<Browser> {
  if (_browser?.isConnected()) return _browser;

  if (_launching) return _launching;

  _launching = chromium.launch({
    headless: true,
    args: ["--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage"],
  });

  _browser = await _launching;
  _launching = null;

  _browser.on("disconnected", () => {
    _browser = null;
  });

  return _browser;
}

export async function fetchWithBrowser(
  url: string,
  timeoutMs = 15_000
): Promise<string> {
  if (!browserFallbackEnabled()) {
    throw new Error("Browser fallback is disabled");
  }

  // Before anything is launched. A refused URL must cost nothing, and must not
  // depend on a route handler firing.
  await assertPublicHttpUrl(url);

  const browser = await getBrowser();
  const context = await browser.newContext({
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    viewport: { width: 1280, height: 900 },
    locale: "en-US",
  });

  // Every request the page makes, including the ones Chromium generates itself
  // when it follows a redirect, is checked before it leaves with the FULL
  // policy (shape + every resolved address). Sub-resources are included: a page
  // that embeds `<img src="http://attacker-name/">` whose A record is internal
  // would otherwise reach the private network from inside this container, even
  // though its body never returns to the caller. To keep that affordable the
  // verdict is cached per host for the life of this context, so a page pays one
  // lookup per distinct host rather than one per image.
  const hostVerdicts = new Map<string, Promise<boolean>>();
  const hostAllowed = (target: string): Promise<boolean> => {
    let host: string;
    try {
      host = new URL(target).host;
    } catch {
      return Promise.resolve(false);
    }
    let verdict = hostVerdicts.get(host);
    if (!verdict) {
      verdict = assertPublicHttpUrl(target).then(
        () => true,
        () => false
      );
      hostVerdicts.set(host, verdict);
    }
    return verdict;
  };
  await context.route("**/*", async (route, request) => {
    const target = request.url();
    try {
      assertUrlShape(target);
      if (request.isNavigationRequest()) await assertPublicHttpUrl(target);
      else if (!(await hostAllowed(target))) throw new BlockedUrlError("Refusing sub-resource");
      await route.continue();
    } catch {
      await route.abort("blockedbyclient");
    }
  });

  const page = await context.newPage();
  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: timeoutMs });
    await page.waitForTimeout(2000);
    const content = await page.content();
    if (content.length > MAX_CONTENT_CHARS) {
      throw new Error(`Too large: over ${MAX_CONTENT_CHARS / 1024 / 1024} MB`);
    }
    return content;
  } catch (e) {
    if (e instanceof BlockedUrlError) throw e;
    // `blockedbyclient` surfaces as Chromium's ERR_BLOCKED_BY_CLIENT, and the
    // route handler above is the only thing in this context that produces it.
    // Re-raise it as the refusal it is, so the caller branches on policy rather
    // than reporting a flaky site and trying again.
    if (((e as Error)?.message ?? "").includes("ERR_BLOCKED_BY_CLIENT")) {
      throw new BlockedUrlError("Refusing a redirect into a non-public destination");
    }
    throw e;
  } finally {
    await page.close();
    await context.close();
  }
}

process.on("exit", () => {
  _browser?.close().catch(() => {});
});
