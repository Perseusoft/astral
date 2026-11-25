import { type Component, For, Show, createSignal, createMemo, onMount } from 'solid-js';
import { Button } from '@astral/astral-ui';
import { enabledModels, setEnabledModels, DEFAULT_MODELS, type OpenRouterModel } from '../../store/openrouter-models';
import { CheckIcon } from '../../lib/icons';
import { Dynamic } from 'solid-js/web';
import { providerMark } from '../../lib/provider-mark';
import { t } from '../../i18n';

/**
 * Round brand mark for a model id — real logo when known, else colored initial.
 *
 * Through `providerMark`, the one resolver, rather than composing
 * `logoForVendor` and `providerBadge` here: that private composition is the
 * shape of the bug `lib/provider-mark.ts` documents. The result is identical
 * for every id — the same `vendorOf`, the same logo-colour-wins rule.
 */
const ModelMark: Component<{ id: string }> = (props) => {
  const mark = () => providerMark(props.id);
  return (
    <span style={{
      display: 'inline-flex', 'align-items': 'center', 'justify-content': 'center',
      width: '24px', height: '24px', 'border-radius': '7px', 'flex-shrink': '0',
      background: mark().color, color: '#fff',
      'font-size': '11px', 'font-weight': '700',
    }}>
      <Show when={mark().logo} fallback={mark().badge.letter}>
        {(l) => <Dynamic component={l().Icon} size={14} />}
      </Show>
    </span>
  );
};

type FetchStatus = 'idle' | 'loading' | 'ok' | 'error';

/**
 * Lets the user browse OpenRouter's live model catalog and pick which
 * ones show up in Astral's model picker (top of the chat input).
 */
