import { z } from 'zod';
import { LangTagSchema, LANGUAGE_FLOOR } from './language';

// ---------------------------------------------------------------------------
// Navigation — how a service exposes more than one collection of itself, and
// how one object says "there is more here" (UADP_Flexibility.md §18)
//
// Two pieces. `navigation` in the manifest is the map: named nodes, a tree,
// one endpoint per fetchable node, per-node language availability. `links`
// on an object or a response is the pointer: a closed set of relations, each
// followable with a single GET on the same origin. Neither is pagination —
// a cursor moves through ONE collection; a link moves BETWEEN them.
// Every object is `.strict()`; `$comment` is the one tolerated extra.
// ---------------------------------------------------------------------------

/** Build a closed object: declared keys plus an optional `$comment`, nothing else. */
function closed<T extends z.ZodRawShape>(shape: T) {
  return z.object({ $comment: z.string().optional(), ...shape }).strict();
}

// ---------------------------------------------------------------------------
// NAVIGATION_FLOOR — the numbers the spec fixes and every client enforces
//
// Normative (UADP_Flexibility.md §18.8). A client MAY be stricter; it MUST
// NOT be looser. They live next to the schema so renderer and spec agree.
// ---------------------------------------------------------------------------

export const NAVIGATION_FLOOR = {
  /** Most nodes one manifest may declare. */
  nodes_max: 256,
  /** Deepest node (root = 1). */
  depth_max: 4,
  /** Most links one object or response may carry. */
  links_per_object_max: 16,
  /** Most link hops a client follows on its own initiative for one user request. */
  auto_follow_hops_max: 2,
  id_chars_max: 64,
  label_chars_max: 120,
  description_chars_max: 300,
  sections_max: 32,
  tags_max: 24,
  href_chars_max: 2048,
} as const;

export type NavigationFloor = typeof NAVIGATION_FLOOR;

// ---------------------------------------------------------------------------
// Identifiers and hrefs
// ---------------------------------------------------------------------------

/** `index`, `use-cases/banking`, `vs/chrome`: lower-case slugs, `/` between levels. */
export const NodeIdSchema = z
  .string()
  .min(1)
  .max(NAVIGATION_FLOOR.id_chars_max)
  .regex(/^[a-z0-9][a-z0-9_-]*(\/[a-z0-9][a-z0-9_-]*)*$/, 'node id must be a slug path like use-cases/banking');

export type NodeId = z.infer<typeof NodeIdSchema>;

/**
 * An absolute path on the service (`/uadp/v1/pages/manifesto`): no query, no
 * fragment, no origin — and, which a leading slash does NOT give you for free,
 * no way to name a different origin. `//evil.example/x` begins with a slash and
 * is another origin; `/\evil.example/x` is too, because the URL parser treats
 * the backslash as a separator. `(?!\/)` and the excluded `\` refuse both, the
 * same spelling `MarkPathSchema` uses for the same reason (§20.3).
 *
 * A path has no origin, so the schema cannot make one same-origin; what it can
 * do — and what a schema whose whole job is "this is on the service" must do —
 * is refuse every form that names another.
 */
