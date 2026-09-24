/**
 * Markdown comparison-table parser for synthesis panels.
 *
 * The gateway's `ask` prompt (packages/astral-gateway/src/routes/chat.ts) tells
 * the model to answer comparison questions with a GitHub-style markdown table:
 *
 *   One framing line
 *   | Attribute | Thing A | Thing B |
 *   |-----------|---------|---------|
 *   | Price     | $3,499  | Unknown |
 *   **Verdict sentence.**
 *
 * That markdown arrives as plain text over SSE and used to be dumped verbatim
 * into the panel, pipes and dashes included. This module turns it into data so
 * `ComparisonTableView` can render a real <table>.
 *
 * STREAMING CONTRACT — this parser is re-run on every SSE chunk, on a buffer
 * that grows character by character. Two rules keep the panel from flickering
 * or showing half-written rows:
 *
 *   1. We only report a table once we have the header row, a complete
 *      alignment row, AND at least one complete body row. Before that we
 *      return `null` and the caller falls back to plain-text rendering.
 *      Because those three things never un-happen as the buffer grows, the
 *      switch from text to table happens exactly once — it cannot oscillate.
 *
 *   2. While `streaming` is true, the final line of the buffer is the only one
 *      that can be mid-write. It is accepted only when it is provably
 *      finished: it ends with a closing `|`, or it already carries every
 *      column the header declared. Otherwise it is held back for one chunk.
 *      No debounce, no timer — the very next chunk that completes the row
 *      renders it. Once the caller reports `streaming: false` the tail line is
 *      trusted unconditionally, so a finished response is never truncated.
 */

export interface ComparisonTable {
  /** Framing line(s) before the table. Empty string when absent. */
  intro: string;
  /** Column titles. First entry labels the attribute column. */
  headers: string[];
  /** Body rows, each padded/trimmed to `headers.length`. */
  rows: string[][];
  /** Closing sentence after the table, markdown stripped. Empty when absent. */
  verdict: string;
}

/** Cell text the model writes when it cannot fill a cell. */
export const UNKNOWN_CELL = 'Unknown';

/**
 * Split a markdown table row into cells.
 *
 * Handles rows with and without leading/trailing pipes, and treats `\|` as an
 * escaped literal pipe. Written as a manual scan rather than a regex because
 * lookbehind is not available on every WebKit version Tauri ships against.
 */
function splitRow(line: string): string[] {
  const s = line.trim();
  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\' && s[i + 1] === '|') {
      current += '|';
      i++;
      continue;
    }
    if (c === '|') {
      cells.push(current);
      current = '';
      continue;
    }
    current += c;
  }
  cells.push(current);

  // A leading pipe produces an empty first cell, a trailing pipe an empty last
  // one. Drop those, but never drop a genuinely empty interior cell.
  if (cells.length > 1 && cells[0].trim() === '' && s.startsWith('|')) cells.shift();
  if (cells.length > 1 && cells[cells.length - 1].trim() === '' && s.endsWith('|')) cells.pop();

  return cells.map((c) => c.trim());
}

/** True when the line is a table alignment row (`---`, `:--`, `--:`, `:-:`). */
function isAlignmentRow(line: string): boolean {
  if (!line.includes('-')) return false;
  const cells = splitRow(line);
  if (cells.length < 2) return false;
  return cells.every((c) => /^:?-+:?$/.test(c));
}

/** True when the line could be a table row (at least two pipe-separated cells). */
function isTableRow(line: string): boolean {
  if (!line.includes('|')) return false;
  return splitRow(line).length >= 2;
}

/** Strip inline markdown so cells and prose render as clean text. */
function stripInline(text: string): string {
  return text
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/\*(.*?)\*/g, '$1')
    .replace(/`(.*?)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .trim();
}

/** Force a row to exactly `width` cells — pad short rows, trim long ones. */
function normalizeRow(cells: string[], width: number): string[] {
  const out = cells.slice(0, width).map(stripInline);
  while (out.length < width) out.push('');
  return out;
}

export interface ParseOptions {
  /**
   * True while the markdown buffer is still growing over SSE. Defaults to true
   * (the safe assumption): the trailing line is then only accepted once it is
   * provably complete. Pass `false` when the response has finished so the last
   * row is rendered even if it is ragged and unterminated.
   */
  streaming?: boolean;
}

/**
 * Parse a GitHub-style markdown comparison table out of `md`.
 *
 * Returns `null` when there is no table worth rendering — the caller then keeps
 * its existing plain-text markdown fallback. See the streaming contract above
 * for why a partially-written table also returns `null`.
 */
export function parseComparisonTable(md: string, options: ParseOptions = {}): ComparisonTable | null {
  const streaming = options.streaming ?? true;

  if (!md || !md.includes('|')) return null;

  const rawLines = md.split('\n');

  // Drop code-fence delimiters so a table wrapped in ```markdown still parses.
  // Indices into `lines` are kept aligned with `sourceIdx` so we can still tell
  // whether a line is the last (possibly mid-write) line of the buffer.
  const lines: string[] = [];
  const sourceIdx: number[] = [];
  for (let i = 0; i < rawLines.length; i++) {
    if (/^\s*```/.test(rawLines[i])) continue;
    lines.push(rawLines[i]);
    sourceIdx.push(i);
  }

  const lastSourceIdx = rawLines.length - 1;
  /** The trailing line of the buffer may still be streaming in. */
  const isBufferTail = (i: number) => sourceIdx[i] === lastSourceIdx;

  // ── Locate header + alignment row ────────────────────────────────────
  let headerIdx = -1;
  for (let i = 0; i < lines.length - 1; i++) {
    if (!isTableRow(lines[i])) continue;
    if (isAlignmentRow(lines[i])) continue; // a lone separator is not a header
    if (!isAlignmentRow(lines[i + 1])) continue;
    headerIdx = i;
    break;
  }
  if (headerIdx < 0) return null;

  const headers = splitRow(lines[headerIdx]).map(stripInline);
  // A single-column "table" is not a comparison. Two columns is the minimum:
  // the attribute name plus one thing being compared.
  if (headers.length < 2) return null;
  if (headers.every((h) => h === '')) return null;

  // ── Collect body rows ────────────────────────────────────────────────
  const rows: string[][] = [];
  let bodyEnd = headerIdx + 2; // first line after the table block
  for (let i = headerIdx + 2; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === '') break;
    if (!isTableRow(line)) break;
    if (isAlignmentRow(line)) {
      bodyEnd = i + 1;
      continue;
    }

    const cells = splitRow(line);

    // Streaming rule #2: the buffer's last line is only trusted when it is
    // provably complete — closed with `|`, or already full-width.
    if (streaming && isBufferTail(i)) {
      const closed = line.trimEnd().endsWith('|');
      const fullWidth = cells.length >= headers.length;
      if (!closed && !fullWidth) break;
    }

    rows.push(normalizeRow(cells, headers.length));
    bodyEnd = i + 1;
  }

  // Streaming rule #1: never switch to table rendering before a complete row.
  if (rows.length === 0) return null;

  // ── Surrounding prose ────────────────────────────────────────────────
  const intro = stripInline(
    lines
      .slice(0, headerIdx)
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
  );

  const verdict = stripInline(
    lines
      .slice(bodyEnd)
      .filter((l) => l.trim() !== '')
      .join('\n')
  );

  return { intro, headers, rows, verdict };
}
