import { describe, expect, it } from 'vitest';
import { formatReleaseDate, parseReleaseNotes, sectionHeadingKey, splitInlineCode } from './whats-new';

describe('splitInlineCode', () => {
  it('keeps plain text as one segment', () => {
    expect(splitInlineCode('Faster startup')).toEqual([{ code: false, text: 'Faster startup' }]);
  });

  it('marks paired backticks as code', () => {
    expect(splitInlineCode('Run `astral --dev` now')).toEqual([
      { code: false, text: 'Run ' },
      { code: true, text: 'astral --dev' },
      { code: false, text: ' now' },
    ]);
  });

  it('handles code at both ends and adjacent spans', () => {
    expect(splitInlineCode('`a` and `b`')).toEqual([
      { code: true, text: 'a' },
      { code: false, text: ' and ' },
      { code: true, text: 'b' },
    ]);
  });

  it('keeps an unpaired backtick literally', () => {
    expect(splitInlineCode('Use `x` or a ` alone')).toEqual([
      { code: false, text: 'Use ' },
      { code: true, text: 'x' },
      { code: false, text: ' or a ` alone' },
    ]);
  });

  it('drops empty pairs', () => {
    expect(splitInlineCode('a `` b')).toEqual([{ code: false, text: 'a  b' }]);
  });
});

describe('sectionHeadingKey', () => {
  it('maps the known titles, case-insensitively', () => {
    expect(sectionHeadingKey('Added')).toBe('whats_new.section.added');
    expect(sectionHeadingKey(' changed ')).toBe('whats_new.section.changed');
    expect(sectionHeadingKey('FIXED')).toBe('whats_new.section.fixed');
  });

  it('returns null for anything else', () => {
    expect(sectionHeadingKey('Performance')).toBeNull();
  });
});

describe('formatReleaseDate', () => {
  it('formats YYYY-MM-DD as that calendar day in local time', () => {
    expect(formatReleaseDate('2026-11-03', 'en-US')).toBe('November 3, 2026');
  });

  it('returns null for no date and the raw text for an unreadable one', () => {
    expect(formatReleaseDate(null, 'en')).toBeNull();
    expect(formatReleaseDate('  ', 'en')).toBeNull();
    expect(formatReleaseDate('Unreleased', 'en')).toBe('Unreleased');
  });
});

describe('parseReleaseNotes', () => {
  it('returns nothing for no notes', () => {
    expect(parseReleaseNotes(null)).toEqual([]);
    expect(parseReleaseNotes('')).toEqual([]);
    expect(parseReleaseNotes(' \n\n ')).toEqual([]);
  });

  it('keeps a legacy one-line commit subject as one untitled item', () => {
    expect(parseReleaseNotes('chore(release): v0.1.10')).toEqual([
      { title: null, items: ['chore(release): v0.1.10'] },
    ]);
  });

  it('splits CHANGELOG markdown into titled sections', () => {
    const notes = '### Added\n\n- One `thing`.\n- Two.\n\n### Fixed\n\n- A bug.';
    expect(parseReleaseNotes(notes)).toEqual([
      { title: 'Added', items: ['One `thing`.', 'Two.'] },
      { title: 'Fixed', items: ['A bug.'] },
    ]);
  });

  it('handles CRLF, star bullets and wrapped continuation lines', () => {
    const notes = '### Changed\r\n\r\n* First line\r\n  wraps here.\r\n- Second.';
    expect(parseReleaseNotes(notes)).toEqual([
      { title: 'Changed', items: ['First line wraps here.', 'Second.'] },
    ]);
  });

  it('drops headings without bullets and keeps bullets above any heading', () => {
    expect(parseReleaseNotes('- Loose.\n\n### Removed\n\n### Fixed\n- Kept.')).toEqual([
      { title: null, items: ['Loose.'] },
      { title: 'Fixed', items: ['Kept.'] },
    ]);
  });

  it('never interprets markup', () => {
    expect(parseReleaseNotes('- <b>bold</b>')).toEqual([{ title: null, items: ['<b>bold</b>'] }]);
  });
});
