/**
 * One browser-mode turn (#17) inside an assistant message: the live tool steps
 * (`chat-browser:step`), Stop while it runs, then the model's answer or a
 * friendly error with what to do about it.
 *
 * Same visual language as `ThoughtTrace.tsx` (a quiet timeline above the
 * answer), but its own component: a browser step has an index, arguments and a
 * result line, and a phase has none of those.
 */

import { type Component, For, Show } from 'solid-js';

import { t } from '../../i18n';
import {
  OPEN_MODEL_PICKER_EVENT,
  browserErrorAction,
  browserErrorKey,
  type BrowserStep,
} from '../../lib/browser-agent';
import { openSettingsTab } from '../../lib/connector-intents';
import { OPEN_SETTINGS_EVENT } from '../../lib/tour-steps';
import type { BrowserTurnView } from '../../store/chat';
import ChatMarkdown from './ChatMarkdown';

const BROWSE = '#00C9DB';

interface Props {
  view: BrowserTurnView;
  /** The final answer (markdown) once the turn is done. */
  content: string;
  onStop: () => void;
}

const StepIcon: Component<{ step: BrowserStep }> = (props) => (
  <span
    aria-hidden="true"
    style={{ width: '12px', display: 'inline-flex', 'justify-content': 'center', 'flex-shrink': '0' }}
  >
    <Show
      when={props.step.status !== 'running'}
      fallback={
        <span
          style={{
            width: '9px',
            height: '9px',
            'border-radius': '50%',
            border: `1.5px solid ${BROWSE}55`,
            'border-top-color': BROWSE,
            animation: 'spin 0.8s linear infinite',
          }}
        />
      }
    >
      <Show
        when={props.step.status === 'ok'}
        fallback={
          <span style={{ color: props.step.errorCode === 'not_run' ? 'var(--text-ghost)' : '#ef4444', 'font-weight': '700', 'font-size': '11px' }}>
            {props.step.errorCode === 'not_run' ? '–' : '✗'}
          </span>
        }
      >
        <span style={{ color: '#22c55e', 'font-weight': '700', 'font-size': '11px' }}>✓</span>
      </Show>
    </Show>
  </span>
);

function stepStatusLabel(s: BrowserStep): string {
  if (s.status === 'running') return t('browse.step.running');
  if (s.status === 'ok') return t('browse.step.ok');
  if (s.errorCode === 'not_run') return t('browse.step.not_run');
  return t('browse.step.error');
}

