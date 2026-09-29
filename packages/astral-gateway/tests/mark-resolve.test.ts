/**
 * `POST /v1/mark/resolve` — the door for a transport that reads its own
 * manifests.
 *
 * `GET /v1/mark/:key` is a lookup whose store is only ever filled by THIS
 * gateway reading a manifest. The desktop reads `/.well-known/uadp.json` in
 * Rust, so no key was ever populated on its behalf: it held the declaration,
 * asked for a key that could not exist, got a 404 and drew the monogram
 * forever. Correct behaviour for a missing mark and the wrong answer for one
 * that exists.
 *
 * This route fixes that by fetching on a caller's ask, which is the shape of an
 * SSRF, so these tests are mostly about the ways it must NOT work:
 *
 *   1. the destination policy is `url-guard`'s and no second opinion — a
 *      `base_url` pointing inside is refused before any socket opens;
 *   2. a caller cannot name an arbitrary path, only a mark-shaped one;
 *   3. the bytes must be what they claim and must fit the floor;
 *   4. a refusal is a 200 with a reason, in the same vocabulary the
 *      manifest-time path already logs;
 *   5. asking twice costs one fetch — including when the other door asked
 *      first, because there is one store and one key.
 *
 * The network is stubbed at `globalThis.fetch` and the origin under test is a
 * PUBLIC IP LITERAL. That is deliberate: a literal needs no name resolution, so
 * `url-guard` runs in full — scheme, address class, origin pinning, redirect
 * re-checking — against a request that never leaves the process. A local
 * `Bun.serve` would have been the opposite trade: a real socket with the guard
 * switched off, which is the one thing these tests exist to keep on.
 */

// Must be set before `src/config.ts` is evaluated at import time.
process.env.JWT_SECRET ??= "test-secret-at-least-thirty-two-characters-long";

import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { THEME_FLOOR } from "@astral/uadp-core";
import { SVG, png } from "./image-bytes.js";

const { markRoutes } = await import("../src/routes/mark.js");
const { clearMarkCache, markKey, resolveServiceMark } = await import(
  "../src/agent/mark-proxy.js"
);

/**
 * A public IPv4 literal. `assertPublicHttpUrl` classifies it by shape and
 * returns without a lookup, so the whole guard applies and no resolver is
 * involved.
 */
const HOST = "93.184.216.34";
const ORIGIN = `https://${HOST}`;

interface Served {
  status?: number;
  type?: string;
  bytes?: Uint8Array;
  location?: string;
}

let served = new Map<string, Served>();
let fetched: string[] = [];
const realFetch = globalThis.fetch;

beforeEach(() => {
  served = new Map();
  fetched = [];
  clearMarkCache();
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : String(input);
    fetched.push(url);
    const hit = served.get(new URL(url).pathname);
    if (!hit) return new Response("not found", { status: 404 });
    if (hit.location) {
      return new Response(null, { status: 302, headers: { location: hit.location } });
    }
    const bytes = hit.bytes ?? new Uint8Array(0);
    return new Response(bytes as unknown as BodyInit, {
      status: hit.status ?? 200,
      headers: {
        "content-type": hit.type ?? "application/octet-stream",
        "content-length": String(bytes.byteLength),
      },
    });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  clearMarkCache();
});

type ResolveBody = { mark_url?: string; refused?: string };

async function resolve(body: Record<string, unknown>): Promise<ResolveBody> {
  const res = await markRoutes.handle(
    new Request("http://gateway.test/v1/mark/resolve", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })
  );
  expect(res.status, JSON.stringify(body)).toBe(200);
  return (await res.json()) as ResolveBody;
}

/** The request the desktop makes after reading a manifest itself. */
const ask = (over: Record<string, unknown> = {}) => ({
  service_id: "astral",
  base_url: ORIGIN,
  mark_path: "/logo.png",
  hints_version: "1.4.0",
  ...over,
});

// ---------------------------------------------------------------------------

