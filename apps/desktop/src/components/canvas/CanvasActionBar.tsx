import { type Component, Show, createSignal } from 'solid-js';
import { selectionStore } from '../../store/selection';
import { runAgentAction, type AgentAction } from '../../lib/agent-action';

/**
 * Floating action bar that appears over the canvas when the user has
 * selected 1+ items across any panel. Triggers agentic actions that
 * spawn new synthesis panels (summary, compare, join, speech).
 */
const CanvasActionBar: Component = () => {
  const [busy, setBusy] = createSignal<AgentAction | null>(null);

  async function run(action: AgentAction) {
    if (busy()) return;
    const sources = selectionStore.items.map(s => s.item);
    if (sources.length === 0) return;
    // Sensible guards
    if (action === 'compare' && sources.length < 2) return;
    setBusy(action);
    try {
      await runAgentAction(action, sources);
    } finally {
      setBusy(null);
      selectionStore.clear();
    }
  }

  return (
    <Show when={selectionStore.count > 0}>
      <div
        style={{
          position: 'absolute',
          bottom: '16px',
          left: '50%',
          transform: 'translateX(-50%)',
          display: 'flex', "align-items": 'center', gap: '6px',
          padding: '8px 10px',
          background: 'var(--surface-1)',
          border: '1px solid var(--border-default)',
          "border-radius": '999px',
          "box-shadow": '0 10px 32px rgba(0,0,0,0.45)',
          "backdrop-filter": 'blur(12px)',
          "z-index": '1000',
          "user-select": 'none',
          animation: 'actionbar-in 200ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
      >
        <span style={{
          "font-size": '11px', color: 'var(--text-secondary)',
          padding: '0 8px', "font-weight": '500',
        }}>
          {selectionStore.count} selected
        </span>
        <div style={{ width: '1px', height: '18px', background: 'var(--border-subtle)' }} />

        <Btn label="Summarize" icon="sparkles" busy={busy() === 'summarize'}
             onClick={() => run('summarize')} />
        <Btn label="Compare" icon="compare" busy={busy() === 'compare'}
             disabled={selectionStore.count < 2}
             onClick={() => run('compare')} />
        <Btn label="Join" icon="merge" busy={busy() === 'join'}
             onClick={() => run('join')} />
        <Btn label="Speech" icon="speaker" busy={busy() === 'speech'}
             onClick={() => run('speech')} />

        <div style={{ width: '1px', height: '18px', background: 'var(--border-subtle)' }} />
        <button
          onClick={() => selectionStore.clear()}
          title="Clear selection"
          style={{
            width: '26px', height: '26px', border: 'none', background: 'transparent',
            cursor: 'pointer', color: 'var(--text-muted)', "border-radius": '50%',
            display: 'flex', "align-items": 'center', "justify-content": 'center',
          }}
          onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--border-subtle)'; }}
          onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      </div>
    </Show>
  );
};

const Btn: Component<{
  label: string; icon: string; busy?: boolean; disabled?: boolean;
  onClick: () => void;
}> = (props) => (
  <button
    onClick={props.onClick}
    disabled={props.busy || props.disabled}
    title={props.label}
    style={{
      display: 'flex', "align-items": 'center', gap: '5px',
      padding: '6px 10px',
      background: props.busy ? 'var(--accent-bg, #FFB84D22)' : 'transparent',
      border: 'none', "border-radius": '999px',
      cursor: props.disabled ? 'not-allowed' : 'pointer',
      color: props.disabled ? 'var(--text-ghost)' : 'var(--text-primary)',
      opacity: props.disabled ? '0.5' : '1',
      "font-size": '11px', "font-weight": '500',
      transition: 'background 150ms ease',
    }}
    onMouseEnter={(e) => {
      if (!props.disabled && !props.busy) e.currentTarget.style.background = 'var(--border-subtle)';
    }}
    onMouseLeave={(e) => {
      if (!props.busy) e.currentTarget.style.background = 'transparent';
    }}
  >
    <ActionIcon kind={props.icon} spinning={props.busy} />
    {props.label}
  </button>
);

const ActionIcon: Component<{ kind: string; spinning?: boolean }> = (props) => {
  const style = props.spinning ? { animation: 'spin 0.9s linear infinite' } : {};
  switch (props.kind) {
    case 'sparkles':
      return <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style={style}><path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8"/></svg>;
    case 'compare':
      return <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style={style}><path d="M10 3H4v18h6M14 3h6v18h-6M12 3v18"/></svg>;
    case 'merge':
      return <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style={style}><path d="M6 3v12a4 4 0 004 4h8M18 3v6"/><path d="m14 7 4-4 4 4"/></svg>;
    case 'speaker':
      return <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style={style}><path d="M11 5 6 9H2v6h4l5 4zM15 9a3 3 0 010 6M19 5a8 8 0 010 14"/></svg>;
    default:
      return <svg width="12" height="12" style={style} />;
  }
};

export default CanvasActionBar;
