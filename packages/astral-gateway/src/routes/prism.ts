/**
 * POST /v1/prism/refract — a page as a marked UADP object, from the shared
 * derivation cache or derived once for everyone.
 *
 * The desktop already derives on the device (`prism_refract`), and that path
 * stays. This route is the one the desktop tries FIRST, because the thing a
 * device cannot do is share: two users opening the same link each fetched and
 * each derived it, and no client could be trusted to hand its reading to the
 * others. One server that fetches and derives can — and marks what it makes
 * `by: "gateway"` (Flexibility §24.8), so a reader can tell a copy made for
 * someone else from a reading made on their own machine.
 *
 * Signed like `/v1/agent/readability` and for the same reason: `{ url }` makes
 * a server fetch what it is told, which is a capability, not a read. Exempt
 * from quota (no provider is contacted) but rate limited per IP. The
 * destination policy that actually constrains the fetch lives in the Rust
 * service (`uadp_client::browse`), not here.
 *
 * Every refusal is a **200 with `ok: false`**: a page that will not come back
 * from a datacentre address, a URL that is itself a secret, a cache that is
 * down, a service that is not deployed — all ordinary outcomes here, and all
 * the same instruction to the desktop: do it on the device.
 */

import { Elysia, t } from "elysia";
import { refractViaPrismService } from "../agent/prism-service.js";
import { validateSignature } from "../middleware/gateway-sig.js";
import { BAD_SIGNATURE, INTERNAL_ERROR, RATE_LIMITED, SIGNED, TAG } from "../openapi/document.js";

export const prismRoutes = new Elysia({ prefix: "/v1" }).post(
  "/prism/refract",
  async ({ body, headers }) => {
    await validateSignature(headers);
    return refractViaPrismService(body.url, body.language);
  },
  {
    body: t.Object({
      url: t.String({ minLength: 10, maxLength: 2048 }),
      /** The reader's language (BCP 47). Decides `Accept-Language`, and so the cache key. */
      language: t.Optional(t.String({ maxLength: 35 })),
    }),
    detail: {
      tags: [TAG.agent],
      summary: "Turn a page into a UADP object, once for everyone",
      description:
        "Forwards to `prism-service`, which fetches the page from the gateway's " +
        "address with no cookies, derives a typed object with prism (JSON-LD, " +
        "OpenGraph, HTML5 structure — no model), and keeps it in Valkey under a key " +
        "made of the URL and the language. A second request for the same page in " +
        "the same language is served from that cache (~1 ms) rather than fetched " +
        "and derived again (~200–400 ms).\n\n" +
        "Everything it returns is marked `derived.by: \"gateway\"` with the " +
        "retrieval time in `derived.ts` — a client shows the age, because the copy " +
        "may have been made for someone else.\n\n" +
        "Never caches a URL that is itself a secret (a token, a signature, a " +
        "one-time code in the query; credentials in the authority): those answer " +
        "`reason: \"personal\"` without being fetched. TTL depends on the type " +
        "derived — an hour for an article, five minutes for a product — and is " +
        "shortened, never extended, by the publisher's `Cache-Control`.\n\n" +
        "Signed for the same reason `/v1/agent/readability` is: it spends the " +
        "gateway's network position. Exempt from quota, rate limited per IP.\n\n" +
        "Every refusal is a **200 with `ok: false`** and a `reason` " +
        "(`personal`, `blocked`, `fetch_failed`, `busy`, `unavailable`). The " +
        "desktop reads any of them as 'derive on the device', which is the path " +
        "that worked before this route existed.",
      ...SIGNED,
      responses: {
        200: {
          description:
            "`{ ok: true, cached, age_s, object }` with a marked UADP object, or " +
            "`{ ok: false, reason, detail }`. Both are 200.",
        },
        401: BAD_SIGNATURE,
        429: RATE_LIMITED,
        500: INTERNAL_ERROR,
      },
    },
  }
);
