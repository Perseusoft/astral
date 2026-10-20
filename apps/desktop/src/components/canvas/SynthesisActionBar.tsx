import { type Component, Show, createSignal } from 'solid-js';
import { selectionStore, actionBarHidden } from '../../store/selection';
import { runAgentAction, type AgentAction } from '../../lib/agent-action';
import { t } from '../../i18n';

/**
 * Floating synthesis action bar that appears when 2+ items are selected
 * across panels. Positioned fixed above the InputBar so it never overlaps
 * the single-selection CanvasActionBar (which appears at the canvas level).
 *
 * Synthesis actions: Merge (join), Compare, Summarize, Ask agent.
 * The bar animates in/out with the existing `actionbar-in` keyframe.
 */
const SynthesisActionBar: Component = () => {
  const [busy, setBusy] = createSignal<AgentAction | null>(null);

  async function run(action: AgentAction, customPrompt?: string) {
    if (busy()) return;
    const sources = selectionStore.items.map(s => s.item);
    if (sources.length < 2) return;
    setBusy(action);
    try {
      await runAgentAction(action, sources, customPrompt ? { customPrompt } : undefined);
    } finally {
      setBusy(null);
      selectionStore.clear();
    }
  }

  function handleMerge() {
    run('join');
  }

  function handleCompare() {
    run('compare');
  }

  function handleSummarize() {
    run('summarize');
  }

  function handleAskAgent() {
    // Prefill the InputBar with a context-aware prompt via CustomEvent.
    // InputBar listens on 'astral:prefill-input' and focuses itself.
    const ids = selectionStore.items.map(s => s.item.id).join(', ');
    const prefill = t('synthesis.prefill', { ids }) + ' ';
    window.dispatchEvent(
      new CustomEvent('astral:prefill-input', { detail: { text: prefill } }),
    );
    // Clear selection after handing off to InputBar
    selectionStore.clear();
  }

  function handleClear() {
    selectionStore.clear();
  }

  return (
    <Show when={selectionStore.count >= 2 && !actionBarHidden()}>
      <div
        class="synthesis-actionbar"
        // Floats over the canvas; hide any native webview it crosses
        // (store/native-occlusion.ts).
        data-native-occluder
        style={{
          position: 'fixed',
          bottom: '88px',
          left: '50%',
          transform: 'translateX(-50%)',
          display: 'flex',
          'align-items': 'center',
          gap: '6px',
          padding: '7px 10px',
          background: 'linear-gradient(135deg, rgba(20,14,32,0.92) 0%, rgba(14,10,24,0.96) 100%)',
          border: '1px solid rgba(255,122,61,0.28)',
          'border-radius': '14px',
          'box-shadow': '0 8px 32px rgba(0,0,0,0.55), 0 0 0 1px rgba(255,255,255,0.04) inset, 0 0 24px rgba(255,122,61,0.08)',
          'backdrop-filter': 'blur(20px) saturate(140%)',
          'z-index': '60',
          'user-select': 'none',
          animation: 'actionbar-in 220ms cubic-bezier(0.34, 1.56, 0.64, 1)',
        }}
      >
        {/* Selected count badge */}
        <div style={{
          display: 'flex',
          'align-items': 'center',
          gap: '5px',
          padding: '4px 10px',
          background: 'rgba(255,122,61,0.12)',
          'border-radius': '8px',
          'border': '1px solid rgba(255,122,61,0.2)',
          'margin-right': '2px',
        }}>
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="2.5">
            <polyline points="9 11 12 14 22 4" />
            <path d="M21 12v7a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2h11" />
          </svg>
          <span style={{
            'font-size': '11px',
            'font-weight': '600',
            color: 'var(--accent)',
            'letter-spacing': '0.01em',
          }}>
            {t('input.selection.count', { count: String(selectionStore.count) })}
          </span>
        </div>

        <div style={{ width: '1px', height: '20px', background: 'rgba(255,255,255,0.08)' }} />

        {/* Merge */}
        <SynthBtn
          label={t('action.merge')}
          tip={t('action.merge_tip')}
          icon={mergeIcon}
          busy={busy() === 'join'}
          onClick={handleMerge}
        />

        {/* Compare */}
        <SynthBtn
          label={t('action.compare')}
          tip={t('action.compare_tip')}
          icon={compareIcon}
          busy={busy() === 'compare'}
          onClick={handleCompare}
        />

        {/* Summarize */}
        <SynthBtn
          label={t('action.summarize')}
          tip={t('action.summarize_tip')}
          icon={summarizeIcon}
          busy={busy() === 'summarize'}
          onClick={handleSummarize}
        />

        <div style={{ width: '1px', height: '20px', background: 'rgba(255,255,255,0.08)' }} />

        {/* Ask agent — primary CTA */}
        <SynthBtn
          label={t('action.ask_agent')}
          tip={t('action.ask_agent_tip')}
          icon={askIcon}
          busy={false}
          primary
          onClick={handleAskAgent}
        />

        {/* Clear */}
        <button
          onClick={handleClear}
          title={t('input.selection.clear')}
          aria-label={t('input.selection.clear')}
          style={{
            width: '28px',
            height: '28px',
            border: 'none',
            background: 'transparent',
            cursor: 'pointer',
            color: 'var(--text-muted)',
            'border-radius': '8px',
            display: 'flex',
            'align-items': 'center',
            'justify-content': 'center',
            'margin-left': '2px',
            transition: 'background 120ms ease, color 120ms ease',
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.background = 'rgba(255,255,255,0.08)';
            e.currentTarget.style.color = 'var(--text-secondary)';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.background = 'transparent';
            e.currentTarget.style.color = 'var(--text-muted)';
          }}
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      </div>
    </Show>
  );
};

