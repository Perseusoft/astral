// The Test Explorer tree, from `astral-test list --json`:
// project → collection → test, with the tests that are in no collection under
// "Ungrouped". A test in two collections appears under both. This module has
// no VS Code dependency so it can be unit tested.

import type { ListedTest, Listing } from '../cli/types';

export type NodeKind = 'project' | 'collection' | 'ungrouped' | 'test' | 'invalid';

export interface TreeNode {
  /** Stable id, unique within the controller. */
  id: string;
  kind: NodeKind;
  label: string;
  description?: string;
  /** The project root this node belongs to. */
  root: string;
  /** For `collection` nodes, and `test` nodes under a collection. */
  collectionId?: string;
  /** For `test` nodes. */
  testId?: string;
  /** A file to open (test source, invalid test file). */
  file?: string;
  /** Why the node is broken (invalid test file, config warning). */
  error?: string;
  /** Order among siblings. */
  sortText?: string;
  children: TreeNode[];
}

export const UNGROUPED_LABEL_KEY = 'Ungrouped';

export const nodeIds = {
  project: (root: string): string => `${root}::project`,
  collection: (root: string, id: string): string => `${root}::collection::${id}`,
  ungrouped: (root: string): string => `${root}::ungrouped`,
  test: (root: string, group: string | undefined, testId: string): string => `${root}::test::${group ?? ''}::${testId}`,
  invalid: (root: string, file: string): string => `${root}::invalid::${file}`,
};

function testNode(root: string, t: ListedTest, group: string | undefined, order: number): TreeNode {
  const tags: string[] = [];
  if (t.readOnly) tags.push('readOnly');
  if (t.ticket) tags.push(t.ticket);
  return {
    id: nodeIds.test(root, group, t.id),
    kind: 'test',
    label: t.name || t.id,
    description: tags.length ? `${t.id} · ${tags.join(' · ')}` : t.id,
    root,
    collectionId: group,
    testId: t.id,
    file: t.file,
    error: t.warnings && t.warnings.length ? t.warnings.join('\n') : undefined,
    sortText: String(order).padStart(5, '0'),
    children: [],
  };
}

/**
 * The project's subtree. `ungroupedLabel` is the localised "Ungrouped".
 * Collections keep their run order; ungrouped tests are sorted by id, like
 * a run of all tests.
 */
export function buildTree(listing: Listing, ungroupedLabel = UNGROUPED_LABEL_KEY): TreeNode {
  const root = listing.project.root;
  const byId = new Map(listing.tests.map((t) => [t.id, t]));
  const grouped = new Set<string>();
  const children: TreeNode[] = [];

  listing.collections.forEach((c, ci) => {
    const kids: TreeNode[] = [];
    c.tests.forEach((id, i) => {
      grouped.add(id);
      const t = byId.get(id);
      if (t) kids.push(testNode(root, t, c.id, i));
    });
    children.push({
      id: nodeIds.collection(root, c.id),
      kind: 'collection',
      label: c.name || c.id,
      description: c.name && c.name !== c.id ? c.id : undefined,
      root,
      collectionId: c.id,
      sortText: `a${String(ci).padStart(5, '0')}`,
      children: kids,
    });
  });

  const loose = listing.tests.filter((t) => !grouped.has(t.id)).sort((a, b) => a.id.localeCompare(b.id));
  if (loose.length) {
    children.push({
      id: nodeIds.ungrouped(root),
      kind: 'ungrouped',
      label: ungroupedLabel,
      root,
      sortText: 'b',
      children: loose.map((t, i) => testNode(root, t, undefined, i)),
    });
  }

  for (const inv of listing.invalid ?? []) {
    children.push({
      id: nodeIds.invalid(root, inv.file),
      kind: 'invalid',
      label: baseName(inv.file),
      root,
      file: inv.file,
      error: inv.error,
      sortText: 'c',
      children: [],
    });
  }

  const warnings = listing.configWarnings ?? [];
  return {
    id: nodeIds.project(root),
    kind: 'project',
    label: listing.project.name,
    description: root,
    root,
    error: warnings.length ? warnings.join('\n') : undefined,
    children,
  };
}

function baseName(p: string): string {
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  return i >= 0 ? p.slice(i + 1) : p;
}

/** Every test node in a subtree. */
export function testNodes(n: TreeNode): TreeNode[] {
  if (n.kind === 'test') return [n];
  return n.children.flatMap(testNodes);
}

/** A project root from a `.astral/config.json` path. */
export function projectRootOf(configPath: string): string | undefined {
  const m = /^(.*)[\\/]\.astral[\\/]config\.json$/.exec(configPath);
  return m ? m[1] : undefined;
}

/** The project root a `.astral/tests/<id>.astral.js` (or config) path belongs to. */
export function projectRootOfFile(path: string): string | undefined {
  const m = /^(.*)[\\/]\.astral[\\/]/.exec(path);
  return m ? m[1] : undefined;
}

/**
 * The saved-test header of an `.astral.js` source:
 * `/* astral-test {"version":1,"id":"…",…} *\/` on the first line.
 */
export function parseTestHeader(source: string): { id: string; name?: string; env?: string; readOnly?: boolean } | undefined {
  const m = /^\s*\/\*\s*astral-test\s+(\{.*?\})\s*\*\//.exec(source);
  if (!m) return undefined;
  try {
    const v: unknown = JSON.parse(m[1]);
    if (typeof v !== 'object' || v === null) return undefined;
    const o = v as Record<string, unknown>;
    if (typeof o.id !== 'string') return undefined;
    return {
      id: o.id,
      name: typeof o.name === 'string' ? o.name : undefined,
      env: typeof o.env === 'string' ? o.env : undefined,
      readOnly: o.readOnly === true,
    };
  } catch {
    return undefined;
  }
}