describe("a mark the floor accepts", () => {
  it("fetches it once, stores it, and hands back an absolute gateway URL", async () => {
    served.set("/logo.png", { type: "image/png", bytes: png(112, 112) });

    const first = await resolve(ask());
    expect(first.refused).toBeUndefined();
    expect(first.mark_url).toMatch(/^http:\/\/gateway\.test\/v1\/mark\/[a-f0-9]{32}$/);
    expect(fetched).toEqual([`${ORIGIN}/logo.png`]);

    // Absolute, not relative: the caller is Rust and has no page to resolve a
    // path against.
    const key = first.mark_url!.split("/").pop()!;
    expect(key).toBe(markKey(ORIGIN, { path: "/logo.png", hintsVersion: "1.4.0" }));
  });

  it("serves those exact bytes from GET /v1/mark/:key, and nothing for any other key", async () => {
    served.set("/logo.png", { type: "image/png", bytes: png(112, 112) });
    const { mark_url } = await resolve(ask());

    const res = await markRoutes.handle(new Request(mark_url!));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(png(112, 112));

    const miss = await markRoutes.handle(new Request("http://gateway.test/v1/mark/" + "0".repeat(32)));
    expect(miss.status).toBe(404);
    // And the miss fetched nothing: the GET is a lookup and stays one.
    expect(fetched).toEqual([`${ORIGIN}/logo.png`]);
  });

  it("costs no second fetch when asked again", async () => {
    served.set("/logo.png", { type: "image/png", bytes: png(112, 112) });

    const first = await resolve(ask());
    const second = await resolve(ask());
    expect(second.mark_url).toBe(first.mark_url!);
    expect(fetched).toHaveLength(1);
  });

  it("costs no fetch at all when the manifest path already resolved it", async () => {
    // One store, one key. The whole point of keying on service + version + path
    // rather than on who asked: a service both transports have seen is fetched
    // once, and a publisher sees one request per version per day no matter how
    // many Astrals are running.
    served.set("/logo.png", { type: "image/png", bytes: png(112, 112) });
    await resolveServiceMark(ORIGIN, {
      versioning: { hints_version: "1.4.0" },
      ai_hints: { rendering: { theme: { brand: { mark: { path: "/logo.png" } } } } },
    });
    expect(fetched).toHaveLength(1);

    const answer = await resolve(ask());
    expect(answer.mark_url).toMatch(/\/v1\/mark\/[a-f0-9]{32}$/);
    expect(fetched).toHaveLength(1);
  });

  it("gives a new version a new key, so a re-published logo is not stuck behind a day-long cache", async () => {
    served.set("/logo.png", { type: "image/png", bytes: png(112, 112) });
    const old = await resolve(ask({ hints_version: "1.4.0" }));
    const fresh = await resolve(ask({ hints_version: "1.5.0" }));
    expect(fresh.mark_url).not.toBe(old.mark_url!);
    expect(fetched).toHaveLength(2);
  });
});

describe("a mark the floor refuses", () => {
  /** The refusal, plus how many times the publisher was contacted to learn it. */
  async function refusal(over: Record<string, unknown> = {}): Promise<string> {
    const answer = await resolve(ask(over));
    expect(answer.mark_url).toBeUndefined();
    return answer.refused!;
  }

  it("refuses an SVG, because this build cannot rasterise it", async () => {
    // Not a gap being papered over: delivered as SVG a logo is a script vector,
    // a fetch vector and — through SMIL and CSS keyframes, both of which run
    // inside an `<img>` — an unbounded animation loop. The client draws its
    // monogram, which is a complete lockup.
    served.set("/logo.svg", { type: "image/svg+xml", bytes: SVG });
    expect(await refusal({ mark_path: "/logo.svg" })).toBe("svg_needs_raster");
  });

  it("remembers a refusal, so a broken mark is not re-fetched on every ask", async () => {
    served.set("/logo.svg", { type: "image/svg+xml", bytes: SVG });
    await refusal({ mark_path: "/logo.svg" });
    await refusal({ mark_path: "/logo.svg" });
    await refusal({ mark_path: "/logo.svg" });
    expect(fetched).toHaveLength(1);
  });

  it("refuses a file past the byte cap", async () => {
    served.set("/logo.png", {
      type: "image/png",
      bytes: png(112, 112, false, THEME_FLOOR.mark_bytes_max),
    });
    expect(await refusal()).toBe("too_large");
  });

  it("refuses an SVG wearing a PNG content type", async () => {
    // The whole reason the bytes are sniffed. A `Content-Type` is a claim; an
    // `<img>` will run an SVG's animation and its `<image href>` fetches no
    // matter which header came with it.
    served.set("/logo.png", { type: "image/png", bytes: SVG });
    expect(await refusal()).toBe("type_mismatch");
  });

  it("refuses an oversized raster instead of downscaling it", async () => {
    served.set("/logo.png", { type: "image/png", bytes: png(2048, 2048) });
    expect(await refusal()).toBe("too_many_pixels");
  });

  it("refuses an animated PNG rather than serving a moving logo", async () => {
    served.set("/logo.png", { type: "image/png", bytes: png(64, 64, true) });
    expect(await refusal()).toBe("animated");
  });

  it("reports a 404 as a bad status, not as a fault of ours", async () => {
    expect(await refusal({ mark_path: "/missing.png" })).toBe("bad_status");
  });

  it("uses the same words the manifest-time path uses", async () => {
    // One vocabulary for both doors. A second set of strings would mean an
    // operator grepping the logs for `svg_needs_raster` finds half the story,
    // and a client switching transports sees a reason it has never been told
    // about.
    served.set("/logo.svg", { type: "image/svg+xml", bytes: SVG });
    const throughTheRoute = await refusal({ mark_path: "/logo.svg" });
    clearMarkCache();
    const throughTheManifest = await resolveServiceMark(ORIGIN, {
      versioning: { hints_version: "1.4.0" },
      ai_hints: { rendering: { theme: { brand: { mark: { path: "/logo.svg" } } } } },
    });
    expect(throughTheRoute).toBe(throughTheManifest.refusedBecause!);
  });
});

