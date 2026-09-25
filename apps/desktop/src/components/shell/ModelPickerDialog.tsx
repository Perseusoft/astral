import { type Component, For, Show, createSignal, createMemo } from 'solid-js';
import { Dynamic, Portal } from 'solid-js/web';
import { logoForVendor } from '../../lib/provider-logos';
import { providerBadge } from '../../lib/provider-icon';
import { labelForProvider } from '../../lib/model-labels';
import { t } from '../../i18n';

export interface PickableModel {
  id: string;
  name?: string;
  cooldown?: boolean;
}

interface Props {
  open: boolean;
  models: PickableModel[];
  current: string; // '' = Auto
  onClose: () => void;
  onSelect: (id: string) => void;
}

function vendorOf(id: string): string {
  return (id.split('/')[0] || '').toLowerCase();
}
function prettyVendor(v: string): string {
  const map: Record<string, string> = {
    openai: 'OpenAI', anthropic: 'Anthropic', google: 'Google', 'meta-llama': 'Meta',
    meta: 'Meta', deepseek: 'DeepSeek', 'x-ai': 'xAI', xai: 'xAI', mistralai: 'Mistral',
    mistral: 'Mistral', qwen: 'Qwen', cohere: 'Cohere', perplexity: 'Perplexity',
  };
  return map[v] || (v ? v[0].toUpperCase() + v.slice(1) : t('common.other'));
}

/** Small round brand mark — real logo when known, else a colored initial. */
const Mark: Component<{ id: string; size?: number }> = (props) => {
  const vendor = () => vendorOf(props.id);
  const logo = () => logoForVendor(vendor());
  const badge = () => providerBadge(props.id);
  const s = () => props.size ?? 26;
  return (
    <span style={{
      display: 'inline-flex', 'align-items': 'center', 'justify-content': 'center',
      width: `${s()}px`, height: `${s()}px`, 'border-radius': '8px', 'flex-shrink': '0',
      background: logo()?.color ?? badge().color, color: '#fff',
      'font-size': `${Math.round(s() * 0.42)}px`, 'font-weight': '700',
    }}>
      <Show when={logo()} fallback={badge().letter}>
        {(l) => <Dynamic component={l().Icon} size={Math.round(s() * 0.6)} />}
      </Show>
    </span>
  );
};

