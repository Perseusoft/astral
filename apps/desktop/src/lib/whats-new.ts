/**
 * Pure helpers for the "What's new" dialog: inline code, section headings and
 * release dates. Kept out of the component so they can be tested without a DOM.
 */

/** A run of bullet text: either prose or the inside of a pair of backticks. */
export interface InlineSegment {
  code: boolean;
  text: string;
}

/**
 * Split a changelog bullet on backticks.
 *
 * Only *paired* backticks become code. A stray one (an unclosed `` ` `` at the
 * end of a line) is kept as a literal character in the surrounding prose rather
 * than swallowing the rest of the bullet into a code span. Empty pairs are
 * dropped. Nothing here produces HTML: the caller renders text nodes, so a
 * bullet containing markup is shown, never parsed.
 */
export function splitInlineCode(text: string): InlineSegment[] {
  const parts = text.split('`');
  // An even number of parts means an odd number of backticks: the last one is
  // unpaired. Glue it back onto the prose before it.
  if (parts.length % 2 === 0) {
    const tail = parts.pop() ?? '';
    parts[parts.length - 1] = `${parts[parts.length - 1]}\`${tail}`;
  }
  const out: InlineSegment[] = [];
  parts.forEach((part, i) => {
    if (part === '') return;
    const code = i % 2 === 1;
    const prev = out[out.length - 1];
    if (prev && !prev.code && !code) prev.text += part;
    else out.push({ code, text: part });
  });
  return out;
}

/**
 * i18n key for a Keep-a-Changelog section title, or null for a title we do not
 * know — the caller then shows the title as written.
 */
export function sectionHeadingKey(title: string): string | null {
  switch (title.trim().toLowerCase()) {
    case 'added':
      return 'whats_new.section.added';
    case 'changed':
      return 'whats_new.section.changed';
    case 'fixed':
      return 'whats_new.section.fixed';
    case 'removed':
      return 'whats_new.section.removed';
    case 'deprecated':
      return 'whats_new.section.deprecated';
    case 'security':
      return 'whats_new.section.security';
    default:
      return null;
  }
}

/**
 * A changelog date in the user's language, or the raw string when it is not
 * one we can read, or null when there is none.
 *
 * `YYYY-MM-DD` is built from its parts in local time. `new Date('2026-11-03')`
 * is UTC midnight, which west of Greenwich prints as the day before.
 */
export function formatReleaseDate(raw: string | null, locale: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const ymd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  const parsed = ymd ? new Date(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3])) : new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return trimmed;
  return parsed.toLocaleDateString(locale, { year: 'numeric', month: 'long', day: 'numeric' });
}

/** One `### Title` block of an update's notes. `title` is null for bullets above any heading. */
export interface NotesSection {
  title: string | null;
  items: string[];
}

/**
 * Parse an update offer's `notes` (latest.json) into sections.
 *
 * Since releases carry their CHANGELOG.md section, `notes` is Keep-a-Changelog
 * Markdown: `### Added\n\n- item\n- item\n\n### Fixed\n\n- item`. Older
 * manifests carry a single line, the release commit subject. Both come out the
 * same shape:
 *
 * - `### Title` (or `## Title`) starts a section; headings with no bullets are
 *   dropped.
 * - `- item` / `* item` is a bullet. An indented line that follows a bullet is
 *   a wrapped continuation of it and is joined with a space.
 * - Any other non-blank line is prose and becomes an item of its own — so a
 *   legacy one-line note is one untitled section with one item.
 *
 * Text only: inline backticks are left for `splitInlineCode`, and nothing is
 * ever turned into HTML.
 */
export function parseReleaseNotes(notes: string | null | undefined): NotesSection[] {
  if (!notes) return [];
  const sections: NotesSection[] = [];
  let current: NotesSection | null = null;
  let lastWasBullet = false;

  const target = (): NotesSection => {
    if (!current) {
      current = { title: null, items: [] };
      sections.push(current);
    }
    return current;
  };

  for (const raw of notes.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trimEnd();
    if (line.trim() === '') {
      lastWasBullet = false;
      continue;
    }
    const heading = /^#{2,6}\s+(.*)$/.exec(line.trim());
    if (heading) {
      current = { title: heading[1].trim(), items: [] };
      sections.push(current);
      lastWasBullet = false;
      continue;
    }
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
    if (bullet) {
      const text = bullet[1].trim();
      if (text) {
        target().items.push(text);
        lastWasBullet = true;
      }
      continue;
    }
    const sec = target();
    if (lastWasBullet && /^\s/.test(line) && sec.items.length > 0) {
      sec.items[sec.items.length - 1] += ` ${line.trim()}`;
      continue;
    }
    sec.items.push(line.trim());
    lastWasBullet = false;
  }

  return sections.filter((s) => s.items.length > 0);
}
