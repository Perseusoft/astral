import { afterEach, describe, expect, it } from "bun:test";
import {
  checkMarkBytes,
  clearMarkCache,
  declaredMark,
  markKey,
  resolveServiceMark,
  sniffImage,
  storedMark,
} from "../src/agent/mark-proxy.js";

/**
 * The mark proxy is the only party allowed to fetch a publisher's logo, and the
 * only thing standing between "a client renders a brand" and "a publisher gets
 * a request per reader per paint". These tests are about the four ways that
 * could go wrong: a path that is not the path it claims to be, bytes that are
 * not the type they claim to be, a refusal that silently becomes an acceptance,
 * and a route that fetches when it was only ever meant to look something up.
 */

afterEach(() => clearMarkCache());

// ---------------------------------------------------------------------------
// Bytes, built by hand — no fixtures, no codec
// ---------------------------------------------------------------------------

function chunk(type: string, body: Uint8Array): number[] {
  const out: number[] = [];
  const len = body.length;
  out.push((len >>> 24) & 0xff, (len >>> 16) & 0xff, (len >>> 8) & 0xff, len & 0xff);
  for (const c of type) out.push(c.charCodeAt(0));
  out.push(...body);
  out.push(0, 0, 0, 0); // CRC — never read here
  return out;
}

