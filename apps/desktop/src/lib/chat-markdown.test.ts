import { describe, expect, it } from 'vitest';

import { parseChatMarkdown, parseInline } from './chat-markdown';

describe('parseInline', () => {
  it('reads bold, italic, code and links', () => {
    expect(parseInline('a **b** *c* `d` [e](https://x.example)')).toEqual([
      { kind: 'text', text: 'a ' },
      { kind: 'bold', text: 'b' },
      { kind: 'text', text: ' ' },
      { kind: 'italic', text: 'c' },
      { kind: 'text', text: ' ' },
      { kind: 'code', text: 'd' },
      { kind: 'text', text: ' ' },
      { kind: 'link', text: 'e', href: 'https://x.example' },
    ]);
  });

  it('leaves HTML as text', () => {
    expect(parseInline('<img src=x onerror=alert(1)>')).toEqual([{ kind: 'text', text: '<img src=x onerror=alert(1)>' }]);
  });
});

describe('parseChatMarkdown', () => {
  it('splits headings, lists, paragraphs and fenced code', () => {
    const blocks = parseChatMarkdown('# Result\n\nThe page has:\n- a **Pay** button\n2. a form\n\n```\nlet x = 1;\n```\nDone.');
    expect(blocks.map((b) => b.kind)).toEqual(['h', 'p', 'li', 'li', 'code', 'p']);
    expect(blocks[3]).toMatchObject({ kind: 'li', ordered: true });
    expect(blocks[4]).toEqual({ kind: 'code', text: 'let x = 1;' });
  });

  it('keeps a paragraph\'s line breaks', () => {
    expect(parseChatMarkdown('one\ntwo')).toEqual([{ kind: 'p', inline: [{ kind: 'text', text: 'one\ntwo' }] }]);
  });
});
