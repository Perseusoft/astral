/**
 * Turning a service's declared navigation into a list a person can act on.
 *
 * A service says "there is more of me here" in two places, and they are not
 * interchangeable (§18):
 *
 *   - the manifest's `navigation` — the MAP. Named nodes, parents, one endpoint
 *     per fetchable node, per-node language availability. Complete, ordered,
 *     and the only source that can say "this page does not exist in Spanish"
 *     *before* anything is fetched.
 *   - an object's or a response's `links[]` — the POINTERS. A closed relation
 *     vocabulary, each entry followable with one GET. Partial by nature: a link
 *     names a destination, never the shape of the whole service.
 *
 * This module takes whichever of the two arrived and produces one ordered menu.
 * It is deliberately a pure function over data — no fetching, no Solid, no DOM —
 * because every interesting decision here (what counts as a place, what order
 * they go in, which of them the user can actually read) is a judgement about
 * the data, and a judgement about data belongs somewhere a test can see it.
 *
 * Three rules it will not break:
 *
 *   1. **Nothing is invented.** A node with no declared languages produces a
 *      destination with no language claim, not a destination claimed to be in
 *      the user's language. `readable` defaults to true precisely so that
 *      "unknown" renders as silence rather than as a warning the data does not
 *      support.
 *   2. **The service's own words stay the service's.** Labels and descriptions
 *      are forwarded verbatim (through the manifest's `i18n` overlay when it has
 *      one). Every sentence the CLIENT says about them is an `rt()` key in the
 *      component, never a string composed here. A node has two such words — its
 *      title and its menu word (§21.2) — and this module decides which surface
 *      is given which, never manufacturing one by cutting the other down.
 *   3. **Order is the service's.** Declaration order inside the manifest is the
 *      author's ordering of their own site; re-sorting it alphabetically would
 *      throw away the one piece of editorial intent the format carries.
 */

import {
  I18nOverlaySchema,
  LinkSchema,
  NAVIGATION_FLOOR,
  NavigationSchema,
  negotiateLanguage,
  nodeLanguages,
  nodeShortLabel,
  primaryMenu,
  readBlock,
  type I18nOverlayLang,
  type IgnoredKey,
  type Link,
  type LinkRel,
  type MenuEntry,
  type Navigation,
  type NavigationNode,
} from '@astral/uadp-core';

// ---------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------

/** One place the user can go, already resolved for language and label. */
export interface NavDestination {
  /** Stable list key. The node id when there is one, else the href. `node#section` for a section entry. */
  key: string;
  /** The navigation node this lands on, when the service named one. */
  node?: string;
  /**
   * The named part of `node` this entry points at (§21.3): the web's `/#features`.
   * Only set on menu entries the publisher declared with a `section`; the
   * destination is still fetched as its node.
   */
  section?: string;
  /** What the user reads. The service's text, overlay-translated when offered. */
  label: string;
  /**
   * The page's own title, when `label` is not it.
   *
   * A menu word and a title are two different strings about one place (§21.2),
   * and both have somewhere they belong: the word goes in the bar, the title
   * goes in the tooltip, in the accessible name and in the question a press
   * composes. Absent when the two are the same string, so `title ?? label` is
   * always the title and nothing has to remember which kind of entry this is.
   */
  title?: string;
  /** One line of the service's own copy, when it published one. */
  description?: string;
  /** Where the node's data lives, as the service wrote it. Never fetched here. */
  href?: string;
  /** The human page for this node, for "open it on the web". */
  canonical?: string;
  /**
   * Extra indent INSIDE its group. 0 for a top-level entry or a direct child of
   * a structural node (the group heading already places those); 1 for anything
   * deeper, which the floor allows up to four levels of and which flattens here
   * rather than growing a fourth indent nobody can follow in a 320px panel.
   */
  depth: 0 | 1;
  /** Languages this destination's content exists in. Empty = nobody said. */
  languages: readonly string[];
  /**
   * Whether the user's language is among them.
   *
   * True when nothing is known, which is the conservative direction here: the
   * alternative is marking every destination of every service that does not
   * publish a `languages` block as unavailable, which would be a claim we cannot
   * support and would train the reader to ignore the mark that matters.
   */
  readable: boolean;
  /** The language the user would actually be served. Only set when unreadable. */
  servedLanguage?: string;
  /** Where this destination was learnt. */
  from: 'navigation' | 'links';
  /** The relation, for links-derived destinations. */
  rel?: LinkRel;
}