const ModelPickerDialog: Component<Props> = (props) => {
  const [query, setQuery] = createSignal('');

  // Group models by vendor, filtered by the search query.
  const groups = createMemo(() => {
    const q = query().trim().toLowerCase();
    const filtered = props.models.filter((m) =>
      !q || (m.name ?? m.id).toLowerCase().includes(q) || m.id.toLowerCase().includes(q),
    );
    const byVendor = new Map<string, PickableModel[]>();
    for (const m of filtered) {
      const v = vendorOf(m.id);
      if (!byVendor.has(v)) byVendor.set(v, []);
      byVendor.get(v)!.push(m);
    }
    return [...byVendor.entries()].sort((a, b) => prettyVendor(a[0]).localeCompare(prettyVendor(b[0])));
  });

  return (
    <Show when={props.open}>
      <Portal>
      <div
        onClick={props.onClose}
        style={{
          position: 'fixed', inset: '0', 'z-index': '10000',
          background: 'rgba(0,0,0,0.45)', 'backdrop-filter': 'blur(3px)',
          display: 'flex', 'align-items': 'center', 'justify-content': 'center',
        }}
      >
        <div
          class="animate-scale-in"
          onClick={(e) => e.stopPropagation()}
          style={{
            width: '440px', 'max-width': 'calc(100vw - 48px)', 'max-height': '72vh',
            background: 'var(--panel-bg)', 'backdrop-filter': 'var(--panel-blur)',
            border: '1px solid var(--border-subtle)', 'border-radius': '18px',
            'box-shadow': 'var(--shadow-panel)', overflow: 'hidden',
            display: 'flex', 'flex-direction': 'column',
          }}
        >
          {/* Header */}
          <div style={{ padding: '16px 18px 10px', 'border-bottom': '1px solid var(--border-subtle)' }}>
            <div style={{ display: 'flex', 'align-items': 'center', 'justify-content': 'space-between', 'margin-bottom': '10px' }}>
              <span style={{ 'font-size': 'var(--font-h2)', 'font-weight': 'var(--font-weight-bold)', color: 'var(--text-primary)' }}>
                {t('modelpicker.title')}
              </span>
              <button onClick={props.onClose} title={t('common.close')} aria-label={t('common.close')} style={{
                background: 'rgba(255,255,255,0.06)', border: '1px solid var(--border-subtle)',
                'border-radius': '8px', cursor: 'pointer', color: 'var(--text-muted)', padding: '4px 7px', display: 'flex',
              }}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6 6 18M6 6l12 12" /></svg>
              </button>
            </div>
            <input
              type="text"
              autofocus
              placeholder={t('modelpicker.search')}
              value={query()}
              onInput={(e) => setQuery(e.currentTarget.value)}
              style={{
                width: '100%', 'box-sizing': 'border-box', padding: '8px 12px',
                background: 'var(--input-bg-rest)', border: '1px solid var(--input-border-rest)',
                'border-radius': '9px', color: 'var(--text-primary)', 'font-size': 'var(--font-small)',
                'font-family': 'inherit', outline: 'none',
              }}
            />
          </div>

          {/* Body */}
          <div style={{ flex: '1', 'overflow-y': 'auto', padding: '8px' }}>
            {/* Auto */}
            <button
              onClick={() => { props.onSelect(''); props.onClose(); }}
              title={t('topbar.model_auto_tip')}
              style={{
                width: '100%', display: 'flex', 'align-items': 'center', gap: '10px',
                padding: '10px 12px', 'border-radius': '11px', border: 'none', cursor: 'pointer',
                background: props.current === '' ? 'var(--accent-bg)' : 'transparent',
                'text-align': 'left', 'margin-bottom': '2px',
              }}
              onMouseEnter={(e) => { if (props.current !== '') e.currentTarget.style.background = 'rgba(255,255,255,0.05)'; }}
              onMouseLeave={(e) => { if (props.current !== '') e.currentTarget.style.background = 'transparent'; }}
            >
              <span style={{
                display: 'inline-flex', 'align-items': 'center', 'justify-content': 'center',
                width: '26px', height: '26px', 'border-radius': '8px', 'flex-shrink': '0',
                background: 'linear-gradient(135deg, #FF7A3D, #00C9DB)', color: '#fff',
              }}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8" />
                </svg>
              </span>
              <span style={{ flex: '1' }}>
                <span style={{ display: 'block', 'font-size': 'var(--font-small)', 'font-weight': 'var(--font-weight-semibold)', color: props.current === '' ? 'var(--accent)' : 'var(--text-primary)' }}>{t('input.model.auto')}</span>
                <span style={{ display: 'block', 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>{t('modelpicker.auto_desc')}</span>
              </span>
              <Show when={props.current === ''}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="2.5"><path d="M20 6L9 17l-5-5" /></svg>
              </Show>
            </button>

            <For each={groups()}>
              {([vendor, models]) => (
                <div style={{ 'margin-top': '6px' }}>
                  <div style={{
                    'font-size': '10px', 'font-weight': '700', 'letter-spacing': '0.06em',
                    'text-transform': 'uppercase', color: 'var(--text-ghost)', padding: '6px 12px 4px',
                  }}>
                    {prettyVendor(vendor)}
                  </div>
                  <For each={models}>
                    {(m) => {
                      const selected = () => props.current === m.id;
                      return (
                        <button
                          onClick={() => { props.onSelect(m.id); props.onClose(); }}
                          title={t(m.cooldown ? 'topbar.model_cooldown_tip' : 'topbar.model_select_tip', { model: m.name ?? labelForProvider(m.id) })}
                          style={{
                            width: '100%', display: 'flex', 'align-items': 'center', gap: '10px',
                            padding: '9px 12px', 'border-radius': '11px', border: 'none', cursor: 'pointer',
                            background: selected() ? 'var(--accent-bg)' : 'transparent', 'text-align': 'left',
                            opacity: m.cooldown ? '0.6' : '1',
                          }}
                          onMouseEnter={(e) => { if (!selected()) e.currentTarget.style.background = 'rgba(255,255,255,0.05)'; }}
                          onMouseLeave={(e) => { if (!selected()) e.currentTarget.style.background = 'transparent'; }}
                        >
                          <Mark id={m.id} />
                          <span style={{ flex: '1', 'min-width': '0' }}>
                            <span style={{ display: 'block', 'font-size': 'var(--font-small)', 'font-weight': 'var(--font-weight-semibold)', color: selected() ? 'var(--accent)' : 'var(--text-primary)', 'white-space': 'nowrap', overflow: 'hidden', 'text-overflow': 'ellipsis' }}>
                              {m.name ?? labelForProvider(m.id)}
                            </span>
                            <span style={{ display: 'block', 'font-size': '10px', color: 'var(--text-ghost)', 'white-space': 'nowrap', overflow: 'hidden', 'text-overflow': 'ellipsis' }}>{m.id}</span>
                          </span>
                          <Show when={m.cooldown}>
                            <span style={{ 'font-size': '9px', 'font-weight': '700', 'text-transform': 'uppercase', padding: '1px 5px', 'border-radius': '4px', background: 'rgba(226,75,74,0.15)', color: '#e2555a', border: '1px solid rgba(226,75,74,0.3)' }}>{t('modelpicker.quota')}</span>
                          </Show>
                          <Show when={selected()}>
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="2.5"><path d="M20 6L9 17l-5-5" /></svg>
                          </Show>
                        </button>
                      );
                    }}
                  </For>
                </div>
              )}
            </For>

            <Show when={groups().length === 0}>
              <div style={{ padding: '24px', 'text-align': 'center', color: 'var(--text-muted)', 'font-size': 'var(--font-small)' }}>
                <Show when={props.models.length === 0} fallback={t('modelpicker.no_match', { query: query() })}>
                  {t('modelpicker.none_enabled')}
                </Show>
              </div>
            </Show>
          </div>
        </div>
      </div>
      </Portal>
    </Show>
  );
};

export default ModelPickerDialog;
