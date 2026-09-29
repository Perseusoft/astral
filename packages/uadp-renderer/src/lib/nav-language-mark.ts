/**
 * When to say "this is only in English", and how many times.
 *
 * A language mark on a destination is a real claim: the page behind it exists
 * in a language the reader did not ask for. It earns its pixels when it
 * distinguishes one destination from another. It stops earning them the moment
 * it is true of everything — thirteen identical marks beside thirteen labels
 * are not thirteen warnings, they are a texture, and the reader learns to read
 * past the one place it would have mattered. That is the same reasoning that
 * already keeps the panel's content-language badge quiet when nothing is being
 * claimed, and it is why this is a rule with a name and a test rather than a
 * condition inlined in a component.
 *
 * The rule:
 *
 *   - every destination unreadable, all in the SAME language → say it once, for
 *     the whole bar, and mark no individual node;
 *   - anything else → mark the nodes that differ, which is what an unreadable
 *     node in a readable bar is;
 *   - nothing unreadable → say nothing at all.
 *
 * Either way the per-destination detail stays in the tooltip, where it costs
 * nothing and is there for the reader who goes looking.
 *
 * The page the reader is already on is not part of this. It is not offered as a
 * destination, so it makes no claim about where a press would take them.
 */

import type { NavDestination } from './navigation-model';

export interface LanguageMarking {
  /**
   * The one language every destination is in, when they are all in one the
   * reader cannot read. Null when the claim is not uniformly true — including
   * when nothing is unreadable at all.
   */
  bar: string | null;
  /** Whether a given destination carries its own mark. */
  perNode: (destination: NavDestination) => boolean;
}

export function languageMarking(destinations: readonly NavDestination[]): LanguageMarking {
  let uniform: string | null = null;
  if (destinations.length > 0) {
    const languages = new Set<string>();
    let allUnreadable = true;
    for (const destination of destinations) {
      if (destination.readable) {
        allUnreadable = false;
        break;
      }
      languages.add(destination.servedLanguage ?? '');
    }
    if (allUnreadable && languages.size === 1) uniform = [...languages][0] ?? null;
  }

  return {
    bar: uniform,
    perNode: (destination) => !destination.readable && uniform === null,
  };
}
