/**
 * GET /uadp/v1/page — the index page as one UADP+JSON feed.
 *
 * Astro static endpoint: with `output: "static"` this runs once at build time
 * and lands in `dist/uadp/v1/page.json`, next to the hand-written per-section
 * files that Astro copies verbatim from `public/uadp/v1/`. Assembling the
 * aggregate here, from those same files, keeps a single source of truth: the
 * section files are the data, this file only concatenates them in page order.
 *
 * This is navigation node `index` — the manifest's `navigation.home`. The
 * other ten pages are static files under `public/uadp/v1/pages/**`, and
 * `site.json.ts` concatenates all eleven for `/uadp/v1/search`.
 */
import overview from "../../../../public/uadp/v1/overview.json";
import developers from "../../../../public/uadp/v1/developers.json";
import flow from "../../../../public/uadp/v1/flow.json";
import features from "../../../../public/uadp/v1/features.json";
import protocol from "../../../../public/uadp/v1/protocol.json";
import downloads from "../../../../public/uadp/v1/downloads.json";

interface UadpFeedFile {
  items: unknown[];
  release_manifest?: unknown;
}

// Page order — the same top-to-bottom order as index.astro.
const sections: UadpFeedFile[] = [overview, developers, flow, features, protocol, downloads];

export function GET() {
  const items = sections.flatMap((s) => s.items);
  const body = {
    $comment:
      "Static UADP+JSON feed assembled at build time from apps/landing/public/uadp/v1/*.json. Group items by ext.astral.section, sort by ext.astral.order. No auth, no server-side filtering.",
    type: "uadp:feed",
    uadp_version: "1.0",
    service_id: "astral",
    node: "index",
    lang: "en",
    total: items.length,
    links: [
      { rel: "canonical", href: "https://astral.perseusoft.tech/" },
      { rel: "collection", node: "manifesto", href: "/uadp/v1/pages/manifesto", label: "The Agentic Web Manifesto" },
      { rel: "collection", node: "uadp", href: "/uadp/v1/pages/uadp", label: "UADP — Universal Agentic Data Protocol" },
      { rel: "collection", node: "agentic-browser", href: "/uadp/v1/pages/agentic-browser", label: "What is an Agentic Browser?" },
      { rel: "collection", node: "playground", href: "/uadp/v1/pages/playground", label: "Astral Live Playground" },
      { rel: "collection", node: "use-cases/banking", href: "/uadp/v1/pages/use-cases/banking", label: "Use case: Banking" },
      { rel: "collection", node: "use-cases/email", href: "/uadp/v1/pages/use-cases/email", label: "Use case: Email" },
      { rel: "collection", node: "use-cases/shopping", href: "/uadp/v1/pages/use-cases/shopping", label: "Use case: Shopping" },
      { rel: "collection", node: "vs/chrome", href: "/uadp/v1/pages/vs/chrome", label: "Astral vs Chrome" },
      { rel: "collection", node: "vs/arc", href: "/uadp/v1/pages/vs/arc", label: "Astral vs Arc" },
      { rel: "collection", node: "vs/dia", href: "/uadp/v1/pages/vs/dia", label: "Astral vs Dia" },
    ],
    release_manifest: downloads.release_manifest,
    items,
  };
  return new Response(JSON.stringify(body, null, 2), {
    headers: { "Content-Type": "application/json; charset=utf-8", "Content-Language": "en" },
  });
}