/** A run of destinations under one heading. `label: null` = no heading. */
export interface NavGroup {
  key: string;
  label: string | null;
  items: NavDestination[];
}

/**
 * The publisher's menu — what a bar draws (§21).
 *
 * Separate from `groups` because they answer different questions. `groups` is
 * "everything this service published", in Astral's own list, by title. This is
 * "the few things the publisher put in its menu", in menu order, by menu word.
 * The landing publishes thirteen nodes and puts five entries in its bar; one
 * model that tried to be both would have to pick, and whichever it picked the
 * other surface would be wrong.
 */
export interface PrimaryMenuModel {
  /** In the publisher's order, already stripped of the page the reader is on. */
  entries: NavDestination[];
  /**
   * The page the reader is on, as the bar would name it — its menu word, not
   * its title. Stated in the bar, never offered (§21.4).
   */
  current: NavDestination | null;
  /**
   * True when the manifest declared `navigation.primary`. False when these
   * entries were derived — from the tree (§21.4) or, with no map at all, from
   * the links that happened to arrive. A derived menu is a guess, and a client
   * may say so by drawing it more quietly.
   */
  declared: boolean;
}

export interface ServiceMenu {
  groups: NavGroup[];
  /** How many destinations there are in total — what the header badge counts. */
  count: number;
  /** The node the panel is currently showing, when the response said which. */
  current: NavDestination | null;
  /** The publisher's menu, by menu word, for a bar. */
  primary: PrimaryMenuModel;
  /** True when the manifest's map was available, false when links alone were. */
  mapped: boolean;
  /**
   * What this client did not understand in the map and the overlay, and
   * therefore read past (§23.5).
   *
   * Paths are prefixed with the block they came from — `navigation.nodes[3].x`,
   * `i18n.es.navigation.home.y` — because a reader of this list is looking at a
   * manifest, not at a parse, and "which block" is the first thing they need.
   *
   * It is a statement about the CLIENT, never about the service: from here a
   * field a newer spec added and a publisher's typo look identical, and only
   * the publisher's lint can tell them apart. Never a reason to draw the menu
   * differently or to say anything to the reader.
   */
  ignored: IgnoredKey[];
}

export interface ServiceMenuInput {
  /** The manifest's `navigation` block, verbatim and unvalidated. */
  navigation?: unknown;
  /** The manifest's `i18n` block, verbatim and unvalidated. */
  i18n?: unknown;
  /** `languages.content` from the manifest, or the client's best honest floor. */
  contentLanguages?: readonly string[];
  /** The response envelope's `links`, verbatim. */
  responseLinks?: unknown;
  /** Every item's `links`, in item order. Merged and de-duplicated. */
  itemLinks?: readonly unknown[];
  /** The node this response came from (`node` on the envelope). */
  currentNode?: string;
  /** The user's language tag. Decides `readable` and picks the overlay. */
  userLanguage: string;
}

const EMPTY_MENU: ServiceMenu = {
  groups: [],
  count: 0,
  current: null,
  primary: { entries: [], current: null, declared: false },
  mapped: false,
  ignored: [],
};

// ---------------------------------------------------------------------------
// Parsing — every input is service-controlled, so nothing is trusted
// ---------------------------------------------------------------------------

/**
 * Somewhere to put what the reader did not understand, as it reads.
 *
 * A sink rather than a return value because three readers feed it and the menu
 * is built from their outputs, not from a tuple threaded through every call.
 * `block` is what the manifest calls the thing, so a report says
 * `navigation.nodes[3].x` and not `nodes[3].x` — the latter is a sentence about
 * a parse, and the person reading it is looking at a manifest.
 */
function collect(into: IgnoredKey[], block: string, ignored: readonly IgnoredKey[]): void {
  for (const k of ignored) into.push({ ...k, path: [block, ...k.path] });
}

