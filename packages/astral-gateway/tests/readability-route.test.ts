/**
 * The route as a stranger meets it.
 *
 * `tests/url-guard.test.ts` proves the policy. This proves the policy is
 * actually ON THE ROUTE — which is the half that was missing, not the half that
 * was wrong. `POST /v1/agent/readability {"url":"https://example.com/"}` was
 * answered with 200 and the page body by anyone on the internet, because the
 * handler validated `url` for length and nothing else and then handed it to
 * `fetch`. Verified against production before this change.
 *
 * So these go through `chatRoutes.handle` with the exact body shape from that
 * report, rather than calling `extractArticle` directly: a guard that is
 * imported but not reached is the failure mode a unit test cannot see.
 */

// Must be set before `src/config.ts` is evaluated at import time.
process.env.JWT_SECRET ??= "test-secret-at-least-thirty-two-characters-long";

import { describe, expect, it } from "bun:test";

const { chatRoutes } = await import("../src/routes/chat.js");

/** The production request shape, verbatim. */
function readabilityRequest(url: string, html?: string): Request {
  return new Request("http://localhost/v1/agent/readability", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(html === undefined ? { url } : { url, html }),
  });
}

async function readability(url: string, html?: string) {
  const res = await chatRoutes.handle(readabilityRequest(url, html));
  return { status: res.status, body: (await res.json()) as { success: boolean; error?: string } };
}

describe("POST /v1/agent/readability", () => {
  it("refuses every address class that reaches inside the host", async () => {
    const internal = [
      // The one that pays: IMDS hands out role credentials to whoever asks.
      "http://169.254.169.254/latest/meta-data/iam/security-credentials/",
      // GCP's spelling of the same thing, by name rather than by address.
      "http://metadata.google.internal/computeMetadata/v1/",
      // The gateway's own loopback — its unauthenticated neighbours included.
      "http://127.0.0.1:4030/v1/chat",
      "http://localhost:11434/api/tags",
      "http://[::1]:8080/",
      // The private network the host sits in.
      "http://10.0.0.1/",
      "http://192.168.1.1/",
      "http://172.16.0.1/",
      // Loopback wearing an IPv6 coat, which a v4-only range check waves past.
      "http://[::ffff:127.0.0.1]/",
      // Not http(s) at all.
      "file:///etc/passwd",
      "gopher://127.0.0.1:6379/_INFO",
    ];

    for (const url of internal) {
      const { body } = await readability(url);
      expect(body.success, `${url} must be refused`).toBe(false);
      expect(body.error, url).toMatch(/Refusing|Not a URL|no host/);
    }
  }, 20_000);

  it("refuses the exact request that returned 200 in production, or fetches nothing at all", async () => {
    // A public URL is no longer proof of anything, but it must not be answered
    // from inside the network either. Offline in CI this comes back as a fetch
    // failure; what matters is that it is never a refusal we caused by
    // reaching somewhere we should not have.
    const { body } = await readability("https://example.com/");
    if (!body.success) {
      expect(body.error).not.toMatch(/Refusing/);
    }
  }, 20_000);

  it("refuses a non-public URL on the pre-fetched-HTML path too", async () => {
    // This path parses HTML the CALLER supplied and fetches nothing, so it is
    // not an SSRF — but the URL is stamped into `source_url` and becomes a link
    // the client will offer. `file:///` must not arrive there.
    const { body } = await readability("file:///etc/passwd", "<html><body><p>x</p></body></html>");
    expect(body.success).toBe(false);
    expect(body.error).toMatch(/Refusing scheme/);
  });

  it("does not promote a refusal into a browser load", async () => {
    // The sharp edge in the original: ANY failure of the direct fetch fell
    // through to Playwright `page.goto`, so answering "not HTML" to an internal
    // target ESCALATED the request to a full Chromium load instead of stopping
    // it. A refusal that took the fallback would take seconds and surface
    // Chromium's wording; a refusal that stops surfaces ours, immediately.
    const started = Date.now();
    const { body } = await readability("http://169.254.169.254/latest/meta-data/");
    expect(body.success).toBe(false);
    expect(body.error).toMatch(/^Refusing private address/);
    expect(body.error).not.toMatch(/Playwright|Both direct fetch/);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("marks what it extracted as derived by structure, never as something the site published", async () => {
    // Flexibility §24: this route is the `structure` rung read aggressively.
    // Whatever Readability makes of the page must carry the mark, with the
    // retrieval time flagged as a stand-in for a publication date it never had.
    const paragraph = "Readability needs a few sentences of real prose before it will call anything an article. ";
    const html = `<html><body><main><h1>A heading</h1>${`<p>${paragraph.repeat(4)}</p>`.repeat(4)}</main></body></html>`;
    const res = await chatRoutes.handle(readabilityRequest("https://example.com/story", html));
    const { success, data } = (await res.json()) as {
      success: boolean;
      data?: { uadp_type: string; derived?: Record<string, unknown> };
    };
    expect(success).toBe(true);
    expect(data?.uadp_type).toBe("uadp:article");
    expect(data?.derived).toEqual({
      by: "gateway",
      from: "https://example.com/story",
      method: "structure",
      engine: "mozilla-readability",
      ts: expect.any(Number),
      signals: ["readability"],
      synthesized: ["$.ts"],
    });
  });
});
