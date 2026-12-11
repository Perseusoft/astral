/**
 * The scenario picker of the request editor (#212): "Scenario: Default" plus the request's named variants, and
 * new / duplicate / rename / delete. The request's own fields are the implicit `Default`; a scenario carries
 * only the groups it overrides. Everything is edited in the draft and written by Save, like the request itself.
 */

import { type Component, For, Show, createSignal } from 'solid-js';

import { t } from '../../i18n';
import { CopyIcon, PencilIcon, PlusIcon, ResetIcon, TrashIcon } from '../../lib/icons';
import { DEFAULT_SCENARIO, MAX_SCENARIOS, scenarioOverrides, type ScenarioGroup } from '../../lib/requests';
import {
  addScenario,
  clearScenarioError,
  deleteSelectedScenario,
  duplicateSelectedScenario,
  renameSelectedScenario,
  requestsDraft,
  requestsScenario,
  resetScenarioOverride,
  scenarioError,
  selectScenario,
} from '../../store/requests';
import { IconButton } from './IconButton';
import { buttonStyle, chipStyle, inputStyle, primaryButtonStyle } from './requests-ui';

type Mode = 'new' | 'rename' | 'delete' | null;

export const RequestScenarioBar: Component = () => {
  const [mode, setMode] = createSignal<Mode>(null);
  const [text, setText] = createSignal('');
  const names = () => requestsDraft().scenarios.map((s) => s.name);
  const selected = () => requestsScenario();
  const close = () => {
    setMode(null);
    clearScenarioError();
  };
  const open = (m: Exclude<Mode, null>) => {
    clearScenarioError();
    setText(m === 'rename' ? selected() ?? '' : '');
    setMode(mode() === m ? null : m);
  };

  return (
    <div data-requests-scenario-bar style={{ display: 'flex', 'flex-direction': 'column', gap: '4px', 'min-width': '0' }}>
      <div style={{ display: 'flex', gap: '4px', 'align-items': 'center', 'min-width': '0', 'flex-wrap': 'wrap' }}>
        <label style={{ display: 'flex', gap: '6px', 'align-items': 'center', 'font-size': 'var(--font-small)', color: 'var(--text-secondary)', 'min-width': '0' }}>
          {t('requests.scenario')}
          <select
            data-requests-scenario
            aria-label={t('requests.scenario')}
            value={selected() ?? DEFAULT_SCENARIO}
            onChange={(e) => { close(); selectScenario(e.currentTarget.value === DEFAULT_SCENARIO ? null : e.currentTarget.value); }}
            style={{ ...inputStyle, 'max-width': '220px', 'text-overflow': 'ellipsis' }}
          >
            <option value={DEFAULT_SCENARIO} selected={selected() === null}>{DEFAULT_SCENARIO}</option>
            <For each={names()}>{(n) => <option value={n} selected={selected() === n}>{n}</option>}</For>
          </select>
        </label>
        <IconButton label={t('requests.scenario_new')} disabled={names().length >= MAX_SCENARIOS} onClick={() => open('new')} attrs={{ 'data-requests-scenario-new': '' }}>
          <PlusIcon size={13} />
        </IconButton>
        <IconButton label={t('requests.scenario_duplicate')} disabled={selected() === null} onClick={() => { close(); duplicateSelectedScenario(); }} attrs={{ 'data-requests-scenario-duplicate': '' }}>
          <CopyIcon size={13} />
        </IconButton>
        <IconButton label={t('requests.scenario_rename')} disabled={selected() === null} onClick={() => open('rename')} attrs={{ 'data-requests-scenario-rename': '' }}>
          <PencilIcon size={13} />
        </IconButton>
        <IconButton label={t('requests.scenario_delete')} danger disabled={selected() === null} onClick={() => open('delete')} attrs={{ 'data-requests-scenario-delete': '' }}>
          <TrashIcon size={13} />
        </IconButton>
        <Show when={selected() === null && names().length > 0}>
          <span data-requests-scenario-hint style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>{t('requests.scenario_count', { n: String(names().length) })}</span>
        </Show>
      </div>

      <Show when={mode() === 'new'}>
        <form
          data-requests-scenario-form="new"
          style={{ display: 'flex', gap: '4px', 'align-items': 'center', 'flex-wrap': 'wrap' }}
          onSubmit={(e) => {
            e.preventDefault();
            if (addScenario(text(), false)) close();
          }}
        >
          <input
            data-requests-scenario-name
            aria-label={t('requests.scenario_name')}
            placeholder={t('requests.scenario_name_placeholder')}
            value={text()}
            ref={(el) => queueMicrotask(() => el.focus())}
            onInput={(e) => { setText(e.currentTarget.value); clearScenarioError(); }}
            onKeyDown={(e) => { if (e.key === 'Escape') close(); }}
            style={{ ...inputStyle, flex: '1', 'min-width': '120px' }}
          />
          <button type="submit" data-requests-scenario-from-current title={t('requests.scenario_from_current_hint')} style={primaryButtonStyle}>{t('requests.scenario_from_current')}</button>
          <button type="button" data-requests-scenario-blank title={t('requests.scenario_blank_hint')} onClick={() => { if (addScenario(text(), true)) close(); }} style={buttonStyle}>{t('requests.scenario_blank')}</button>
          <button type="button" onClick={close} style={buttonStyle}>{t('requests.cancel')}</button>
        </form>
      </Show>

      <Show when={mode() === 'rename' && selected() !== null}>
        <form
          data-requests-scenario-form="rename"
          style={{ display: 'flex', gap: '4px', 'align-items': 'center' }}
          onSubmit={(e) => {
            e.preventDefault();
            if (renameSelectedScenario(text())) close();
          }}
        >
          <input
            data-requests-scenario-name
            aria-label={t('requests.scenario_name')}
            value={text()}
            ref={(el) => queueMicrotask(() => { el.focus(); el.select(); })}
            onInput={(e) => { setText(e.currentTarget.value); clearScenarioError(); }}
            onKeyDown={(e) => { if (e.key === 'Escape') close(); }}
            style={{ ...inputStyle, flex: '1' }}
          />
          <button type="submit" data-requests-scenario-rename-ok style={primaryButtonStyle}>{t('requests.scenario_rename')}</button>
          <button type="button" onClick={close} style={buttonStyle}>{t('requests.cancel')}</button>
        </form>
      </Show>

      <Show when={mode() === 'delete' && selected() !== null}>
        <div data-requests-scenario-delete-confirm role="alertdialog" style={{ display: 'flex', gap: '6px', 'align-items': 'center', 'flex-wrap': 'wrap', border: '1px solid var(--red)', 'border-radius': 'var(--radius-md)', padding: 'var(--space-2)', 'font-size': 'var(--font-small)' }}>
          <span style={{ flex: '1', 'min-width': '0', 'overflow-wrap': 'anywhere' }}>{t('requests.scenario_delete_confirm', { name: selected() ?? '' })}</span>
          <button type="button" data-requests-scenario-delete-yes onClick={() => { close(); deleteSelectedScenario(); }} style={{ ...buttonStyle, background: 'var(--red)', color: '#fff', 'border-color': 'var(--red)' }}>{t('requests.delete')}</button>
          <button type="button" data-requests-scenario-delete-no onClick={close} style={buttonStyle}>{t('requests.cancel')}</button>
        </div>
      </Show>

      <Show when={scenarioError()}>
        <div data-requests-scenario-error role="alert" style={{ color: 'var(--red)', 'font-size': 'var(--font-caption)' }}>{scenarioError()}</div>
      </Show>
    </div>
  );
};

