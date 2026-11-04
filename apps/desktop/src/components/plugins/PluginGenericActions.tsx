/**
 * The `generic` floor (docs/Astral_Plugins.md §6.7): the plugin's callable
 * actions as forms (`lib/plugin-generic.ts`). A form whose scopes Rust says
 * are not `granted` is shown disabled with the scopes it needs; one Rust marks
 * `confirm` (a persistent write) asks for confirmation, in Astral's words,
 * before it runs. Results draw through the renderer by `uadp_type`,
 * or with `Unknown`.
 *
 * Field names, descriptions and results are plugin text: text nodes only.
 */

import { type Component, For, Show, createSignal } from 'solid-js';

import { AstralComponent } from '@astral/uadp-renderer';
import type { UadpObject } from '@astral/uadp-core';

import { t } from '../../i18n';
import type { PluginSummary } from '../../lib/commands';
import { buildParams, genericForms, resultObjects, type FormValues, type GenericForm } from '../../lib/plugin-generic';
import { scopeLabelKey } from '../../lib/plugin-types';
import { resultConfig } from '../../lib/plugin-views';
import { pluginsStore, runPluginAction } from '../../store/plugins';

const inputStyle = {
  padding: '5px 8px',
  background: 'var(--input-bg-rest, transparent)',
  border: '1px solid var(--input-border-rest, var(--border-subtle))',
  'border-radius': '6px',
  color: 'var(--text-primary)',
  'font-size': 'var(--font-small)',
  'font-family': 'inherit',
};

const btn = (primary = false) => ({
  padding: '4px 10px',
  'border-radius': '6px',
  border: primary ? 'none' : '1px solid var(--border-subtle)',
  background: primary ? 'var(--accent)' : 'transparent',
  color: primary ? '#fff' : 'var(--text-secondary)',
  'font-size': 'var(--font-caption)',
  'font-family': 'inherit',
  cursor: 'pointer',
});

