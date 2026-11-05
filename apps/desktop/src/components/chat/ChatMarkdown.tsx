/**
 * Renders `lib/chat-markdown.ts` blocks as text nodes — never as HTML. The
 * text is a model's answer shaped by page content, so it is untrusted.
 */

import { type Component, type JSX, For } from 'solid-js';

import { parseChatMarkdown, type Block, type Inline } from '../../lib/chat-markdown';

function renderInline(r: Inline): JSX.Element {
  switch (r.kind) {
    case 'bold':
      return <strong style={{ color: 'var(--text-primary)', 'font-weight': '600' }}>{r.text}</strong>;
    case 'italic':
      return <em>{r.text}</em>;
    case 'code':
      return (
        <code class="mono" style={{ 'font-size': '0.92em', padding: '0 4px', 'border-radius': '4px', background: 'rgba(255,255,255,0.06)' }}>
          {r.text}
        </code>
      );
    case 'link':
      // Not clickable: a model-written link is page-shaped text. The URL is
      // there to read, on hover.
      return (
        <span title={r.href} style={{ 'text-decoration': 'underline dotted', color: 'var(--text-primary)' }}>
          {r.text}
        </span>
      );
    default:
      return r.text;
  }
}

const Runs: Component<{ runs: Inline[] }> = (props) => <For each={props.runs}>{renderInline}</For>;

function renderBlock(b: Block): JSX.Element {
  switch (b.kind) {
    case 'h':
      return (
        <div style={{ 'font-weight': '600', color: 'var(--text-primary)' }}>
          <Runs runs={b.inline} />
        </div>
      );
    case 'li':
      return (
        <div style={{ display: 'flex', gap: '6px', 'padding-left': '4px' }}>
          <span aria-hidden="true" style={{ color: 'var(--text-muted)' }}>{b.ordered ? '·' : '•'}</span>
          <span style={{ 'min-width': '0' }}>
            <Runs runs={b.inline} />
          </span>
        </div>
      );
    case 'code':
      return (
        <pre
          class="mono"
          style={{ margin: '0', padding: '6px 8px', 'border-radius': '6px', background: 'rgba(255,255,255,0.04)', 'font-size': '10.5px', 'white-space': 'pre-wrap', 'word-break': 'break-word' }}
        >
          {b.text}
        </pre>
      );
    case 'p':
      return (
        <div style={{ 'white-space': 'pre-wrap' }}>
          <Runs runs={b.inline} />
        </div>
      );
  }
}

const ChatMarkdown: Component<{ text: string }> = (props) => (
  <div data-chat-markdown style={{ display: 'flex', 'flex-direction': 'column', gap: '6px', 'white-space': 'normal' }}>
    <For each={parseChatMarkdown(props.text)}>{renderBlock}</For>
  </div>
);

export default ChatMarkdown;
