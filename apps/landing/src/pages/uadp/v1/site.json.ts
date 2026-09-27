/**
 * GET /uadp/v1/site — every collection of the service in one UADP+JSON feed.
 *
 * Astro static endpoint, built once into `dist/uadp/v1/site.json`. It is the
 * union of the index feed (`page.json.ts`) and the ten per-page files under
 * `public/uadp/v1/pages/**`, in navigation order. nginx aliases
 * `/uadp/v1/search` to this output: the service is static, so "search"
 * returns the whole site for any `q` and the agent filters client-side.
 *
 * Every object keeps its own `links` (`up` names the page it came from) and
 * `ext.astral.page`, so the mix stays attributable after concatenation.
 * The envelope carries no `node`: this feed is not one navigation node, it is
 * all of them.
 */
import { GET as getPage } from "./page.json";
import manifesto from "../../../../public/uadp/v1/pages/manifesto.json";
import uadp from "../../../../public/uadp/v1/pages/uadp.json";
import agenticBrowser from "../../../../public/uadp/v1/pages/agentic-browser.json";
import playground from "../../../../public/uadp/v1/pages/playground.json";
import banking from "../../../../public/uadp/v1/pages/use-cases/banking.json";
import email from "../../../../public/uadp/v1/pages/use-cases/email.json";
import shopping from "../../../../public/uadp/v1/pages/use-cases/shopping.json";
import chrome from "../../../../public/uadp/v1/pages/vs/chrome.json";
import arc from "../../../../public/uadp/v1/pages/vs/arc.json";
import dia from "../../../../public/uadp/v1/pages/vs/dia.json";

interface UadpFeedFile {
  node?: string;
  items: unknown[];
}

// Navigation order — the same order as `navigation.nodes` in the manifest.
const pages: UadpFeedFile[] = [manifesto, uadp, agenticBrowser, playground, banking, email, shopping, chrome, arc, dia];

export async function GET() {
  const index = (await getPage().json()) as UadpFeedFile & { release_manifest?: unknown };
  const items = [...index.items, ...pages.flatMap((p) => p.items)];
  const body = {
    $comment:
      "Static UADP+JSON feed assembled at build time: the index feed plus every page under apps/landing/public/uadp/v1/pages/**. Group by ext.astral.page, then ext.astral.section, sort by ext.astral.order. Each object's links[rel=up] names its page. No auth, no server-side filtering.",
    type: "uadp:feed",
    uadp_version: "1.0",
    service_id: "astral",
    lang: "en",
    total: items.length,
    links: [
      { rel: "canonical", href: "https://astral.perseusoft.tech/" },
      { rel: "collection", node: "index", href: "/uadp/v1/page", label: "Astral — The Agentic Browser" },
    ],
    release_manifest: index.release_manifest,
    items,
  };
  return new Response(JSON.stringify(body, null, 2), {
    headers: { "Content-Type": "application/json; charset=utf-8", "Content-Language": "en" },
  });
}