/**
 * The navigation block, or null.
 *
 * All-or-nothing on purpose, unlike links below: `NavigationSchema` refuses
 * cycles, unknown parents and orphan nodes, and half a tree whose parents do
 * not resolve is not a map — it is a list that would silently lose whole
 * branches. Falling back to the links path shows fewer places but never a
 * wrong shape.
 *
 * `readBlock`, not the schema directly (§23.1): this is a client in the field,
 * and the manifest it is reading may have been written against a newer
 * vocabulary than this build knows. A key or a word this client has never seen
 * costs that key or that word — never the map.
 */
function parseNavigation(raw: unknown, ignored: IgnoredKey[]): Navigation | null {
  if (raw === null || typeof raw !== 'object') return null;
  const reading = readBlock(NavigationSchema, raw);
  collect(ignored, 'navigation', reading.ignored);
  return reading.ok ? reading.data : null;
}

/**
 * Links, entry by entry.
 *
 * Deliberately NOT all-or-nothing: `links` is a flat array of independent
 * pointers, so one malformed entry says nothing about the other nine. Dropping
 * the whole array because a service typed one `rel` wrong would hide nine good
 * destinations to punish one bad one.
 *
 * Read tolerantly for the same reason as the map above, and it matters as much
 * here: a pointer is one object, so one key from a newer spec used to cost the
 * whole destination, silently, with the other nine looking fine.
 */
function parseLinks(raw: unknown, ignored: IgnoredKey[] = []): Link[] {
  if (!Array.isArray(raw)) return [];
  const out: Link[] = [];
  raw.slice(0, NAVIGATION_FLOOR.links_per_object_max).forEach((entry, i) => {
    const reading = readBlock(LinkSchema, entry);
    collect(ignored, 'links', reading.ignored.map((k) => ({ ...k, path: [i, ...k.path] })));
    if (reading.ok) out.push(reading.data);
  });
  return out;
}

/** The overlay for the user's language, by RFC 4647 basic filtering. */
function overlayFor(raw: unknown, userLanguage: string, ignored: IgnoredKey[]): I18nOverlayLang | null {
  if (raw === null || typeof raw !== 'object') return null;
  const reading = readBlock(I18nOverlaySchema, raw);
  collect(ignored, 'i18n', reading.ignored);
  if (!reading.ok) return null;
  const tags = Object.keys(reading.data);
  if (tags.length === 0) return null;
  const match = negotiateLanguage([userLanguage], tags, '');
  return match ? (reading.data[match] ?? null) : null;
}

// ---------------------------------------------------------------------------
// Language availability
// ---------------------------------------------------------------------------

/**
 * Can the user read what is behind this destination, and if not, in what.
 *
 * This is the whole reason `navigation` carries per-node `languages`: the
 * answer is known BEFORE the fetch, so a page that exists only in English can
 * say so in the menu instead of arriving as a surprise. An empty list is
 * "nobody said" and never "no".
 */
function availability(
  languages: readonly string[],
  userLanguage: string,
): { readable: boolean; servedLanguage?: string } {
  if (languages.length === 0) return { readable: true };
  const match = negotiateLanguage([userLanguage], languages, '');
  if (match) return { readable: true };
  return { readable: false, servedLanguage: languages[0] };
}

// ---------------------------------------------------------------------------
// The manifest path — the map
// ---------------------------------------------------------------------------

/** A node with no endpoint is structural: it exists to hold its children. */
function isStructural(node: NavigationNode): boolean {
  return node.endpoint === undefined;
}

interface NodeContext {
  overlay: I18nOverlayLang | null;
  contentLanguages: readonly string[];
  userLanguage: string;
}

/**
 * Which of a node's two names this destination is being read by.
 *
 * `title` — the page's own title, for Astral's list and for every tooltip.
 * `menu`  — the publisher's menu word (`short_label`, else the title, whole),
 *           for a bar, resolved by `nodeShortLabel` and never by cutting a
 *           title down to length: §21.2 forbids it, and it is how "Agentic
 *           Banking — Your Finances…" came to be on screen.
 */
type NameStyle = 'title' | 'menu';