export const EndpointPathSchema = z
  .string()
  .min(1)
  .max(NAVIGATION_FLOOR.href_chars_max)
  .regex(/^\/(?!\/)[^\s?#\\]*$/, 'endpoint must be an absolute path on the service, without query, fragment or origin');

export type EndpointPath = z.infer<typeof EndpointPathSchema>;

/**
 * Where a link points: a path on the service, or an absolute http(s) URL.
 *
 * The path branch carries the same guard as `EndpointPathSchema`: a
 * protocol-relative `//host/x` is not a path, it is another origin wearing a
 * leading slash, and a link to another origin has to be written as one with its
 * scheme visible. The schema still cannot know the service's origin;
 * `linkIsSameOrigin` does, and the client MUST apply it before following
 * anything automatically (§18.5).
 */
export const LinkHrefSchema = z
  .string()
  .min(1)
  .max(NAVIGATION_FLOOR.href_chars_max)
  .regex(/^(\/(?!\/)[^\s\\]*|https?:\/\/[^\s\\]+)$/, 'href must be an absolute path on the service or an http(s) URL');

export type LinkHref = z.infer<typeof LinkHrefSchema>;

const UadpTypeNameSchema = z.string().regex(/^uadp:[a-z_]+$/);

// ---------------------------------------------------------------------------
// Links — the pointer
// ---------------------------------------------------------------------------

/**
 * Closed relation vocabulary, after RFC 8288 where a web relation fits:
 *   - `up`          the collection this object belongs to
 *   - `collection`  another collection worth fetching ("there is more here")
 *   - `item`        one specific object (use `id` to name it inside `href`)
 *   - `next`/`prev` the sibling in an ordered sequence (a flow step, a chapter)
 *   - `related`     editorially related content, same service
 *   - `alternate`   the same thing in another language (`hreflang` required)
 *   - `canonical`   the human-facing page for this object or collection
 *   - `detail`      the full form of a summarised object
 */
export const LinkRelSchema = z.enum(['up', 'collection', 'item', 'next', 'prev', 'related', 'alternate', 'canonical', 'detail']);

export type LinkRel = z.infer<typeof LinkRelSchema>;

export const LinkSchema = closed({
  rel: LinkRelSchema,
  /** Always present: every link is followable with one GET. */
  href: LinkHrefSchema,
  /** The navigation node `href` lands on, when it is one. Gives the agent the map position. */
  node: NodeIdSchema.optional(),
  /** For `item`, `next`, `prev`, `detail`: the target object's `id` inside the response at `href`. */
  id: z.string().min(1).max(128).optional(),
  /** Short human text for the link, in the object's `lang`. */
  label: z.string().min(1).max(NAVIGATION_FLOOR.label_chars_max).optional(),
  /** Language of the target. Required for `alternate`. */
  hreflang: LangTagSchema.optional(),
  /** What the target returns, when known. */
  uadp_type: UadpTypeNameSchema.optional(),
}).superRefine((l, ctx) => {
  if (l.rel === 'alternate' && l.hreflang === undefined) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['hreflang'], message: 'an alternate link must say which language it is' });
  }
});

export type Link = z.infer<typeof LinkSchema>;

export const LinksSchema = z.array(LinkSchema).max(NAVIGATION_FLOOR.links_per_object_max);

export type Links = z.infer<typeof LinksSchema>;

/**
 * Whether a link may be followed automatically: only when it lands on the
 * manifest's `base_url` origin. Anything else is shown as an outbound URL,
 * never fetched on the agent's own initiative (§18.5).
 *
 * The answer comes from resolving the href against the base with the URL
 * parser, never from its first character. "Starts with `/`, therefore local"
 * is precisely how this goes wrong: `//evil.example/x` and `/\evil.example/x`
 * both start with a slash and both resolve to another host — which is what the
 * client's own fetch would do with them, so it is what the predicate has to
 * reason about.
 *
 * The one string test left is a shape gate, not an origin decision. Resolution
 * is generous: it would read `not a url` as a relative path on the service and
 * call it same-origin. `LinkHrefSchema` admits only an absolute path or an
 * absolute http(s) URL, and this agrees with it rather than quietly widening
 * what counts as followable.
 */
