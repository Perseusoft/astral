/**
 * The two halves of the brand mark proxy (§20.3): one that resolves, one that
 * serves.
 *
 * ## GET /v1/mark/:key — a lookup, never a proxy
 *
 * It returns bytes the gateway has already fetched and validated, and nothing
 * else: an unknown key is a 404, never a fetch. That is deliberate and it is
 * the whole security position —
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
 *
 * ## POST /v1/mark/resolve — the door for a transport that reads its own manifests
 *
 * The lookup above only ever had keys for services THIS gateway had fetched a
 * manifest for. The desktop reads `/.well-known/uadp.json` in Rust, so no key
 * was ever populated on its behalf and its panels drew the monogram forever —
 * correct behaviour for a missing mark, and the wrong answer for a mark that
 * exists. This is what populates a key for a caller that holds the declaration
 * and cannot act on it.
 *
 * It fetches, so unlike the GET it is signed — the same `X-Gateway-Sig` the
 * desktop already computes for `/v1/agent/readability`, and for the same
 * reason: this route spends the gateway's NETWORK POSITION rather than its
 * tokens. The signature is friction, not authentication (the secret ships in
 * the binary); `resolveMarkForClient` documents what actually keeps this from
 * being a fetch-anything primitive, and `url-guard` is most of the answer.
 *
 * A refusal is a **200 with a reason**. Being told no is the ordinary outcome
 * here — today every SVG is refused, which is most marks in existence — and the
 * client's response to it is to draw a monogram and carry on, which is a
 * complete lockup rather than a degraded one. An HTTP error would dress that
 * normal path up as a fault: it would land in error logs, trip retry logic, and
 * teach whoever reads the dashboard that a working feature is broken.
 */

import { Elysia, t } from "elysia";
import { resolveMarkForClient, storedMark } from "../agent/mark-proxy.js";
import { validateSignature } from "../middleware/gateway-sig.js";
import { config } from "../config.js";
import { THEME_FLOOR } from "@astral/uadp-core";
import {
  ANONYMOUS,
  BAD_SIGNATURE,
  INTERNAL_ERROR,
  RATE_LIMITED,
  SIGNED,
  TAG,
} from "../openapi/document.js";

/**
 * The absolute origin to hand back in `mark_url`.
 *
 * `GATEWAY_PUBLIC_URL` when the operator set one — behind a proxy or a
 * container that is the only thing that knows the public name. Otherwise the
 * request's own host, which is caller-controlled but harmless here: the value
 * is echoed to the caller that supplied it and stored nowhere, so the worst a
 * forged `Host` achieves is a URL that misleads its own author.
 */
function gatewayOrigin(request: Request): string {
  if (config.publicUrl) return config.publicUrl;
  const url = new URL(request.url);
  const first = (value: string | null): string | undefined =>
    value ? value.split(",")[0].trim() || undefined : undefined;
  const proto = first(request.headers.get("x-forwarded-proto")) ?? url.protocol.replace(":", "");
  const host =
    first(request.headers.get("x-forwarded-host")) ?? request.headers.get("host") ?? url.host;
  return `${proto}://${host}`;
}