const FormCard: Component<{ summary: PluginSummary; form: GenericForm }> = (props) => {
  const [values, setValues] = createSignal<FormValues>({});
  const [problem, setProblem] = createSignal<string | null>(null);
  const [confirming, setConfirming] = createSignal<Record<string, unknown> | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [result, setResult] = createSignal<Array<Record<string, unknown>> | null>(null);
  const [failed, setFailed] = createSignal<string | null>(null);

  const set = (name: string, v: string | boolean) => setValues({ ...values(), [name]: v });
  const usable = () => props.form.granted && props.summary.status === 'connected';

  function submit() {
    if (!usable()) return;
    setProblem(null);
    const built = buildParams(props.form, values());
    if (!built.ok) {
      const parts: string[] = [];
      if (built.missing.length) parts.push(t('plugins.generic.missing', { fields: built.missing.join(', ') }));
      if (built.invalid.length) parts.push(t('plugins.generic.invalid', { fields: built.invalid.join(', ') }));
      setProblem(parts.join(' · '));
      return;
    }
    if (props.form.confirm) setConfirming(built.params);
    else void run(built.params);
  }

  async function run(params: Record<string, unknown>) {
    setConfirming(null);
    setBusy(true);
    setFailed(null);
    const answer = await runPluginAction(props.summary.id, props.form.action, params);
    setBusy(false);
    if (answer === null) {
      setFailed(pluginsStore.error(props.summary.id)?.message ?? t('error.generic'));
      setResult(null);
      return;
    }
    setResult(resultObjects(answer));
  }

  return (
    <div
      data-generic-form={props.form.action}
      style={{ display: 'flex', 'flex-direction': 'column', gap: '8px', padding: '10px', 'border-radius': '10px', border: '1px solid var(--border-subtle)' }}
    >
      <div style={{ display: 'flex', 'align-items': 'baseline', gap: '6px', 'flex-wrap': 'wrap' }}>
        <span class="mono" style={{ 'font-size': 'var(--font-small)', 'font-weight': '600', color: 'var(--text-primary)' }}>{props.form.action}</span>
        <span class="mono" style={{ 'font-size': '10px', color: 'var(--text-muted)' }}>{props.form.method}</span>
      </div>
      <Show when={props.form.description}>
        <div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-secondary)' }}>{props.form.description}</div>
      </Show>

      <For each={props.form.fields}>
        {(f) => (
          <label style={{ display: 'flex', 'flex-direction': f.kind === 'boolean' ? 'row' : 'column', gap: '4px', 'font-size': 'var(--font-caption)', color: 'var(--text-secondary)' }}>
            <span>
              <span class="mono">{f.name}</span>
              <Show when={!f.required}>
                <span style={{ color: 'var(--text-muted)' }}> ({t('plugins.generic.optional')})</span>
              </Show>
            </span>
            <Show when={f.kind === 'boolean'}>
              <input type="checkbox" data-field={f.name} checked={values()[f.name] === true} onChange={(e) => set(f.name, e.currentTarget.checked)} />
            </Show>
            <Show when={f.kind === 'choice'}>
              <select data-field={f.name} style={inputStyle} value={String(values()[f.name] ?? '')} onChange={(e) => set(f.name, e.currentTarget.value)}>
                <option value="">{t('plugins.generic.choose')}</option>
                <For each={f.options}>{(o) => <option value={o}>{o}</option>}</For>
              </select>
            </Show>
            <Show when={f.kind === 'text' || f.kind === 'number'}>
              <input
                data-field={f.name}
                type="text"
                inputmode={f.kind === 'number' ? 'decimal' : 'text'}
                style={inputStyle}
                value={String(values()[f.name] ?? '')}
                onInput={(e) => set(f.name, e.currentTarget.value)}
              />
            </Show>
          </label>
        )}
      </For>

      <Show when={!props.form.granted}>
        <div data-generic-not-granted style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>
          {t('plugins.generic.not_granted', {
            app: props.summary.name,
            scopes: props.form.scopes.map((sc) => (scopeLabelKey(sc) ? t(scopeLabelKey(sc)!) : sc)).join(' · '),
          })}
        </div>
      </Show>

      <Show when={problem()}>
        <div role="alert" style={{ 'font-size': 'var(--font-caption)', color: '#FF8A8A' }}>{problem()}</div>
      </Show>

      <Show
        when={confirming()}
        fallback={
          <div>
            <button
              data-generic-run
              style={{ ...btn(true), opacity: busy() || !usable() ? '0.6' : '1', cursor: usable() ? 'pointer' : 'not-allowed' }}
              disabled={busy() || !usable()}
              onClick={submit}
            >
              {busy() ? t('common.loading') : t('plugins.generic.run')}
            </button>
          </div>
        }
      >
        {(params) => (
          <div data-generic-confirm style={{ display: 'flex', 'flex-direction': 'column', gap: '6px', padding: '8px', 'border-radius': '8px', background: 'rgba(245,165,36,0.08)' }}>
            <span style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-primary)' }}>
              {t('plugins.generic.confirm', { action: props.form.action, app: props.summary.name })}
            </span>
            <pre class="mono" style={{ margin: '0', 'font-size': '10px', color: 'var(--text-muted)', 'white-space': 'pre-wrap', 'word-break': 'break-all' }}>
              {JSON.stringify(params(), null, 2)}
            </pre>
            <div style={{ display: 'flex', gap: '6px' }}>
              <button data-generic-confirm-yes style={btn(true)} onClick={() => void run(params())}>{t('plugins.generic.confirm_yes')}</button>
              <button style={btn()} onClick={() => setConfirming(null)}>{t('common.cancel')}</button>
            </div>
          </div>
        )}
      </Show>

      <Show when={failed()}>
        <div role="alert" style={{ 'font-size': 'var(--font-caption)', color: '#FF8A8A' }}>{failed()}</div>
      </Show>
      <Show when={result()}>
        {(objs) => (
          <Show
            when={objs().length > 0}
            fallback={<div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>{t('plugins.generic.no_result', { app: props.summary.name })}</div>}
          >
            <div data-generic-result style={{ display: 'flex', 'flex-direction': 'column', gap: '6px' }}>
              <For each={objs()}>
                {(o) => <AstralComponent data={o as unknown as UadpObject} config={resultConfig(String(o.uadp_type))} />}
              </For>
            </div>
          </Show>
        )}
      </Show>
    </div>
  );
};

export const PluginGenericActions: Component<{ summary: PluginSummary }> = (props) => {
  const forms = () => genericForms(props.summary);
  return (
    <div data-plugin-generic style={{ display: 'flex', 'flex-direction': 'column', gap: '10px' }}>
      <Show
        when={forms().length > 0}
        fallback={<div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>{t('plugins.generic.no_actions', { app: props.summary.name })}</div>}
      >
        <For each={forms()}>{(f) => <FormCard summary={props.summary} form={f} />}</For>
      </Show>
    </div>
  );
};