export function linkIsSameOrigin(href: string, baseUrl: string): boolean {
  const isPathShaped = href.startsWith('/');
  const isUrlShaped = /^https?:\/\//i.test(href);
  if (!isPathShaped && !isUrlShaped) return false;
  try {
    const base = new URL(baseUrl);
    if (base.protocol !== 'http:' && base.protocol !== 'https:') return false;
    const target = new URL(href, base);
    return target.protocol === base.protocol && target.host === base.host;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Navigation nodes — the map
// ---------------------------------------------------------------------------

const SectionRefSchema = closed({
  id: z.string().min(1).max(64).regex(/^[a-z0-9][a-z0-9_-]*$/),
  label: z.string().min(1).max(NAVIGATION_FLOOR.label_chars_max),
});

export const NavigationNodeSchema = closed({
  id: NodeIdSchema,
  /** Human title, in the manifest's default language. Translatable via `i18n`. */
  label: z.string().min(1).max(NAVIGATION_FLOOR.label_chars_max),
  /** One line for routing and for listing. Translatable via `i18n`. */
  description: z.string().min(1).max(NAVIGATION_FLOOR.description_chars_max).optional(),
  /** Where the node's objects are fetched. A node without one is structural and must have children. */
  endpoint: EndpointPathSchema.optional(),
  /** The human page this node corresponds to, for `canonical` and for "open on the web". */
  canonical: LinkHrefSchema.optional(),
  /** Parent node id. Absent = top level. Order among siblings is array order. */
  parent: NodeIdSchema.optional(),
  /** Languages THIS node's content exists in. Absent = the manifest's `languages.content`. */
  languages: z.array(LangTagSchema).min(1).max(LANGUAGE_FLOOR.content_languages_max).optional(),
  /** Types the endpoint returns. */
  returns: z.array(UadpTypeNameSchema).min(1).max(16).optional(),
  /** Ordered named groups inside the collection (`ext.<slug>.section` values). */
  sections: z.array(SectionRefSchema).min(1).max(NAVIGATION_FLOOR.sections_max).optional(),
  /** Agent-facing: when this node answers the user. Same idiom as `rendering.config.sections[].focus_when`. */
  focus_when: z.string().min(1).max(NAVIGATION_FLOOR.description_chars_max).optional(),
  /** Routing keywords, any language. Same role as `search.domain_tags`, per node. */
  tags: z.array(z.string().min(1).max(32)).min(1).max(NAVIGATION_FLOOR.tags_max).optional(),
});

export type NavigationNode = z.infer<typeof NavigationNodeSchema>;

export const NavigationSchema = closed({
  /** The node to fetch when the user asks about the service in general. Must have an endpoint. */
  home: NodeIdSchema,
  nodes: z.array(NavigationNodeSchema).min(1).max(NAVIGATION_FLOOR.nodes_max),
}).superRefine((nav, ctx) => {
  const byId = new Map<string, NavigationNode>();
  nav.nodes.forEach((n, i) => {
    if (byId.has(n.id)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['nodes', i, 'id'], message: `duplicate node id ${n.id}` });
    }
    byId.set(n.id, n);
  });

  const home = byId.get(nav.home);
  if (!home) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['home'], message: `home ${nav.home} is not a node` });
  } else if (!home.endpoint) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['home'], message: 'home must have an endpoint' });
  }

  const children = new Map<string, number>();
  nav.nodes.forEach((n, i) => {
    if (n.parent === undefined) return;
    if (n.parent === n.id) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['nodes', i, 'parent'], message: 'a node cannot be its own parent' });
      return;
    }
    if (!byId.has(n.parent)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['nodes', i, 'parent'], message: `parent ${n.parent} is not a node` });
      return;
    }
    children.set(n.parent, (children.get(n.parent) ?? 0) + 1);
  });

  nav.nodes.forEach((n, i) => {
    // depth and cycles
    let depth = 1;
    const seen = new Set<string>([n.id]);
    let cur = n.parent;
    while (cur !== undefined) {
      if (seen.has(cur)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['nodes', i, 'parent'], message: `cycle through ${cur}` });
        break;
      }
      seen.add(cur);
      depth += 1;
      cur = byId.get(cur)?.parent;
    }
    if (depth > NAVIGATION_FLOOR.depth_max) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['nodes', i],
        message: `node deeper than ${NAVIGATION_FLOOR.depth_max}`,
      });
    }
    if (!n.endpoint && !(children.get(n.id) ?? 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['nodes', i],
        message: `${n.id} has neither an endpoint nor children`,
      });
    }
  });
});

export type Navigation = z.infer<typeof NavigationSchema>;

// ---------------------------------------------------------------------------
// Tree helpers
// ---------------------------------------------------------------------------

/** Direct children of `id`, in declaration order. */
export function nodeChildren(nav: Navigation, id: string): NavigationNode[] {
  return nav.nodes.filter((n) => n.parent === id);
}

/** Ancestors of `id`, nearest first. Empty for a top-level node or an unknown id. */
export function nodeAncestors(nav: Navigation, id: string): NavigationNode[] {
  const byId = new Map(nav.nodes.map((n) => [n.id, n] as const));
  const out: NavigationNode[] = [];
  let cur = byId.get(id)?.parent;
  while (cur !== undefined && out.length < NAVIGATION_FLOOR.depth_max) {
    const n = byId.get(cur);
    if (!n) break;
    out.push(n);
    cur = n.parent;
  }
  return out;
}

/**
 * Languages a node's content exists in: its own list, else the manifest's.
 * This is what a client checks BEFORE fetching, so that "this exists only in
 * English" is known up front rather than discovered from a mismatched reply.
 */
export function nodeLanguages(node: Pick<NavigationNode, 'languages'>, manifestContent: readonly string[]): readonly string[] {
  return node.languages ?? manifestContent;
}

/**
 * Manifest-level consistency between `navigation` and `languages`: a node
 * may not promise a language the service does not declare. Returns human
 * messages; empty means consistent.
 */
export function checkNavigationLanguages(nav: Navigation, content: readonly string[]): string[] {
  const issues: string[] = [];
  const declared = new Set(content);
  for (const n of nav.nodes) {
    for (const l of n.languages ?? []) {
      if (!declared.has(l)) issues.push(`node ${n.id} lists ${l}, which languages.content does not declare`);
    }
  }
  return issues;
}
