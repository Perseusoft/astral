import { z } from 'zod';
import { closed } from './compat';
import { LangTagSchema, LANGUAGE_FLOOR } from './language';

// ---------------------------------------------------------------------------
// Navigation — how a service exposes more than one collection of itself, and
// how one object says "there is more here" (UADP_Flexibility.md §18, §21)
//
// Two pieces. `navigation` in the manifest is the map: named nodes, a tree,
// one endpoint per fetchable node, per-node language availability. `links`
// on an object or a response is the pointer: a closed set of relations, each
// followable with a single GET on the same origin. Neither is pagination —
// a cursor moves through ONE collection; a link moves BETWEEN them.
//
// The map also carries the publisher's MENU (§21): which few of its nodes are
// primary, in what order, and what each is called where a title will not fit.
// The menu is a list of references into the tree, never a second tree, so the
// two cannot disagree about what exists or what it is named. One entry of it
// may be the publisher's CALL TO ACTION (§22): the thing the menu most wants
// pressed, named as a role and never as a treatment, and at most one of them.
//
// Every object is `closed()`: the keys named here plus `$comment`. That is
// the vocabulary, stated once. A publisher lints against it as written
// (`lintBlock`); a client in the field reads it with `readBlock`, which drops
// and reports a key it has never seen rather than losing the block to it
// (§23). Nothing in this file decides how tolerant a reader is.
// ---------------------------------------------------------------------------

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
  /**
   * A node's `short_label` and its `i18n` translation: the word a menu, a tab
   * or a breadcrumb shows. A title has 120; a menu word that needs more than
   * 32 is a title. Mirrored as a literal in `language.ts` (which this module
   * imports, so it cannot import this); a test keeps the two equal.
   */
  short_label_chars_max: 32,
  description_chars_max: 300,
  sections_max: 32,
  tags_max: 24,
  href_chars_max: 2048,
  /** Most entries in `navigation.primary`. A menu is a selection; past this it is the sitemap, which the tree already is. */
  primary_max: 8,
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

/** A section id inside one node: `features`, `how_it_works`. No `/`: a section is not a node. */
export const SectionIdSchema = z.string().min(1).max(64).regex(/^[a-z0-9][a-z0-9_-]*$/);

export type SectionId = z.infer<typeof SectionIdSchema>;

export const SectionRefSchema = closed({
  id: SectionIdSchema,
  label: z.string().min(1).max(NAVIGATION_FLOOR.label_chars_max),
});

export type SectionRef = z.infer<typeof SectionRefSchema>;

export const NavigationNodeSchema = closed({
  id: NodeIdSchema,
  /** Human title, in the manifest's default language. Translatable via `i18n`. */
  label: z.string().min(1).max(NAVIGATION_FLOOR.label_chars_max),
  /**
   * What the node is called where a title will not fit — a menu, a tab, a
   * breadcrumb, a chip: "Features", not "Astral — The Agentic Browser". The
   * publisher's own menu word, in the manifest's default language; translatable
   * via `i18n`. Absent = `label` stands in, by the rule in `nodeShortLabel` (§21.2).
   */
  short_label: z.string().min(1).max(NAVIGATION_FLOOR.short_label_chars_max).optional(),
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

/**
 * What an entry is FOR in the menu (§22). Two values, and the second is
 * singular by its own definition:
 *   - `plain`           a destination. The default: what an entry is when it says nothing
 *   - `call_to_action`  the one entry the publisher most wants pressed — "Try it",
 *                       "Get the app", "Playground". At most one per menu, which
 *                       `NavigationSchema` enforces; a menu with two has not chosen
 *
 * This names a role the menu has, not a treatment. Whether the role is drawn
 * as a button, a detached chip, bolder type or a sentence read with a different
 * stress is the client's business. There is deliberately no third value and no
 * number: a `weight` or a `rank` is a sort order competing with the list's, and
 * a client handed two publishers' 3 and 7 can do nothing with them that it
 * cannot do with one word.
 */
export const MenuEmphasisSchema = z.enum(['plain', 'call_to_action']);

export type MenuEmphasis = z.infer<typeof MenuEmphasisSchema>;

/**
 * One entry of the publisher's menu: a node, or one named section of a node —
 * the web's `/#features`. It carries NO label of its own: what it is called is
 * the node's `short_label` (else `label`) or the section's `label`, resolved
 * by `primaryMenu`. A menu that could name things differently from the map
 * would be a second source of truth, and the one a publisher could shape.
 *
 * The one thing it may say about itself is its `emphasis` (§22): a fact about
 * the publisher's own menu — which entry is the call to action — not about the
 * place it points at, which is why it lives here and not on the node.
 */
export const PrimaryEntrySchema = closed({
  node: NodeIdSchema,
  /** A section of `node` (one of its `sections[].id`). The entry then means "this node, focused here". */
  section: SectionIdSchema.optional(),
  /** The entry's role in the menu (§22). Absent = `plain`. At most one `call_to_action` per menu. */
  emphasis: MenuEmphasisSchema.optional(),
});

export type PrimaryEntry = z.infer<typeof PrimaryEntrySchema>;

export const NavigationSchema = closed({
  /** The node to fetch when the user asks about the service in general. Must have an endpoint. */
  home: NodeIdSchema,
  nodes: z.array(NavigationNodeSchema).min(1).max(NAVIGATION_FLOOR.nodes_max),
  /**
   * The publisher's selection for a menu, in menu order (§21.3). Every entry
   * must resolve into `nodes`; nothing here exists that the tree does not.
   * Absent = the publisher made no selection and the client derives one from
   * the tree (§21.4). Present = these, and only these, are primary; every other
   * node stays in the tree and stays reachable. There is no per-entry weight,
   * width, icon or breakpoint: the publisher says what is primary and what it
   * is called; the client decides how much of it fits its own surface.
   */
  primary: z.array(PrimaryEntrySchema).min(1).max(NAVIGATION_FLOOR.primary_max).optional(),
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

  // The menu is references into the tree. A reference that does not resolve,
  // or resolves twice, is a disagreement between menu and map, and the schema
  // is where that is made impossible rather than left for each client to guess.
  const seenPrimary = new Set<string>();
  let callToAction: string | undefined;
  (nav.primary ?? []).forEach((p, i) => {
    const target = byId.get(p.node);
    if (!target) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['primary', i, 'node'], message: `primary entry ${p.node} is not a node` });
      return;
    }
    if (p.section !== undefined && !(target.sections ?? []).some((s) => s.id === p.section)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['primary', i, 'section'], message: `${p.node} has no section ${p.section}` });
      return;
    }
    const key = p.section === undefined ? p.node : `${p.node}#${p.section}`;
    if (seenPrimary.has(key)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['primary', i], message: `duplicate primary entry ${key}` });
    }
    seenPrimary.add(key);

    // A call to action is singular by definition — a menu with two has not
    // chosen, and a client cannot choose for it (§22.3) — and it is one press
    // to one place: a structural node is a heading over several, not a place.
    if (p.emphasis !== 'call_to_action') return;
    if (callToAction !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['primary', i, 'emphasis'],
        message: `a menu has at most one call to action; ${callToAction} already is`,
      });
      return;
    }
    callToAction = key;
    if (!target.endpoint) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['primary', i, 'emphasis'],
        message: `a call to action must lead somewhere; ${p.node} has no endpoint`,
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