/** Above a tab's fields while a scenario is selected: overridden (with a reset) or inherited. */
export const ScenarioOverrideNote: Component<{ group: ScenarioGroup }> = (props) => {
  const overridden = () => scenarioOverrides(requestsDraft(), requestsScenario()).includes(props.group);
  return (
    <Show when={requestsScenario()}>
      <div
        data-requests-override={overridden() ? 'on' : 'off'}
        data-requests-override-group={props.group}
        style={{ display: 'flex', gap: '6px', 'align-items': 'center', 'margin-bottom': '6px', 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'min-width': '0' }}
      >
        <Show
          when={overridden()}
          fallback={<span>{t('requests.scenario_inherited', { name: DEFAULT_SCENARIO })}</span>}
        >
          <span style={{ ...chipStyle, color: 'var(--accent-text)', 'border-color': 'var(--accent)', background: 'var(--accent-bg)' }}>{t('requests.scenario_overridden', { name: requestsScenario() ?? '' })}</span>
          <IconButton label={t('requests.scenario_reset')} title={t('requests.scenario_reset_hint', { name: DEFAULT_SCENARIO })} onClick={() => resetScenarioOverride(props.group)} attrs={{ 'data-requests-scenario-reset': props.group }}>
            <ResetIcon size={12} />
          </IconButton>
        </Show>
      </div>
    </Show>
  );
};