function png(width: number, height: number, animated = false): Uint8Array {
  const ihdr = new Uint8Array(13);
  new DataView(ihdr.buffer).setUint32(0, width);
  new DataView(ihdr.buffer).setUint32(4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const bytes = [
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...chunk("IHDR", ihdr),
    ...(animated ? chunk("acTL", new Uint8Array(8)) : []),
    ...chunk("IDAT", new Uint8Array(8)),
    ...chunk("IEND", new Uint8Array(0)),
  ];
  return new Uint8Array(bytes);
}

function webp(chunkType: string, payload: number[]): Uint8Array {
  const body = [...chunkType].map((c) => c.charCodeAt(0)).concat(payload);
  const size = 4 + body.length;
  const bytes = [
    ...[..."RIFF"].map((c) => c.charCodeAt(0)),
    size & 0xff, (size >>> 8) & 0xff, (size >>> 16) & 0xff, (size >>> 24) & 0xff,
    ...[..."WEBP"].map((c) => c.charCodeAt(0)),
    ...body,
  ];
  return new Uint8Array(bytes);
}

/** VP8X: 4-byte chunk size, flags, reserved, then canvas w-1 / h-1 as 24-bit LE. */
function webpVp8x(width: number, height: number, animated: boolean): Uint8Array {
  const w = width - 1;
  const h = height - 1;
  return webp("VP8X", [
    10, 0, 0, 0,
    animated ? 0x02 : 0x00, 0, 0, 0,
    w & 0xff, (w >>> 8) & 0xff, (w >>> 16) & 0xff,
    h & 0xff, (h >>> 8) & 0xff, (h >>> 16) & 0xff,
  ]);
}

/** VP8 lossy key frame: 3-byte tag, 0x9d 0x01 0x2a, then 14-bit sizes. */
function webpVp8(width: number, height: number): Uint8Array {
  return webp("VP8 ", [
    20, 0, 0, 0,
    0, 0, 0,
    0x9d, 0x01, 0x2a,
    width & 0xff, (width >>> 8) & 0x3f,
    height & 0xff, (height >>> 8) & 0x3f,
    0, 0, 0, 0, 0, 0, 0,
  ]);
}

const SVG = new TextEncoder().encode(
  `<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 300">` +
    `<animate attributeName="opacity" dur="0.1s" repeatCount="indefinite"/></svg>`
);

// ---------------------------------------------------------------------------

describe("sniffImage — what the bytes actually are", () => {
  it("reads PNG dimensions from IHDR", () => {
    expect(sniffImage(png(300, 200))).toMatchObject({
      type: "image/png",
      width: 300,
      height: 200,
      animated: false,
    });
  });

  it("sees an acTL chunk and calls the PNG animated", () => {
    expect(sniffImage(png(64, 64, true))?.animated).toBe(true);
  });

  it("reads a lossy WebP key frame", () => {
    expect(sniffImage(webpVp8(320, 240))).toMatchObject({
      type: "image/webp",
      width: 320,
      height: 240,
    });
  });

  it("reads a VP8X canvas and its ANIM flag", () => {
    expect(sniffImage(webpVp8x(512, 512, true))).toMatchObject({
      type: "image/webp",
      width: 512,
      height: 512,
      animated: true,
    });
  });

  it("recognises an SVG even behind a declaration", () => {
    expect(sniffImage(SVG)?.type).toBe("image/svg+xml");
  });

  it("returns null for anything it cannot name", () => {
    expect(sniffImage(new Uint8Array(64))).toBeNull();
  });
});

describe("checkMarkBytes — the floor, without a network", () => {
  it("accepts a small static PNG", () => {
    expect(checkMarkBytes("image/png", png(112, 112))).toEqual({ ok: true, type: "image/png" });
  });

  it("refuses SVG, because this build cannot rasterise it", () => {
    // An SVG in an <img> still runs SMIL and CSS keyframes, which is the
    // unbounded loop §20.4 spends its length refusing to add.
    expect(checkMarkBytes("image/svg+xml", SVG)).toMatchObject({
      ok: false,
      reason: "svg_needs_raster",
    });
  });

  it("refuses an SVG wearing a PNG content type", () => {
    expect(checkMarkBytes("image/png", SVG)).toMatchObject({ ok: false, reason: "type_mismatch" });
  });

  it("refuses an animated PNG rather than serving a moving logo", () => {
    expect(checkMarkBytes("image/png", png(64, 64, true))).toMatchObject({
      ok: false,
      reason: "animated",
    });
  });

  it("refuses an animated WebP", () => {
    expect(checkMarkBytes("image/webp", webpVp8x(64, 64, true))).toMatchObject({
      ok: false,
      reason: "animated",
    });
  });

  it("refuses an oversized raster instead of downscaling it", () => {
    expect(checkMarkBytes("image/png", png(2048, 2048))).toMatchObject({
      ok: false,
      reason: "too_many_pixels",
    });
  });

  it("accepts exactly the floor and refuses one pixel past it", () => {
    expect(checkMarkBytes("image/png", png(1024, 1024)).ok).toBe(true);
    expect(checkMarkBytes("image/png", png(1025, 8)).ok).toBe(false);
  });

  it("refuses bytes it cannot identify at all", () => {
    expect(checkMarkBytes("image/png", new Uint8Array(200))).toMatchObject({
      ok: false,
      reason: "undecodable",
    });
  });
});

describe("declaredMark — reading the declaration", () => {
  const manifest = (path: unknown, version = "1.3.0") => ({
    versioning: { hints_version: version },
    ai_hints: { rendering: { theme: { brand: { mark: { path, shape: "square" } } } } },
  });

  it("reads a same-origin path and the version it belongs to", () => {
    expect(declaredMark(manifest("/logo-icon.svg"))).toEqual({
      path: "/logo-icon.svg",
      hintsVersion: "1.3.0",
    });
  });

  it("refuses a path that names another origin", () => {
    expect(declaredMark(manifest("//cdn.example.com/logo.png"))).toBeNull();
    expect(declaredMark(manifest("https://cdn.example.com/logo.png"))).toBeNull();
  });

  it("refuses a query, a fragment and a climb", () => {
    expect(declaredMark(manifest("/logo.png?uid=abc"))).toBeNull();
    expect(declaredMark(manifest("/logo.png#x"))).toBeNull();
    expect(declaredMark(manifest("/../../etc/logo.png"))).toBeNull();
  });

  it("refuses an extension outside the three", () => {
    expect(declaredMark(manifest("/logo.gif"))).toBeNull();
    expect(declaredMark(manifest("/logo.html"))).toBeNull();
  });

  it("is null when nothing is declared", () => {
    expect(declaredMark(null)).toBeNull();
    expect(declaredMark({ ai_hints: {} })).toBeNull();
  });

  it("keys a mark by service, version and path, so a new version is a new URL", () => {
    const a = markKey("https://a.example", { path: "/l.png", hintsVersion: "1" });
    const b = markKey("https://a.example", { path: "/l.png", hintsVersion: "2" });
    const c = markKey("https://b.example", { path: "/l.png", hintsVersion: "1" });
    expect(a).not.toBe(b);
    expect(a).not.toBe(c);
    expect(a).toMatch(/^[a-f0-9]{32}$/);
  });
});

describe("resolveServiceMark — refusals that never reach the network", () => {
  it("says nothing was declared when nothing was", async () => {
    expect(await resolveServiceMark("https://example.com", { ai_hints: {} })).toEqual({
      refusedBecause: "not_declared",
    });
  });

  it("refuses to fetch a mark over plain http", async () => {
    const manifest = {
      ai_hints: { rendering: { theme: { brand: { mark: { path: "/l.png", shape: "free" } } } } },
    };
    const outcome = await resolveServiceMark("http://plain.example.com", manifest);
    expect(outcome.refusedBecause).toBe("blocked_url");
    expect(outcome.url).toBeUndefined();
  });

  it("refuses a service whose origin is not public", async () => {
    const manifest = {
      ai_hints: { rendering: { theme: { brand: { mark: { path: "/l.png", shape: "free" } } } } },
    };
    // Same policy as every other server-side fetch: `url-guard`, not a second
    // opinion about addresses written here.
    const outcome = await resolveServiceMark("https://127.0.0.1", manifest);
    expect(outcome.refusedBecause).toBe("blocked_url");
  });
});

describe("storedMark — a lookup, never a fetch", () => {
  it("has nothing for a key nobody resolved", () => {
    expect(storedMark("a".repeat(32))).toBeNull();
  });
});
