import { describe, it, expect } from 'vitest';
import { parseComparisonTable } from './comparison-table';

describe('parseComparisonTable', () => {
  it('parses a normal table with intro and verdict', () => {
    const md = [
      'Here is how the two headsets compare.',
      '',
      '| Attribute | Vision Pro | Quest 3 |',
      '| --- | --- | --- |',
      '| Price | $3,499 | $499 |',
      '| Weight | 625 g | 515 g |',
      '| Release | Feb 2024 | Oct 2023 |',
      '',
      '**Quest 3 wins on value; Vision Pro wins on fidelity.**',
    ].join('\n');

    const parsed = parseComparisonTable(md, { streaming: false });
    expect(parsed).not.toBeNull();
    expect(parsed!.intro).toBe('Here is how the two headsets compare.');
    expect(parsed!.headers).toEqual(['Attribute', 'Vision Pro', 'Quest 3']);
    expect(parsed!.rows).toEqual([
      ['Price', '$3,499', '$499'],
      ['Weight', '625 g', '515 g'],
      ['Release', 'Feb 2024', 'Oct 2023'],
    ]);
    // Bold markers are stripped, the sentence survives.
    expect(parsed!.verdict).toBe('Quest 3 wins on value; Vision Pro wins on fidelity.');
  });

  it('parses a table without leading or trailing pipes', () => {
    const md = [
      'Attribute | A | B',
      '--- | --- | ---',
      'Price | $10 | $20',
      'Speed | Fast | Slow',
    ].join('\n');

    const parsed = parseComparisonTable(md, { streaming: false });
    expect(parsed).not.toBeNull();
    expect(parsed!.headers).toEqual(['Attribute', 'A', 'B']);
    expect(parsed!.rows).toEqual([
      ['Price', '$10', '$20'],
      ['Speed', 'Fast', 'Slow'],
    ]);
    expect(parsed!.intro).toBe('');
    expect(parsed!.verdict).toBe('');
  });

  it('pads short rows and trims long ones instead of throwing', () => {
    const md = [
      '| Attribute | A | B |',
      '| --- | --- | --- |',
      '| Price | $10 |',
      '| Speed | Fast | Slow | Extra | Cells |',
      '| Weight | 1 kg | 2 kg |',
    ].join('\n');

    const parsed = parseComparisonTable(md, { streaming: false });
    expect(parsed).not.toBeNull();
    expect(parsed!.rows).toEqual([
      ['Price', '$10', ''],
      ['Speed', 'Fast', 'Slow'],
      ['Weight', '1 kg', '2 kg'],
    ]);
    // Every row is exactly header-width — the renderer can index safely.
    for (const row of parsed!.rows) expect(row).toHaveLength(parsed!.headers.length);
  });

  it('keeps Unknown cells verbatim so the view can mute them', () => {
    const md = [
      '| Attribute | A | B |',
      '| --- | --- | --- |',
      '| Battery | Unknown | 12 h |',
    ].join('\n');

    const parsed = parseComparisonTable(md, { streaming: false });
    expect(parsed!.rows[0]).toEqual(['Battery', 'Unknown', '12 h']);
  });

  it('returns null for text with no table at all', () => {
    expect(parseComparisonTable('')).toBeNull();
    expect(parseComparisonTable('Just a plain answer with no table in it.')).toBeNull();
    // A pipe character alone is not a table.
    expect(parseComparisonTable('Use grep | wc -l to count the matches.')).toBeNull();
    // Header-looking row with no alignment row underneath.
    expect(parseComparisonTable('| A | B |\n| 1 | 2 |')).toBeNull();
    // Alignment row present but no complete body row yet.
    expect(parseComparisonTable('| A | B |\n| --- | --- |')).toBeNull();
    // Single column is not a comparison.
    expect(parseComparisonTable('| Only |\n| --- |\n| One |')).toBeNull();
  });

  it('holds back a partially-streamed table until a row is complete', () => {
    const full = [
      'Comparing the two.',
      '',
      '| Attribute | A | B |',
      '| --- | --- | --- |',
      '| Price | $10 | $20 |',
      '| Speed | Fast | Slow |',
      '',
      '**A is cheaper.**',
    ].join('\n');

    // Simulate the SSE buffer growing one character at a time and record the
    // row count the panel would render at each step.
    const counts: number[] = [];
    for (let i = 1; i <= full.length; i++) {
      const parsed = parseComparisonTable(full.slice(0, i), { streaming: true });
      counts.push(parsed ? parsed.rows.length : 0);
    }

    // Never renders a half-written row, and never goes backwards: the switch
    // from plain text to table happens exactly once, so the panel cannot
    // flicker between the two.
    for (let i = 1; i < counts.length; i++) {
      expect(counts[i]).toBeGreaterThanOrEqual(counts[i - 1]);
    }
    expect(counts[counts.length - 1]).toBe(2);

    // Specific mid-stream snapshots.
    const midHeader = parseComparisonTable('Comparing the two.\n\n| Attribute | A | B', { streaming: true });
    expect(midHeader).toBeNull();

    const midAlignment = parseComparisonTable('| Attribute | A | B |\n| --- | ---', { streaming: true });
    expect(midAlignment).toBeNull();

    const midFirstRow = parseComparisonTable('| Attribute | A | B |\n| --- | --- | --- |\n| Price | $1', { streaming: true });
    expect(midFirstRow).toBeNull();

    const oneRowPlusPartial = parseComparisonTable(
      '| Attribute | A | B |\n| --- | --- | --- |\n| Price | $10 | $20 |\n| Spe',
      { streaming: true }
    );
    expect(oneRowPlusPartial).not.toBeNull();
    expect(oneRowPlusPartial!.rows).toEqual([['Price', '$10', '$20']]);
  });

  it('renders a ragged unterminated final row once streaming is done', () => {
    const md = '| Attribute | A | B |\n| --- | --- | --- |\n| Price | $10';
    // Still streaming: the tail could still be mid-write, so nothing renders.
    expect(parseComparisonTable(md, { streaming: true })).toBeNull();
    // Stream finished: render what we have rather than dropping the row.
    const done = parseComparisonTable(md, { streaming: false });
    expect(done).not.toBeNull();
    expect(done!.rows).toEqual([['Price', '$10', '']]);
  });

  it('parses a table wrapped in a markdown code fence', () => {
    const md = [
      '```markdown',
      '| Attribute | A | B |',
      '| :-- | :-: | --: |',
      '| Price | $10 | $20 |',
      '```',
      '**A is cheaper.**',
    ].join('\n');

    const parsed = parseComparisonTable(md, { streaming: false });
    expect(parsed).not.toBeNull();
    expect(parsed!.rows).toEqual([['Price', '$10', '$20']]);
    expect(parsed!.verdict).toBe('A is cheaper.');
  });

  it('strips inline markdown inside cells and headers', () => {
    const md = [
      '| **Attribute** | *A* | `B` |',
      '| --- | --- | --- |',
      '| **Price** | [see here](https://x.test) | `$20` |',
    ].join('\n');

    const parsed = parseComparisonTable(md, { streaming: false });
    expect(parsed!.headers).toEqual(['Attribute', 'A', 'B']);
    expect(parsed!.rows).toEqual([['Price', 'see here', '$20']]);
  });

  it('handles escaped pipes inside a cell', () => {
    const md = [
      '| Attribute | A | B |',
      '| --- | --- | --- |',
      '| Syntax | a \\| b | c |',
    ].join('\n');

    const parsed = parseComparisonTable(md, { streaming: false });
    expect(parsed!.rows).toEqual([['Syntax', 'a | b', 'c']]);
  });

  it('stops the table at the first non-table line', () => {
    const md = [
      '| Attribute | A | B |',
      '| --- | --- | --- |',
      '| Price | $10 | $20 |',
      '',
      'Some trailing prose that mentions a | pipe.',
    ].join('\n');

    const parsed = parseComparisonTable(md, { streaming: false });
    expect(parsed!.rows).toHaveLength(1);
    expect(parsed!.verdict).toBe('Some trailing prose that mentions a | pipe.');
  });
});