// ---------------------------------------------------------------------------
// The menu — what is primary, and what it is called (§21)
// ---------------------------------------------------------------------------

/**
 * The translated strings for one node as the `i18n` overlay carries them
 * (§19.4). Structural on purpose: this module does not depend on the overlay
 * schema, and a caller may pass a subset.
 */
export interface NodeTranslation {
  label?: string;
  short_label?: string;
  /** section id → translated section label */
  sections?: Record<string, string>;
}

/**
 * The word for a node where a title will not fit (§21.2).
 *
 * Field first, then language: `short_label` (translated when the overlay
 * carries it, else as declared), and only when the node has none at all, the
 * title (translated when the overlay carries it, else as declared).
 *
 * Why not language first? Because a short label the publisher chose and did
 * not translate is, almost always, a word that is the same in every language —
 * a product name, "FAQ", "API", "Blog", "UADP" — and the overlay is allowed to
 * leave those alone. Preferring a translated *title* over an untranslated
 * *menu word* would make the menu's shape depend on the reader's language: one
 * entry a sentence, the rest words. One word left in the source language is
 * the smaller harm, and the tooltip carries the translated title anyway.
 */
export function nodeShortLabel(
  node: Pick<NavigationNode, 'label' | 'short_label'>,
  translated?: NodeTranslation | null,
): string {
  return translated?.short_label ?? node.short_label ?? translated?.label ?? node.label;
}

/** One resolved menu entry: the node, the section when the entry names one, what it is called, and its role. */
export interface MenuEntry {
  node: NavigationNode;
  section?: SectionRef;
  /** `nodeShortLabel` for a node entry; the section's label (translated when it is) for a section entry. */
  label: string;
  /**
   * The entry's role (§22), with the default already applied: `plain` unless
   * the publisher declared the call to action, and always `plain` in a derived
   * menu. Never undefined, so no consumer has to remember what absence means.
   */
  emphasis: MenuEmphasis;
}

export interface PrimaryMenu {
  entries: MenuEntry[];
  /** True when the manifest declared `primary`; false when the entries were derived from the tree (§21.4). */
  declared: boolean;
}

/**
 * The publisher's menu, resolved against the tree and the overlay for one
 * language, in the publisher's order.
 *
 * When `primary` is absent the menu is DERIVED, and derived one way only, so
 * that two clients reading the same manifest draw the same bar: the direct
 * children of `home`, in declaration order, each as a node entry. A derived
 * menu is a guess the spec makes once rather than a guess every client makes
 * differently; `declared: false` lets a client say so or draw it more quietly.
 *
 * Every entry of a declared `primary` resolves, because `NavigationSchema`
 * refused the block otherwise; the lookups here cannot miss on parsed input.
 * For the same reason at most one entry comes back as the `call_to_action`.
 */
export function primaryMenu(nav: Navigation, translations?: Record<string, NodeTranslation> | null): PrimaryMenu {
  const byId = new Map(nav.nodes.map((n) => [n.id, n] as const));
  const entryFor = (p: PrimaryEntry): MenuEntry | null => {
    const node = byId.get(p.node);
    if (!node) return null;
    const translated = translations?.[node.id];
    const emphasis: MenuEmphasis = p.emphasis ?? 'plain';
    if (p.section === undefined) return { node, label: nodeShortLabel(node, translated), emphasis };
    const section = (node.sections ?? []).find((s) => s.id === p.section);
    if (!section) return null;
    return { node, section, label: translated?.sections?.[section.id] ?? section.label, emphasis };
  };

  if (nav.primary !== undefined) {
    const entries: MenuEntry[] = [];
    for (const p of nav.primary) {
      const e = entryFor(p);
      if (e) entries.push(e);
    }
    return { entries, declared: true };
  }

  // A derived menu has no call to action: the tree does not say which child
  // of home the publisher most wants pressed, and guessing one would be the
  // client inventing the publisher's intent (§22.4).
  const entries = nodeChildren(nav, nav.home).map((node) => ({
    node,
    label: nodeShortLabel(node, translations?.[node.id]),
    emphasis: 'plain' as const,
  }));
  return { entries, declared: false };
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