function destinationFromNode(
  node: NavigationNode,
  ctx: NodeContext,
  depth: 0 | 1,
  style: NameStyle = 'title',
): NavDestination {
  const translated = ctx.overlay?.navigation?.[node.id];
  const languages = nodeLanguages(node, ctx.contentLanguages);
  const description = translated?.description ?? node.description;
  const title = translated?.label ?? node.label;
  const label = style === 'menu' ? nodeShortLabel(node, translated) : title;
  return {
    key: node.id,
    node: node.id,
    label,
    ...(label === title ? {} : { title }),
    ...(description ? { description } : {}),
    ...(node.endpoint ? { href: node.endpoint } : {}),
    ...(node.canonical ? { canonical: node.canonical } : {}),
    depth,
    languages,
    ...availability(languages, ctx.userLanguage),
    from: 'navigation',
  };
}

/**
 * One entry of the publisher's menu as a destination.
 *
 * A section entry is its node — same endpoint, same canonical page, same
 * language availability — wearing the section's name and carrying the section
 * id, exactly as `/#features` is `/`. It gets a key of its own because two
 * sections of one node are two entries in the bar and would otherwise collide.
 */
function destinationFromMenuEntry(entry: MenuEntry, ctx: NodeContext): NavDestination {
  const base = destinationFromNode(entry.node, ctx, 0, 'menu');
  if (!entry.section) return base;
  return {
    ...base,
    key: `${entry.node.id}#${entry.section.id}`,
    section: entry.section.id,
    label: entry.label,
    title: base.title ?? base.label,
  };
}

/**
 * The publisher's menu, resolved for this reader and this panel.
 *
 * Two rules the tree walk above does not have:
 *
 *   - **Menu words, not titles.** Every entry is named by `nodeShortLabel`, or
 *     by its section's label. That is the whole point of §21 and the one thing
 *     this bar exists to show.
 *   - **The page you are on is stated, not offered** — the same rule the list
 *     has always had, and it applies to the NODE. A section of the current node
 *     stays in the bar: `/#features` while reading `/` is not the page you are
 *     on, it is a part of it, and a site's own bar keeps it pressable.
 */
function primaryFromNavigation(
  nav: Navigation,
  ctx: NodeContext,
  currentNode: string | undefined,
): PrimaryMenuModel {
  const menu = primaryMenu(nav, ctx.overlay?.navigation ?? null);
  const entries: NavDestination[] = [];
  let current: NavDestination | null = null;

  for (const entry of menu.entries) {
    const destination = destinationFromMenuEntry(entry, ctx);
    if (entry.section === undefined && entry.node.id === currentNode) {
      current ??= destination;
      continue;
    }
    entries.push(destination);
  }

  // The reader can be on a page the publisher did not put in its menu — the
  // manifesto, a comparison — and the bar still has to say where they are.
  if (current === null && currentNode !== undefined) {
    const node = nav.nodes.find((n) => n.id === currentNode);
    if (node) current = destinationFromNode(node, ctx, 0, 'menu');
  }

  return { entries, current, declared: menu.declared };
}

/**
 * Walk the map into ordered groups.
 *
 * The home node anchors the list rather than heading it: it is where the user
 * already is (or one click from it), and a menu whose first entry is a heading
 * containing everything is a tree control, not a menu.
 *
 * Then, in the service's own declaration order, each child of home is either a
 * destination — appended to the current unlabelled run — or a structural node,
 * which closes that run and opens a group of its own. Order is preserved
 * exactly, which matters: a site's menu order is editorial, and re-sorting it
 * would be the client overruling the author about their own site.
 */
