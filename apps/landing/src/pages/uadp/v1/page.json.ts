/**
 * GET /uadp/v1/page — the whole landing page as one UADP+JSON feed.
 *
 * Astro static endpoint: with `output: "static"` this runs once at build time
 * and lands in `dist/uadp/v1/page.json`, next to the hand-written per-section
 * files that Astro copies verbatim from `public/uadp/v1/`. Assembling the
 * aggregate here, from those same files, keeps a single source of truth: the
 * section files are the data, this file only concatenates them in page order.
 *
 * nginx also aliases `/uadp/v1/search` to this output (see nginx.conf) — the
 * service is static, so "search" returns the full page for any `q`.
 */
import overview from "../../../../public/uadp/v1/overview.json";
import flow from "../../../../public/uadp/v1/flow.json";
import features from "../../../../public/uadp/v1/features.json";
import protocol from "../../../../public/uadp/v1/protocol.json";
import downloads from "../../../../public/uadp/v1/downloads.json";

interface UadpFeedFile {
  items: unknown[];
  release_manifest?: unknown;
}

// Page order — the same top-to-bottom order as index.astro.
const sections: UadpFeedFile[] = [overview, flow, features, protocol, downloads];

export function GET() {
  const items = sections.flatMap((s) => s.items);
  const body = {
    $comment:
      "Static UADP+JSON feed assembled at build time from apps/landing/public/uadp/v1/*.json. Group items by ext.astral.section, sort by ext.astral.order. No auth, no server-side filtering.",
    type: "uadp:feed",
    uadp_version: "1.0",
    service_id: "astral",
    total: items.length,
    release_manifest: downloads.release_manifest,
    items,
  };
  return new Response(JSON.stringify(body, null, 2), {
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}
