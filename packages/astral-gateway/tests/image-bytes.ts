/**
 * Image headers, built by hand — no fixtures and no codec.
 *
 * The mark proxy never decodes pixels: it reads PNG's IHDR, WebP's opening
 * chunk and an SVG's first kilobyte, and every refusal it makes is a judgement
 * about those bytes. So the tests construct exactly those bytes. A real PNG
 * from a real design tool would prove less and be impossible to vary — "the
 * same file with `acTL` present" is one line here and a round trip through an
 * encoder otherwise.
 *
 * Shared by `mark-proxy.test.ts` (the checks, without a network) and
 * `mark-resolve.test.ts` (the route, with a stubbed one), so both are arguing
 * about the same bytes.
 */

function chunk(type: string, body: Uint8Array): number[] {
  const out: number[] = [];
  const len = body.length;
  out.push((len >>> 24) & 0xff, (len >>> 16) & 0xff, (len >>> 8) & 0xff, len & 0xff);
  for (const c of type) out.push(c.charCodeAt(0));
  out.push(...body);
  out.push(0, 0, 0, 0); // CRC — never read by the proxy
  return out;
}

/** A PNG header the sniffer will read, optionally carrying the APNG marker. */
export function png(width: number, height: number, animated = false, padBytes = 0): Uint8Array {
  const ihdr = new Uint8Array(13);
  new DataView(ihdr.buffer).setUint32(0, width);
  new DataView(ihdr.buffer).setUint32(4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const bytes = [
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...chunk("IHDR", ihdr),
    ...(animated ? chunk("acTL", new Uint8Array(8)) : []),
    // Padding rides inside IDAT so the file stays a PNG whatever its size: the
    // byte cap must be exercised by a file that would otherwise be accepted.
    ...chunk("IDAT", new Uint8Array(8 + padBytes)),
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
export function webpVp8x(width: number, height: number, animated: boolean): Uint8Array {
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
export function webpVp8(width: number, height: number): Uint8Array {
  return webp("VP8 ", [
    20, 0, 0, 0,
    0, 0, 0,
    0x9d, 0x01, 0x2a,
    width & 0xff, (width >>> 8) & 0x3f,
    height & 0xff, (height >>> 8) & 0x3f,
    0, 0, 0, 0, 0, 0, 0,
  ]);
}

/**
 * An SVG that is exactly what §20.3 refuses: an unbounded SMIL loop, which an
 * `<img>` runs regardless of what content type it arrived under.
 */
export const SVG = new TextEncoder().encode(
  `<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 300">` +
    `<animate attributeName="opacity" dur="0.1s" repeatCount="indefinite"/></svg>`
);