function groupsFromNavigation(
  nav: Navigation,
  ctx: { overlay: I18nOverlayLang | null; contentLanguages: readonly string[]; userLanguage: string },
): NavGroup[] {
  const childrenOf = new Map<string, NavigationNode[]>();
  const roots: NavigationNode[] = [];
  for (const node of nav.nodes) {
    if (node.parent === undefined) {
      roots.push(node);
      continue;
    }
    const siblings = childrenOf.get(node.parent);
    if (siblings) siblings.push(node);
    else childrenOf.set(node.parent, [node]);
  }

  const groups: NavGroup[] = [];
  const seen = new Set<string>();
  let run: NavDestination[] = [];

  const flushRun = (): void => {
    if (run.length === 0) return;
    groups.push({ key: `run-${groups.length}`, label: null, items: run });
    run = [];
  };

  /** Everything under a structural node, flattened to at most one extra indent. */
  const descend = (parentId: string, into: NavDestination[], depth: 0 | 1): void => {
    for (const child of childrenOf.get(parentId) ?? []) {
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      if (!isStructural(child)) into.push(destinationFromNode(child, ctx, depth));
      descend(child.id, into, 1);
    }
  };

  const walk = (parentId: string): void => {
    for (const child of childrenOf.get(parentId) ?? []) {
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      if (isStructural(child)) {
        flushRun();
        const items: NavDestination[] = [];
        descend(child.id, items, 0);
        if (items.length > 0) {
          const translated = ctx.overlay?.navigation?.[child.id];
          groups.push({ key: child.id, label: translated?.label ?? child.label, items });
        }
        continue;
      }
      run.push(destinationFromNode(child, ctx, 0));
      walk(child.id);
    }
  };

  seen.add(nav.home);
  walk(nav.home);

  // Anything the home node does not reach still belongs in the menu: a service
  // may publish a second top-level tree, and silently hiding it would be the
  // client deciding which of the author's pages count.
  for (const root of roots) {
    if (seen.has(root.id)) continue;
    seen.add(root.id);
    if (!isStructural(root)) run.push(destinationFromNode(root, ctx, 0));
    walk(root.id);
  }
  flushRun();

  return groups;
}

// ---------------------------------------------------------------------------
// The links path — the pointers
// ---------------------------------------------------------------------------

/**
 * Relations that mean "another collection of this service".
 *
 * `up` and `collection` only. The rest of the vocabulary is about ONE object —
 * its detail form, its siblings in a sequence, its page on the web — and those
 * belong next to that object (`objectLinks` below), not in a service-wide menu
 * where they would be attributed to the whole panel.
 */
const MENU_RELS: readonly LinkRel[] = ['up', 'collection'];