// ── Sub-components ─────────────────────────────────────────────────────────────

interface SynthBtnProps {
  label: string;
  tip?: string;
  icon: any;
  busy: boolean;
  primary?: boolean;
  onClick: () => void;
}

const SynthBtn: Component<SynthBtnProps> = (props) => (
  <button
    onClick={props.onClick}
    disabled={props.busy}
    title={props.tip ?? props.label}
    aria-label={props.label}
    style={{
      display: 'flex',
      'align-items': 'center',
      gap: '5px',
      padding: '7px 11px',
      'min-height': '32px',
      'border-radius': '9px',
      border: props.primary ? 'none' : '1px solid rgba(255,255,255,0.08)',
      background: props.busy
        ? 'rgba(255,184,77,0.15)'
        : props.primary
          ? 'linear-gradient(135deg, #FF7A3D 0%, #FFB84D 100%)'
          : 'rgba(255,255,255,0.04)',
      color: props.primary ? '#0a0a14' : props.busy ? 'var(--accent)' : 'var(--text-primary)',
      'font-size': '11px',
      'font-weight': props.primary ? '600' : '500',
      cursor: props.busy ? 'not-allowed' : 'pointer',
      opacity: props.busy ? '0.7' : '1',
      transition: 'background 150ms ease, transform 100ms ease, box-shadow 150ms ease',
      'box-shadow': props.primary ? '0 2px 12px rgba(255,122,61,0.35)' : 'none',
      'letter-spacing': '0.01em',
    }}
    onMouseEnter={(e) => {
      if (props.busy) return;
      if (props.primary) {
        e.currentTarget.style.background = 'linear-gradient(135deg, #FF8C50 0%, #FFC260 100%)';
        e.currentTarget.style.boxShadow = '0 4px 16px rgba(255,122,61,0.5)';
      } else {
        e.currentTarget.style.background = 'rgba(255,255,255,0.09)';
      }
    }}
    onMouseLeave={(e) => {
      if (props.busy) return;
      if (props.primary) {
        e.currentTarget.style.background = 'linear-gradient(135deg, #FF7A3D 0%, #FFB84D 100%)';
        e.currentTarget.style.boxShadow = '0 2px 12px rgba(255,122,61,0.35)';
      } else {
        e.currentTarget.style.background = 'rgba(255,255,255,0.04)';
      }
    }}
    onMouseDown={(e) => {
      if (!props.busy) e.currentTarget.style.transform = 'scale(0.96)';
    }}
    onMouseUp={(e) => {
      e.currentTarget.style.transform = 'scale(1)';
    }}
  >
    <Show when={props.busy} fallback={props.icon}>
      {spinnerIcon}
    </Show>
    <span>{props.label}</span>
  </button>
);

// ── Icons ──────────────────────────────────────────────────────────────────────

const mergeIcon = (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M6 3v12a4 4 0 004 4h8M18 3v6" />
    <path d="m14 7 4-4 4 4" />
  </svg>
);

const compareIcon = (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M10 3H4v18h6M14 3h6v18h-6M12 3v18" />
  </svg>
);

const summarizeIcon = (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <line x1="3" y1="6" x2="21" y2="6" />
    <line x1="3" y1="12" x2="15" y2="12" />
    <line x1="3" y1="18" x2="18" y2="18" />
  </svg>
);

const askIcon = (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z" />
  </svg>
);

const spinnerIcon = (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
    style={{ animation: 'spin 0.9s linear infinite' }}>
    <path d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" opacity=".25" />
    <path d="M21 12a9 9 0 00-9-9" />
  </svg>
);

export default SynthesisActionBar;