const StepRow: Component<{ step: BrowserStep }> = (props) => (
  <li
    data-browser-step={props.step.index}
    data-status={props.step.status}
    aria-label={`${props.step.index}. ${props.step.tool} — ${stepStatusLabel(props.step)}`}
    style={{ display: 'flex', 'flex-direction': 'column', gap: '1px', padding: '2px 0' }}
  >
    <div style={{ display: 'flex', 'align-items': 'center', gap: '6px', 'min-width': '0' }}>
      <span class="mono" style={{ 'font-size': '9px', color: 'var(--text-ghost)', 'min-width': '14px', 'text-align': 'right' }}>
        {props.step.index}
      </span>
      <StepIcon step={props.step} />
      <span class="mono" style={{ 'font-size': '10.5px', 'font-weight': '600', color: props.step.status === 'running' ? 'var(--text-primary)' : 'var(--text-secondary)' }}>
        {props.step.tool}
      </span>
      <Show when={props.step.args}>
        <span
          class="mono"
          title={props.step.args}
          style={{ 'font-size': '10px', color: 'var(--text-muted)', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap', 'min-width': '0', flex: '1' }}
        >
          {props.step.args}
        </span>
      </Show>
    </div>
    <Show when={props.step.result && props.step.status !== 'running'}>
      <div
        data-step-result
        title={props.step.result}
        style={{
          'padding-left': '38px',
          'font-size': '10px',
          color: props.step.status === 'error' && props.step.errorCode !== 'not_run' ? '#ef4444' : 'var(--text-ghost)',
          overflow: 'hidden',
          'text-overflow': 'ellipsis',
          'white-space': 'nowrap',
        }}
      >
        {props.step.result}
      </div>
    </Show>
  </li>
);

const actionButton = {
  height: '22px',
  padding: '0 10px',
  'border-radius': '6px',
  border: `1px solid ${BROWSE}55`,
  background: `${BROWSE}14`,
  color: BROWSE,
  'font-size': '10.5px',
  'font-weight': '600',
  'font-family': 'inherit',
  cursor: 'pointer',
  'align-self': 'flex-start',
} as const;

const BrowserTurn: Component<Props> = (props) => {
  const running = () => props.view.status === 'running';
  const action = () => (props.view.errorCode ? browserErrorAction(props.view.errorCode) : null);

  return (
    <div data-browser-turn={props.view.status} style={{ display: 'flex', 'flex-direction': 'column', gap: '8px', 'min-width': '0' }}>
      {/* Header: what is happening, and Stop while it runs. */}
      <div style={{ display: 'flex', 'align-items': 'center', gap: '6px', 'font-size': '10.5px', color: BROWSE, 'font-weight': '600' }}>
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
          <circle cx="12" cy="12" r="10" />
          <path d="M2 12h20M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20" />
        </svg>
        <span style={{ flex: '1' }}>{running() ? t('browse.turn.running') : t('browse.turn.title')}</span>
        <Show when={running()}>
          <button
            type="button"
            data-browser-stop
            title={t('browse.stop_tip')}
            onClick={() => props.onStop()}
            style={{ ...actionButton, height: '20px', padding: '0 8px', border: '1px solid rgba(239,68,68,0.45)', background: 'rgba(239,68,68,0.10)', color: '#ef4444', 'font-weight': '700' }}
          >
            {t('browse.stop')}
          </button>
        </Show>
      </div>

      {/* Steps */}
      <Show
        when={props.view.steps.length > 0}
        fallback={
          <Show when={running()}>
            <div style={{ 'font-size': '10.5px', color: 'var(--text-muted)' }}>{t('browse.turn.thinking')}</div>
          </Show>
        }
      >
        <details
          open={running()}
          style={{ padding: '4px 8px 6px', background: 'rgba(255,255,255,0.03)', border: '1px solid var(--border-subtle)', 'border-radius': '8px' }}
        >
          <summary style={{ cursor: 'pointer', 'font-size': '10.5px', color: 'var(--text-muted)', 'list-style': 'none', 'user-select': 'none' }}>
            {t(props.view.steps.length === 1 ? 'browse.steps.count_one' : 'browse.steps.count', { count: String(props.view.steps.length) })}
          </summary>
          <ol style={{ margin: '4px 0 0', padding: '0', 'list-style': 'none' }}>
            <For each={props.view.steps}>{(s) => <StepRow step={s} />}</For>
          </ol>
        </details>
      </Show>

      {/* Answer */}
      <Show when={props.view.status === 'done'}>
        <ChatMarkdown text={props.content || t('common.done')} />
        <Show when={props.view.model}>
          <span style={{ 'font-size': '9px', color: 'var(--text-ghost)' }}>
            {t('browse.turn.footer', { model: props.view.model ?? '', count: String(props.view.toolCalls ?? props.view.steps.length) })}
          </span>
        </Show>
      </Show>

      {/* How it ended without an answer */}
      <Show when={(props.view.status === 'error' || props.view.status === 'stopped') && props.view.errorCode}>
        <div role={props.view.status === 'error' ? 'alert' : 'status'} data-browser-error={props.view.errorCode} style={{ display: 'flex', 'flex-direction': 'column', gap: '6px' }}>
          <span style={{ color: props.view.status === 'stopped' ? 'var(--text-secondary)' : 'var(--text-primary)' }}>
            {t(browserErrorKey(props.view.errorCode!))}
          </span>
          <Show when={action() === 'open_keys'}>
            <button type="button" data-browser-action="open_keys" style={actionButton} onClick={() => openSettingsTab(OPEN_SETTINGS_EVENT, 'keys')}>
              {t('browse.action.open_keys')}
            </button>
          </Show>
          <Show when={action() === 'pick_model'}>
            <button type="button" data-browser-action="pick_model" style={actionButton} onClick={() => window.dispatchEvent(new CustomEvent(OPEN_MODEL_PICKER_EVENT))}>
              {t('browse.action.pick_model')}
            </button>
          </Show>
          <Show when={props.view.errorDetail && props.view.errorCode !== 'stopped' && props.view.errorCode !== 'busy'}>
            <span class="mono" style={{ 'font-size': '9.5px', color: 'var(--text-ghost)', 'word-break': 'break-word' }}>
              {props.view.errorDetail}
            </span>
          </Show>
        </div>
      </Show>
    </div>
  );
};

export default BrowserTurn;
