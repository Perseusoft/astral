import { type Component, For } from 'solid-js';
import { splitInlineCode } from '../../lib/whats-new';

/**
 * A changelog bullet as text, with paired backticks shown as `<code>`.
 *
 * Shared by the "What's new" dialog and the update offer in Settings. Only text
 * nodes are produced: a bullet that contains markup is shown, never parsed.
 */
const InlineText: Component<{ text: string }> = (props) => (
  <For each={splitInlineCode(props.text)}>
    {(seg) =>
      seg.code ? (
        <code
          style={{
            'font-family': "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
            'font-size': '0.92em',
            padding: '1px 5px',
            'border-radius': '4px',
            background: 'var(--surface-2)',
            border: '1px solid var(--border-subtle)',
            color: 'var(--text-primary)',
            'word-break': 'break-word',
          }}
        >
          {seg.text}
        </code>
      ) : (
        seg.text
      )
    }
  </For>
);

export default InlineText;