const OpenRouterModelPicker: Component = () => {
  const [status, setStatus] = createSignal<FetchStatus>('idle');
  const [catalog, setCatalog] = createSignal<OpenRouterModel[]>([]);
  const [query, setQuery] = createSignal('');
  const [picked, setPicked] = createSignal<Set<string>>(new Set(enabledModels().map((m) => m.id)));
  const [saved, setSaved] = createSignal(false);

  onMount(() => {
    setStatus('loading');
    fetch('https://openrouter.ai/api/v1/models')
      .then((r) => r.json())
      .then((data: { data?: Array<{ id: string; name?: string }> }) => {
        const models = (data.data ?? [])
          .map((m) => ({ id: m.id, name: m.name || m.id }))
          .sort((a, b) => a.id.localeCompare(b.id));
        setCatalog(models.length ? models : DEFAULT_MODELS);
        setStatus('ok');
      })
      .catch(() => {
        setCatalog(DEFAULT_MODELS);
        setStatus('error');
      });
  });

  const filtered = createMemo(() => {
    const q = query().trim().toLowerCase();
    const list = catalog();
    if (!q) return list.slice(0, 200); // cap render count; search narrows it down
    return list.filter((m) => m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q)).slice(0, 200);
  });

  function toggle(id: string) {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setSaved(false);
  }

  function handleSave() {
    const ids = picked();
    const chosen = catalog().filter((m) => ids.has(m.id));
    setEnabledModels(chosen);
    setSaved(true);
  }

  return (
    <div style={{
      'margin-top': '10px',
      'padding-top': '12px',
      'border-top': '1px solid var(--border-subtle)',
      display: 'flex',
      'flex-direction': 'column',
      gap: '8px',
    }}>
      <div style={{ display: 'flex', 'align-items': 'center', 'justify-content': 'space-between' }}>
        <span style={{ 'font-size': 'var(--font-small)', 'font-weight': 'var(--font-weight-semibold)', color: 'var(--text-primary)' }}>
          {t('orpicker.title')}
        </span>
        <span style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>
          {t('orpicker.selected', { count: String(picked().size) })}
        </span>
      </div>

      <input
        type="text"
        placeholder={t('orpicker.search')}
        value={query()}
        onInput={(e) => setQuery(e.currentTarget.value)}
        style={{
          padding: '6px 10px',
          background: 'var(--input-bg-rest)',
          border: '1px solid var(--input-border-rest)',
          'border-radius': '7px',
          color: 'var(--text-primary)',
          'font-size': 'var(--font-small)',
          'font-family': 'inherit',
          outline: 'none',
        }}
      />

      <Show when={status() === 'loading'}>
        <div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', padding: '8px 0' }}>
          {t('orpicker.loading')}
        </div>
      </Show>
      <Show when={status() === 'error'}>
        <div style={{ 'font-size': 'var(--font-caption)', color: 'var(--danger)', padding: '4px 0' }}>
          {t('orpicker.offline')}
        </div>
      </Show>

      <div style={{
        'max-height': '260px',
        'overflow-y': 'auto',
        display: 'flex',
        'flex-direction': 'column',
        gap: '3px',
        border: '1px solid var(--border-subtle)',
        'border-radius': '10px',
        padding: '5px',
      }}>
        <For each={filtered()}>
          {(m) => {
            const on = () => picked().has(m.id);
            return (
              <div
                onClick={() => toggle(m.id)}
                title={t(on() ? 'orpicker.remove_tip' : 'orpicker.add_tip', { model: m.name ?? m.id })}
                style={{
                  display: 'flex', 'align-items': 'center', gap: '10px',
                  padding: '8px 10px', 'border-radius': '9px', cursor: 'pointer',
                  background: on() ? 'var(--accent-bg)' : 'transparent',
                  transition: 'background 120ms ease',
                }}
                onMouseEnter={(e) => { if (!on()) e.currentTarget.style.background = 'var(--surface-2)'; }}
                onMouseLeave={(e) => { if (!on()) e.currentTarget.style.background = 'transparent'; }}
              >
                <ModelMark id={m.id} />
                <span style={{ flex: '1', 'min-width': '0' }}>
                  <span style={{ display: 'block', 'font-size': 'var(--font-small)', 'font-weight': 'var(--font-weight-semibold)', color: 'var(--text-primary)', 'white-space': 'nowrap', overflow: 'hidden', 'text-overflow': 'ellipsis' }}>{m.name}</span>
                  <span style={{ display: 'block', 'font-size': '10px', color: 'var(--text-ghost)', 'white-space': 'nowrap', overflow: 'hidden', 'text-overflow': 'ellipsis' }}>{m.id}</span>
                </span>
                {/* Custom check pill */}
                <span style={{
                  width: '20px', height: '20px', 'border-radius': '6px', 'flex-shrink': '0',
                  display: 'inline-flex', 'align-items': 'center', 'justify-content': 'center',
                  background: on() ? 'var(--accent)' : 'transparent',
                  border: on() ? '1px solid var(--accent)' : '1.5px solid var(--border-default)',
                  color: 'var(--on-accent)', transition: 'all 120ms ease',
                }}>
                  <Show when={on()}>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M20 6L9 17l-5-5" /></svg>
                  </Show>
                </span>
              </div>
            );
          }}
        </For>
        <Show when={filtered().length === 0 && status() === 'ok'}>
          <div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', padding: '10px', 'text-align': 'center' }}>
            {t('modelpicker.no_match', { query: query() })}
          </div>
        </Show>
      </div>

      <div style={{ display: 'flex', 'align-items': 'center', gap: '8px' }}>
        <Button variant="primary" size="sm" onClick={handleSave} title={t('orpicker.save_tip')}>
          {t('orpicker.save')}
        </Button>
        <Show when={saved()}>
          <span style={{ display: 'inline-flex', 'align-items': 'center', gap: '4px', 'font-size': 'var(--font-caption)', color: 'var(--success)' }}>
            <CheckIcon size={13} /> {t('common.saved')}
          </span>
        </Show>
      </div>
    </div>
  );
};

export default OpenRouterModelPicker;
