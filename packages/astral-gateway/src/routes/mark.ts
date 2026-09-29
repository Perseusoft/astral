/**
 * GET /v1/mark/:key — a publisher's brand mark, served from Astral's origin.
 *
 * This route is a **lookup, not a proxy**. It returns bytes the gateway already
 * fetched alongside a manifest read (`mark-proxy.ts`) and nothing else: an
 * unknown key is a 404, never a fetch. That is deliberate and it is the whole
 * security position —
 *
 *   - a route that fetched on demand would be an open image proxy running with
 *     the gateway's network position, which is the capability `url-guard`
 *     exists to deny;
 *   - and it would undo the privacy property this whole path is for, turning
 *     "one fetch per service per version per day, by the gateway" back into
 *     "one fetch per reader per render, attributable to the reader".
 *
 * No auth, and it does not need any. A key is a hash of a public manifest's
 * base URL, its `hints_version` and its declared path — no secret, nothing
 * about a user, identical for every reader — and the response is a public logo
 * the publisher serves to anyone. Putting a JWT on it would only mean an
 * `<img>` could not load it, which is what it is for.
 *
 * The response headers are the containment: a type the proxy verified against
 * the bytes themselves, `nosniff` so a browser cannot decide otherwise, a CSP
 * that permits the image nothing, and a long immutable cache because the key
 * changes when the mark does.
 */

import { Elysia } from "elysia";
import { storedMark } from "../agent/mark-proxy.js";
import { THEME_FLOOR } from "@astral/uadp-core";

export const markRoutes = new Elysia({ prefix: "/v1" }).get(
  "/mark/:key",
  ({ params }: { params: { key: string } }) => {
    const key = typeof params.key === "string" ? params.key : "";
    const mark = /^[a-f0-9]{32}$/.test(key) ? storedMark(key) : null;
    if (!mark) {
      return new Response(JSON.stringify({ error: "No such mark" }), {
        status: 404,
        headers: { "content-type": "application/json" },
      });
    }

    return new Response(mark.bytes as unknown as BodyInit, {
      headers: {
        "content-type": mark.contentType,
        "cache-control": `public, max-age=${THEME_FLOOR.mark_cache_s_min}, immutable`,
        "x-content-type-options": "nosniff",
        // An image needs no capability at all. If the rasteriser ever lands and
        // an SVG becomes serveable, this is the line that stops it being a
        // document.
        "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        "cross-origin-resource-policy": "cross-origin",
      },
    });
  }
);