/** `use-cases/banking` → `Banking`, for a link that did not carry a label. */
function prettifyNodeId(id: string): string {
  const last = id.split('/').pop() ?? id;
  return last
    .split(/[-_]/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

function destinationFromLink(
  link: Link,
  ctx: { contentLanguages: readonly string[]; userLanguage: string },
): NavDestination {
  // `hreflang` is a statement about THIS target; the manifest's content
  // languages are a statement about the service. The narrower one wins, and
  // when neither exists the destination simply makes no language claim.
  const languages = link.hreflang ? [link.hreflang] : ctx.contentLanguages;
  return {
    key: link.node ?? link.href,
    ...(link.node ? { node: link.node } : {}),
    label: link.label ?? (link.node ? prettifyNodeId(link.node) : link.href),
    href: link.href,
    depth: 0,
    languages,
    ...availability(languages, ctx.userLanguage),
    from: 'links',
    rel: link.rel,
  };
}

// ---------------------------------------------------------------------------
// The menu
// ---------------------------------------------------------------------------

/**
 * Build one ordered menu out of whatever the service published.
 *
 * The manifest's map is preferred when it parses, and links then only add
 * destinations the map does not already contain — a service whose links point
 * somewhere its own map omits is telling us about a place, and dropping it
 * would hide a page to defend a technicality.
 *
 * The node the panel is already showing is never offered as somewhere to go; it
 * is returned separately as `current` so the menu can say "you are here".
 */
export function buildServiceMenu(input: ServiceMenuInput): ServiceMenu {
  const contentLanguages = input.contentLanguages ?? [];
  const userLanguage = input.userLanguage;
  const ignored: IgnoredKey[] = [];
  const overlay = overlayFor(input.i18n, userLanguage, ignored);
  const nav = parseNavigation(input.navigation, ignored);

  const groups: NavGroup[] = nav
    ? groupsFromNavigation(nav, { overlay, contentLanguages, userLanguage })
    : [];

  const placed = new Set<string>();
  for (const group of groups) for (const item of group.items) placed.add(item.key);

  const ctx = { overlay, contentLanguages, userLanguage };

  // Home, before the links are merged.
  //
  // It is the root of the walk rather than a step in it, so nothing above put
  // it in a group — and if it is not marked as placed here, the `up` link that
  // every object carries back to it arrives as a SECOND entry for the same
  // page, labelled from its slug. That is how "Astral — The Agentic Browser"
  // turned into a row called "Index".
  let home: NavDestination | null = null;
  if (nav) {
    const node = nav.nodes.find((n) => n.id === nav.home);
    if (node) {
      home = destinationFromNode(node, ctx, 0);
      placed.add(home.key);
      // Offered only when it is not where the reader already is.
      if (nav.home !== input.currentNode) {
        groups.unshift({ key: 'home', label: null, items: [home] });
      }
    }
  }

  // Links, envelope first: the envelope speaks for the whole response, an item
  // speaks for itself, and when both name the same place the broader statement
  // is the one to keep.
  const links = [
    ...parseLinks(input.responseLinks, ignored),
    ...(input.itemLinks ?? []).flatMap((raw) => parseLinks(raw, ignored)),
  ];

  const extra: NavDestination[] = [];
  for (const link of links) {
    if (!MENU_RELS.includes(link.rel)) continue;
    const key = link.node ?? link.href;
    if (placed.has(key)) continue;
    placed.add(key);
    extra.push(destinationFromLink(link, { contentLanguages, userLanguage }));
  }
  if (extra.length > 0) groups.push({ key: 'links', label: null, items: extra });

  // "You are here", and then out of the list: offering the page already on
  // screen as somewhere to go is how a menu teaches people it is decorative.
  let current: NavDestination | null = null;
  const currentNode = input.currentNode;
  if (currentNode) {
    // The map's own entry first, and a link-derived stub only if the map has
    // nothing to say: a node the manifest describes has a real title, a
    // description and a language list, where a link has a slug.
    const node = nav?.nodes.find((n) => n.id === currentNode);
    if (node) current = destinationFromNode(node, ctx, 0);
    else if (home?.node === currentNode) current = home;

    for (const group of groups) {
      const hit = group.items.find((item) => item.node === currentNode);
      if (!hit) continue;
      current ??= hit;
      group.items = group.items.filter((item) => item !== hit);
      break;
    }
  }

  const live = groups.filter((group) => group.items.length > 0);
  const count = live.reduce((sum, group) => sum + group.items.length, 0);
  if (count === 0 && current === null) return { ...EMPTY_MENU, ignored };

  // The bar's own model. With a map it is the publisher's menu (§21); without
  // one there is no menu to read, only the pointers that happened to arrive, so
  // the bar shows those and says — through `declared: false` — that the
  // selection is ours rather than the publisher's.
  const primary: PrimaryMenuModel = nav
    ? primaryFromNavigation(nav, ctx, currentNode)
    : { entries: live.flatMap((group) => group.items), current, declared: false };

  return { groups: live, count, current, primary, mapped: nav !== null, ignored };
}

// ---------------------------------------------------------------------------
// Per-object links — the pointer, next to the thing that carries it
// ---------------------------------------------------------------------------

/**
 * The relations that are about ONE object, in the order they are offered.
 *
 * `up` and `collection` are missing on purpose: they are the menu's job, and an
 * object that repeats them would put the same destination on screen twice with
 * two different meanings.
 */
const OBJECT_RELS: readonly LinkRel[] = ['detail', 'next', 'prev', 'related', 'item', 'alternate', 'canonical'];

export interface ObjectLink extends NavDestination {
  rel: LinkRel;
  /** True when following this leaves Astral for a web page. */
  external: boolean;
}

/**
 * One object's own links, filtered, de-duplicated and ordered.
 *
 * `canonical` is marked `external`: it is the human page for this object, and
 * the one relation in the vocabulary whose whole point is to leave the agentic
 * path. Everything else is a place inside the service and is followed the way
 * everything else in Astral is — by asking the agent for it.
 */
export function objectLinks(raw: unknown, userLanguage: string, contentLanguages: readonly string[] = []): ObjectLink[] {
  const seen = new Set<string>();
  const out: ObjectLink[] = [];
  for (const rel of OBJECT_RELS) {
    for (const link of parseLinks(raw)) {
      if (link.rel !== rel) continue;
      const key = `${link.rel}:${link.node ?? link.href}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const base = destinationFromLink(link, { contentLanguages, userLanguage });
      out.push({
        ...base,
        key,
        rel,
        external: rel === 'canonical' || /^https?:\/\//.test(link.href),
        ...(rel === 'canonical' ? { canonical: link.href } : {}),
      });
    }
  }
  return out;
}