export const markRoutes = new Elysia({ prefix: "/v1" })
  .get("/mark/:key", ({ params }: { params: { key: string } }) => {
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
  },
  {
    detail: {
      tags: [TAG.marks],
      summary: "Serve a brand mark the gateway already fetched",
      description:
        "A lookup, never a proxy. `key` must be 32 lowercase hex characters and must " +
        "already be populated; an unknown key is a **404, never a fetch**. A route " +
        "that fetched on demand would be an open image proxy running with the " +
        "gateway's network position, and it would undo the privacy property this path " +
        "exists for — one fetch per service per version per day by the gateway, " +
        "instead of one fetch per reader per render attributable to the reader.\n\n" +
        "**Anonymous, and it needs to be.** The key is a hash of a public manifest's " +
        "base URL, its `hints_version` and its declared path: no secret, nothing about " +
        "a user, identical for every reader. The response is a public logo the " +
        "publisher serves to anyone. A JWT here would only mean an `<img>` could not " +
        "load it, which is the whole point of the route. Not rate limited either — an " +
        "`<img>` loads it on every paint and throttling would blank logos on a busy " +
        "page.\n\n" +
        "The response headers are the containment: a content type verified against the " +
        "bytes themselves, `nosniff`, a CSP that grants the image nothing, and a long " +
        "immutable cache because the key changes when the mark does.",
      ...ANONYMOUS,
      responses: {
        200: {
          description:
            "The mark's bytes, with the verified content type, `nosniff`, a " +
            "`default-src 'none'` CSP and an immutable cache.",
          content: { "image/*": {} },
        },
        404: {
          description:
            "`{ error: \"No such mark\" }` — the key is malformed, or nothing has " +
            "resolved it yet. Not an invitation to retry.",
        },
      },
    },
  })

  .post(
    "/mark/resolve",
    async ({ body, headers, request }) => {
      await validateSignature(headers);

      const resolution = await resolveMarkForClient({
        serviceId: body.service_id,
        baseUrl: body.base_url,
        markPath: body.mark_path,
        ...(body.hints_version !== undefined ? { hintsVersion: body.hints_version } : {}),
      });

      // `refusedBecause` is the same vocabulary the manifest-time path logs, so
      // one set of words describes both doors and an operator grepping for
      // `svg_needs_raster` finds every instance of it.
      if (!resolution.url) return { refused: resolution.refusedBecause ?? "not_declared" };

      // Absolute, because the caller is Rust and has no page to resolve a
      // relative path against. `detail` never travels — it exists for our log,
      // and some of it quotes what a publisher's server said.
      return { mark_url: `${gatewayOrigin(request)}${resolution.url}` };
    },
    {
      body: t.Object({
        service_id: t.String({ minLength: 1, maxLength: 64 }),
        base_url: t.String({ minLength: 8, maxLength: 512 }),
        mark_path: t.String({ minLength: 6, maxLength: 512 }),
        hints_version: t.Optional(t.String({ maxLength: 64 })),
      }),
      detail: {
        tags: [TAG.marks],
        summary: "Populate a mark key for a caller holding its declaration",
        description:
          "`GET /v1/mark/{key}` only ever had keys for services *this* gateway had " +
          "fetched a manifest for. The desktop reads `/.well-known/uadp.json` in Rust, " +
          "so no key was ever populated on its behalf and its panels drew the monogram " +
          "forever. This is the door for a transport that holds the declaration and " +
          "cannot act on it.\n\n" +
          "It fetches, so it is signed — the same friction as " +
          "`/v1/agent/readability`, spending the gateway's network position rather than " +
          "its tokens. `agent/url-guard.ts` and `resolveMarkForClient` are what " +
          "actually keep this from being a fetch-anything primitive. Exempt from quota " +
          "(no provider is reached) but rate limited.\n\n" +
          "**A refusal is a 200 with a reason, not an error.** Being told no is the " +
          "ordinary outcome — today every SVG is refused, which is most marks in " +
          "existence — and the client's answer to it is to draw a monogram and carry " +
          "on. An HTTP error would dress a working feature up as a fault: it would land " +
          "in error logs, trip retry logic, and mislead whoever reads the dashboard.",
        ...SIGNED,
        responses: {
          200: {
            description:
              "`{ mark_url }` with an absolute URL into `GET /v1/mark/{key}`, or " +
              "`{ refused: \"<reason>\" }` — e.g. `svg_needs_raster`, `not_declared`. " +
              "The reason vocabulary matches what the manifest-time path logs.",
          },
          401: BAD_SIGNATURE,
          429: RATE_LIMITED,
          500: INTERNAL_ERROR,
        },
      },
    }
  );
