/**
 * Lazy singleton Chromium browser for Playwright-based content extraction.
 * Used as fallback when direct fetch gets 403/blocked by sites like Forbes.
 */

import { chromium, type Browser } from "playwright";

let _browser: Browser | null = null;
let _launching: Promise<Browser> | null = null;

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
  const browser = await getBrowser();
  const context = await browser.newContext({
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    viewport: { width: 1280, height: 900 },
    locale: "en-US",
  });

  const page = await context.newPage();
  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: timeoutMs });
    await page.waitForTimeout(2000);
    return await page.content();
  } finally {
    await page.close();
    await context.close();
  }
}

process.on("exit", () => {
  _browser?.close().catch(() => {});
});
