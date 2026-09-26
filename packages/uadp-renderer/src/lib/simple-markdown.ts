/**
 * The small Markdown subset `uadp:content_section.body_md` actually uses.
 *
 * Astral's protocol notes carry bullet lists and inline code (`uadp_type`,
 * `/.well-known/uadp.json`) and nothing else. Rather than pull a Markdown
 * dependency into the render package — or pipe service text through `innerHTML`,
 * which would hand any UADP service a script injection — this parses the subset
 * into plain data the component renders as real nodes.
 *
 * Supported: paragraphs, `- ` / `* ` bullet lists, `` `inline code` ``,
 * `**strong**`. Anything else survives as literal text, which is the correct
 * graceful degradation: the reader sees the author's characters, never markup
 * that silently vanished.
 */

export interface MarkdownSpan {
  kind: 'text' | 'code' | 'strong';
  value: string;
}

export type MarkdownBlock =
  | { kind: 'paragraph'; spans: MarkdownSpan[] }
  | { kind: 'list'; items: MarkdownSpan[][] };

const INLINE = /(`[^`]+`|\*\*[^*]+\*\*)/g;

/** Split one line into text / code / strong spans. */
export function parseMarkdownSpans(line: string): MarkdownSpan[] {
  const spans: MarkdownSpan[] = [];
  let cursor = 0;
  for (const match of line.matchAll(INLINE)) {
    const index = match.index ?? 0;
    if (index > cursor) spans.push({ kind: 'text', value: line.slice(cursor, index) });
    const token = match[0];
    if (token.startsWith('`')) {
      spans.push({ kind: 'code', value: token.slice(1, -1) });
    } else {
      spans.push({ kind: 'strong', value: token.slice(2, -2) });
    }
    cursor = index + token.length;
  }
  if (cursor < line.length) spans.push({ kind: 'text', value: line.slice(cursor) });
  return spans.length > 0 ? spans : [{ kind: 'text', value: line }];
}

/** Parse a `body_md` string into renderable blocks. */
export function parseSimpleMarkdown(source: string): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  let paragraph: string[] = [];
  let list: MarkdownSpan[][] | null = null;

  const flushParagraph = (): void => {
    if (paragraph.length === 0) return;
    blocks.push({ kind: 'paragraph', spans: parseMarkdownSpans(paragraph.join(' ')) });
    paragraph = [];
  };
  const flushList = (): void => {
    if (!list) return;
    blocks.push({ kind: 'list', items: list });
    list = null;
  };

  for (const rawLine of source.split('\n')) {
    const line = rawLine.trim();
    if (line === '') {
      flushParagraph();
      flushList();
      continue;
    }
    const bullet = /^[-*]\s+(.*)$/.exec(line);
    if (bullet) {
      flushParagraph();
      if (!list) list = [];
      list.push(parseMarkdownSpans(bullet[1]));
      continue;
    }
    flushList();
    paragraph.push(line);
  }

  flushParagraph();
  flushList();
  return blocks;
}