describe("what a caller may point the gateway at", () => {
  it("refuses every base_url that reaches inside the host, without opening a socket", async () => {
    served.set("/logo.png", { type: "image/png", bytes: png(112, 112) });

    const inside = [
      // The one that pays: IMDS hands out role credentials to whoever asks.
      "https://169.254.169.254",
      // GCP's spelling of the same thing, by name rather than by address.
      "https://metadata.google.internal",
      // The gateway's own loopback and its unauthenticated neighbours.
      "https://127.0.0.1",
      "https://localhost:4030",
      "https://[::1]:8080",
      // Loopback wearing an IPv6 coat, which a v4-only range check waves past.
      "https://[::ffff:127.0.0.1]",
      // The private network the host sits in.
      "https://10.0.0.1",
      "https://192.168.1.1",
      "https://172.16.0.1",
      // Plaintext, which would put the bytes and the fact of the fetch on the
      // wire even before the address rules mattered.
      "http://93.184.216.34",
      // Not http(s) at all.
      "file:///etc",
      "gopher://93.184.216.34:6379",
    ];

    for (const base_url of inside) {
      const answer = await resolve(ask({ base_url }));
      expect(answer.mark_url, base_url).toBeUndefined();
      expect(answer.refused, base_url).toBe("blocked_url");
    }

    // The important assertion: nothing was fetched. A refusal that happens
    // after the request has gone out is not a refusal.
    expect(fetched).toEqual([]);
  });

  it("refuses a redirect that leaves the publisher's origin", async () => {
    // A mark belongs to the origin that declared it. A `302` elsewhere is not a
    // redirect to follow, it is another publisher's bytes arriving under this
    // one's name — and `redirect: "follow"` would have performed the hop inside
    // the runtime where no policy can see it.
    served.set("/logo.png", { location: "https://8.8.8.8/other.png" });
    const answer = await resolve(ask());
    expect(answer.refused).toBe("blocked_url");
    expect(fetched).toEqual([`${ORIGIN}/logo.png`]);
  });

  it("refuses a redirect that turns inward", async () => {
    served.set("/logo.png", { location: "https://169.254.169.254/latest/meta-data/" });
    expect((await resolve(ask())).refused).toBe("blocked_url");
  });

  it("admits only a mark-shaped path, so no other request is expressible", async () => {
    const notMarks = [
      "/admin/users?export=1", // a query
      "/logo.png#x", // a fragment
      "/../../etc/passwd.png", // a climb
      "//cdn.example.com/logo.png", // another origin in path clothing
      "https://cdn.example.com/logo.png", // an absolute URL
      "/index.html", // not an image extension
      "/logo.gif", // an extension outside the three
      "/logo.png\\..\\x", // a backslash, which some servers read as a separator
    ];
    for (const mark_path of notMarks) {
      const answer = await resolve(ask({ mark_path }));
      expect(answer.refused, mark_path).toBe("invalid_path");
    }
    expect(fetched).toEqual([]);
  });

  it("refuses a service id that is not a slug", async () => {
    // It is only a log label here, but a value that travels into a log line and
    // a cache is not a value to leave unshaped.
    for (const service_id of ["../other", "a b", "UPPER", "sv c/x", "?"]) {
      expect((await resolve(ask({ service_id }))).refused, service_id).toBe("invalid_path");
    }
    expect(fetched).toEqual([]);
  });

  it("rejects a body that is not the contract, rather than guessing at it", async () => {
    for (const body of [{}, { service_id: "astral" }, { base_url: ORIGIN, mark_path: "/l.png" }]) {
      const res = await markRoutes.handle(
        new Request("http://gateway.test/v1/mark/resolve", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        })
      );
      expect(res.status).not.toBe(200);
    }
  });
});

describe("a refusal is an answer, not an error", () => {
  it("is a 200 with a reason, every time", async () => {
    // The client's response to a refusal is to draw a monogram and carry on, so
    // a refusal is an ordinary outcome — today it is the COMMON outcome, since
    // every SVG is refused and most services publish one. An HTTP error would
    // dress that up as a fault: it would land in error logs, trip retries, and
    // teach whoever reads the dashboard that a working feature is broken.
    served.set("/logo.svg", { type: "image/svg+xml", bytes: SVG });
    for (const over of [
      { mark_path: "/logo.svg" },
      { mark_path: "/nope.png" },
      { base_url: "https://127.0.0.1" },
      { mark_path: "/logo.gif" },
    ]) {
      const res = await markRoutes.handle(
        new Request("http://gateway.test/v1/mark/resolve", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(ask(over)),
        })
      );
      expect(res.status, JSON.stringify(over)).toBe(200);
      const body = (await res.json()) as ResolveBody;
      expect(body.refused, JSON.stringify(over)).toBeTruthy();
      expect(body.mark_url).toBeUndefined();
    }
  });

  it("never tells the caller what the publisher's server said", async () => {
    // `detail` exists for our log and quotes upstream text. The client gets the
    // reason and nothing else.
    served.set("/logo.png", { type: "image/png", bytes: SVG });
    const answer = await resolve(ask());
    expect(Object.keys(answer)).toEqual(["refused"]);
  });
});
