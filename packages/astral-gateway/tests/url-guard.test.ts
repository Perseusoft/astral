import { afterEach, describe, expect, it } from "bun:test";
import {
  BlockedUrlError,
  assertAddressesPublic,
  assertPublicHttpUrl,
  assertUrlShape,
  isPublicIp,
  readCapped,
  safeFetch,
} from "../src/agent/url-guard.js";
import { fetchWithBrowser } from "../src/agent/browser-pool.js";

/**
 * The gateway can reach what its callers cannot.
 *
 * `/v1/agent/readability` took a URL from an unauthenticated body and fetched
 * it — loopback, the LAN around the host, `169.254.169.254` — and when the
 * direct fetch failed it handed the same URL to headless Chromium, which is a
 * bigger capability, not a smaller one. These tests are about the four ways the
 * fix could still be hollow: a range spelled unusually, a name that resolves
 * inward, a redirect that lands where the first URL could not, and a browser
 * path that trusts the fetch path to have screened something it never saw.
 */

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("address ranges", () => {
  it("refuses every private and special-use IPv4 range", () => {
    for (const ip of [
      "127.0.0.1",
      "127.1.2.3",
      "0.0.0.0",
      "0.1.2.3",
      "10.0.0.1",
      "172.16.0.1",
      "172.31.255.255",
      "192.168.1.1",
      // The one that matters most: AWS/Azure/DO instance credentials.
      "169.254.169.254",
      "100.64.0.1",
      "192.0.0.1",
      "192.0.2.5",
      "198.51.100.5",
      "203.0.113.5",
      "198.18.0.1",
      "224.0.0.1",
      "240.0.0.1",
      "255.255.255.255",
    ]) {
      expect(isPublicIp(ip), `${ip} must be refused`).toBe(false);
    }
  });

  it("allows ordinary public IPv4", () => {
    for (const ip of ["93.184.216.34", "8.8.8.8", "1.1.1.1", "172.32.0.1", "100.128.0.1"]) {
      expect(isPublicIp(ip), `${ip} must be allowed`).toBe(true);
    }
  });

  it("refuses the IPv6 spellings of the same addresses", () => {
    for (const ip of [
      "::1",
      "::",
      "::ffff:127.0.0.1",
      // Same address, written the way a URL parser normalises it.
      "::ffff:7f00:1",
      "::ffff:169.254.169.254",
      "fc00::1",
      "fd12:3456::1",
      "fe80::1",
      "ff02::1",
      // NAT64 wrapper around the metadata endpoint.
      "64:ff9b::a9fe:a9fe",
    ]) {
      expect(isPublicIp(ip), `${ip} must be refused`).toBe(false);
    }
  });

  it("allows ordinary public IPv6", () => {
    expect(isPublicIp("2606:4700:4700::1111")).toBe(true);
    expect(isPublicIp("[2606:4700:4700::1111]")).toBe(true);
  });

  it("refuses an address it cannot parse rather than shrugging", () => {
    // "We could not classify it" must never mean "go ahead".
    for (const junk of ["", "not-an-ip", "1.2.3", "1.2.3.4.5", "::ffff:999.1.1.1", "gggg::1"]) {
      expect(isPublicIp(junk)).toBe(false);
    }
  });
});

describe("URL shape", () => {
  it("refuses schemes that are not http(s)", () => {
    // `file:` and `about:` never reach the network stack this policy guards,
    // which is exactly why they must not reach `page.goto` either.
    for (const url of ["file:///etc/passwd", "about:blank", "data:text/html,<b>x", "ftp://x.example/"]) {
      expect(() => assertUrlShape(url)).toThrow(BlockedUrlError);
    }
  });

  it("refuses local names, including the trailing-dot form", () => {
    for (const url of [
      "http://localhost/",
      "http://localhost./",
      "http://LOCALHOST/",
      "http://api.localhost/",
      "http://printer.local/",
      "http://metadata.google.internal/computeMetadata/v1/",
    ]) {
      expect(() => assertUrlShape(url), url).toThrow(BlockedUrlError);
    }
  });

  it("refuses the obfuscated spellings a URL parser normalises", () => {
    // Every one of these is 127.0.0.1 by the time the parser is done with it,
    // which is why the check runs on the parsed hostname and not on the string
    // the caller sent.
    for (const url of ["http://2130706433/", "http://0177.0.0.1/", "http://127.1/", "http://[::1]/"]) {
      expect(() => assertUrlShape(url), url).toThrow(BlockedUrlError);
    }
  });

  it("lets an ordinary public URL through", () => {
    expect(assertUrlShape("https://example.com/a?b=c").hostname).toBe("example.com");
  });
});

describe("name resolution", () => {
  // The reason resolution is checked at all: `metadata.google.internal` is
  // caught by name, but `pwn.attacker.example` with an A record of
  // 169.254.169.254 is an ordinary hostname, and only its addresses give it
  // away. The rule is tested without a resolver so it is not a test about
  // whichever DNS the machine running it happens to have.
  it("refuses a name whose records point inside", () => {
    expect(() => assertAddressesPublic("pwn.attacker.example", ["169.254.169.254"])).toThrow(
      BlockedUrlError
    );
    expect(() => assertAddressesPublic("pwn.attacker.example", ["::ffff:127.0.0.1"])).toThrow(
      BlockedUrlError
    );
  });

  it("refuses a name with one bad record among good ones", () => {
    // A round-robin that answers a public address first would otherwise pass a
    // check and fail the user on the next request.
    expect(() => assertAddressesPublic("mixed.example", ["93.184.216.34", "10.0.0.5"])).toThrow(
      BlockedUrlError
    );
  });

  it("refuses a name with no records rather than proceeding", () => {
    expect(() => assertAddressesPublic("void.example", [])).toThrow(BlockedUrlError);
  });

  it("allows a name that resolves entirely to public addresses", () => {
    expect(() =>
      assertAddressesPublic("example.com", ["93.184.216.34", "2606:2800:220:1:248:1893:25c8:1946"])
    ).not.toThrow();
  });

  it("refuses a host that does not resolve at all", async () => {
    await expect(assertPublicHttpUrl("http://no-such-host.invalid/")).rejects.toThrow(
      BlockedUrlError
    );
  });
});

describe("redirects", () => {
  /** A fetch that answers one canned redirect, then 200. */
  function stubFetch(locations: string[]) {
    const seen: string[] = [];
    globalThis.fetch = (async (input: any, init?: any) => {
      const url = typeof input === "string" ? input : input.toString();
      seen.push(url);
      expect(init?.redirect, "safeFetch must not let the runtime follow hops").toBe("manual");
      const next = locations.shift();
      if (next) {
        return new Response(null, { status: 302, headers: { location: next } });
      }
      return new Response("<html></html>", { status: 200, headers: { "content-type": "text/html" } });
    }) as typeof fetch;
    return seen;
  }

  it("re-checks every hop, not only the URL the caller sent", async () => {
    // The classic way this bug survives its own fix: example.com passes, and
    // then answers `302 Location: http://169.254.169.254/`.
    stubFetch(["http://169.254.169.254/latest/meta-data/"]);
    await expect(safeFetch("https://example.com/")).rejects.toThrow(BlockedUrlError);
  });

  it("refuses a hop that changes scheme", async () => {
    stubFetch(["file:///etc/passwd"]);
    await expect(safeFetch("https://example.com/")).rejects.toThrow(BlockedUrlError);
  });

  it("follows a public hop and returns the final response", async () => {
    const seen = stubFetch(["https://www.example.com/article"]);
    const res = await safeFetch("https://example.com/");
    expect(res.status).toBe(200);
    expect(seen).toEqual(["https://example.com/", "https://www.example.com/article"]);
  });

  it("stops a redirect loop instead of following it forever", async () => {
    globalThis.fetch = (async () =>
      new Response(null, { status: 302, headers: { location: "https://example.com/loop" } })) as typeof fetch;
    await expect(safeFetch("https://example.com/")).rejects.toThrow(/Too many redirects/);
  });
});

describe("the browser path", () => {
  it("refuses on its own terms, before Chromium is launched", async () => {
    // It must not rely on the direct fetch having screened the URL: the
    // fallback exists precisely for the cases where the direct fetch did not
    // complete, and a non-HTML internal target is what PROMOTED a request to
    // this path in the first place.
    for (const url of [
      "file:///etc/passwd",
      "http://169.254.169.254/latest/meta-data/",
      "http://127.0.0.1:11434/",
      "http://localhost/admin",
    ]) {
      await expect(fetchWithBrowser(url), url).rejects.toThrow(BlockedUrlError);
    }
  }, 10_000);
});

describe("response size", () => {
  it("stops reading a body that passes the cap", async () => {
    const chunk = new Uint8Array(1024);
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(chunk);
      },
    });
    await expect(readCapped(new Response(body), 4096)).rejects.toThrow(/Too large/);
  });

  it("refuses an over-declared content-length without reading anything", async () => {
    const res = new Response("small", { headers: { "content-length": String(50 * 1024 * 1024) } });
    await expect(readCapped(res, 5 * 1024 * 1024)).rejects.toThrow(/Too large/);
  });

  it("returns a body that fits", async () => {
    expect(await readCapped(new Response("<html>ok</html>"), 4096)).toBe("<html>ok</html>");
  });
});
