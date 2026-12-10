/**
 * The Local services panel (#172): dev servers and containers on this machine
 * with their health, and Open / Copy URL / Check per row.
 *
 * A developer feature: the sidebar row and the floating panel exist only while
 * Developer mode is on. Everything the page said (`title`) is untrusted and is
 * rendered as a text node, never as markup. A saved login shows as a chip
 * from the password list (origin and username only; no password is ever read).
 */

import { type Component, For, type JSX, Show, createEffect, createMemo, createSignal, onCleanup, onMount } from 'solid-js';

import { t } from '../../i18n';
import type { LocalService } from '../../lib/commands';
import {
  CheckIcon, CopyIcon, ExternalLinkIcon, EyeIcon, EyeOffIcon, GripIcon, MoveIcon, PencilIcon, PlusIcon,
  RefreshIcon, ResetIcon, StopSquareIcon, TrashIcon, XIcon, ZapIcon,
} from '../../lib/icons';
import {
  HEALTH_COLOR,
  OTHER_GROUP,
  applyLayout,
  baseName,
  canStop,
  createGroup,
  deleteGroup,
  healthTone,
  isCustomGroup,
  isDefaultLayout,
  loginChip,
  matchesFilter,
  moveRow,
  newCustomGroupId,
  renameGroup,
  reorderGroups,
  resetLayout,
  rowHideKey,
  serviceUrl,
  stoppableKeys,
  viewOf,
  type DisplayGroup,
} from '../../lib/local-services';
import { passwordsList, type PasswordEntry } from '../../lib/passwords';
import { dataStore } from '../../store/data';
import {
  checkLocalService,
  dismissGroupStop,
  localServicesChecking,
  localServicesCollapsed,
  localServicesError,
  localServicesGroupStops,
  localServicesHidden,
  localServicesLayout,
  localServicesProbes,
  localServicesShowAll,
  localServicesShowHidden,
  localServicesSnapshot,
  localServicesStops,
  setLocalServicesHidden,
  setLocalServicesShowAll,
  setLocalServicesShowHidden,
  startLocalServices,
  stopLocalService,
  stopLocalServicesMany,
  toggleLocalServicesGroup,
  updateLocalServicesLayout,
} from '../../store/local-services';

const chipStyle = {
  display: 'inline-flex', 'align-items': 'center', padding: '1px 7px', 'border-radius': '999px',
  border: '1px solid var(--border)', background: 'var(--surface-2)', color: 'var(--text-secondary)',
  'font-size': 'var(--font-caption)', 'white-space': 'nowrap',
} as const;

const ghostButton = {
  background: 'transparent', border: 'none', color: 'var(--text-primary)', cursor: 'pointer', 'font-family': 'inherit',
  'font-size': 'var(--font-small)', padding: '3px 4px',
} as const;

/** Row actions show on hover and keyboard focus; they stay in the tab order while invisible. */
const PANEL_CSS = `
[data-services-panel] .svc-actions, [data-services-panel] .svc-act, [data-services-panel] .svc-grip { opacity: 0; }
[data-services-panel] .svc-row:hover .svc-actions, [data-services-panel] .svc-row:focus-within .svc-actions,
[data-services-panel] .svc-head:hover .svc-act, [data-services-panel] .svc-head:focus-within .svc-act,
[data-services-panel] .svc-row:hover .svc-grip, [data-services-panel] .svc-head:hover .svc-grip,
[data-services-panel] .svc-act[data-keep] { opacity: 1; }
[data-services-panel] .svc-row:hover { background: var(--surface-2); }
[data-services-panel] .svc-ib { display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; padding: 0;
  border: 1px solid transparent; border-radius: var(--radius-md); background: transparent; color: var(--text-secondary); cursor: pointer; }
[data-services-panel] .svc-ib:hover:not(:disabled) { background: var(--surface-2); border-color: var(--border); color: var(--text-primary); }
[data-services-panel] .svc-ib:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
[data-services-panel] .svc-ib:disabled { opacity: 0.4; cursor: default; }
[data-services-panel] .svc-ib[data-danger]:hover:not(:disabled) { color: var(--danger); border-color: var(--danger); background: color-mix(in srgb, var(--danger) 14%, transparent); }
[data-services-panel] [data-drop="before"] { box-shadow: inset 0 2px 0 var(--accent); }
[data-services-panel] [data-drop="after"] { box-shadow: inset 0 -2px 0 var(--accent); }
[data-services-panel] [data-drop="into"] { outline: 1px dashed var(--accent); outline-offset: -1px; background: var(--accent-bg); }
[data-services-panel] [data-dragging] { opacity: 0.4; }
`;

/** A compact icon button: the label is the accessible name and the tooltip. */
const IconButton: Component<{
  label: string;
  title?: string;
  onClick: (e: MouseEvent) => void;
  disabled?: boolean;
  danger?: boolean;
  class?: string;
  attrs?: Record<string, string>;
  children: JSX.Element;
}> = (props) => (
  <button
    type="button"
    class={`svc-ib ${props.class ?? ''}`}
    aria-label={props.label}
    title={props.title ?? props.label}
    disabled={props.disabled}
    data-danger={props.danger ? '' : undefined}
    onClick={(e) => props.onClick(e)}
    {...props.attrs}
  >
    {props.children}
  </button>
);

function uptime(ms: number | null | undefined): string {
  if (!ms) return '';
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 90) return `${s}s`;
  if (s < 5400) return `${Math.round(s / 60)}m`;
  if (s < 172800) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
}

export const LocalServicesPanel: Component = () => {
  const [needle, setNeedle] = createSignal('');
  const [logins, setLogins] = createSignal<PasswordEntry[]>([]);
  const [copied, setCopied] = createSignal<string | null>(null);

  onMount(() => {
    const stop = startLocalServices();
    onCleanup(stop);
  });

  // Saved logins: origin and username only. Reloaded with each scan; a failure leaves the chips off.
  createEffect(() => {
    void localServicesSnapshot()?.ts;
    passwordsList().then(setLogins, () => setLogins([]));
  });

  const probeOf = (svc: LocalService) => localServicesProbes()[svc.key] ?? svc.probe;
  const allServices = () => localServicesSnapshot()?.services ?? [];
  /** The group each row sits in now (a manual assignment beats the detected project), whatever the filter says. */
  const groupOf = createMemo(() => {
    const m = new Map<string, string>();
    for (const g of applyLayout(allServices(), localServicesLayout(), allServices(), false)) for (const r of g.rows) m.set(rowHideKey(r), g.id);
    return m;
  });
  const isHidden = (s: LocalService) => {
    const gid = groupOf().get(rowHideKey(s)) ?? s.project?.root ?? OTHER_GROUP;
    return localServicesHidden().has(`r:${rowHideKey(s)}`) || (gid !== OTHER_GROUP && localServicesHidden().has(`g:${gid}`));
  };
  const matching = createMemo(() => allServices().filter((s) => matchesFilter(s, probeOf(s), needle())));
  /** Hidden rows in the current scan, whatever the filter says: the number the toggle shows. */
  const hiddenCount = createMemo(() => allServices().filter(isHidden).length);
  const rows = createMemo(() => matching().filter((s) => localServicesShowHidden() || !isHidden(s)));
  const groups = createMemo(() => applyLayout(rows(), localServicesLayout(), allServices(), needle().trim() === ''));
  const view = () => viewOf(groups());
  const titleOf = (g: DisplayGroup) => g.customName ?? g.project?.name ?? t('services.group_other');

  // ── Manual layout: drag and drop, rename, move menu ──
  type Drag = { kind: 'row' | 'group'; id: string };
  type Drop =
    | { kind: 'row'; group: string; before: string | null; mark: { id: string; side: 'before' | 'after' } | null; into?: boolean }
    | { kind: 'group'; before: string | null; mark: { id: string; side: 'before' | 'after' } }
    | { kind: 'new' };
  const [drag, setDrag] = createSignal<Drag | null>(null);
  const [drop, setDrop] = createSignal<Drop | null>(null);
  const [editing, setEditing] = createSignal<string | null>(null);
  const [moveMenu, setMoveMenu] = createSignal<string | null>(null);
  const clearDrag = () => {
    setDrag(null);
    setDrop(null);
  };
  const upperHalf = (e: MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return e.clientY < r.top + r.height / 2;
  };
  const startDrag = (e: DragEvent, d: Drag) => {
    e.stopPropagation();
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', d.kind);
    }
    setDrag(d);
  };
  const rowMark = (id: string) => {
    const d = drop();
    return d && d.kind === 'row' && d.mark?.id === id ? d.mark.side : undefined;
  };
  const groupMark = (id: string): 'before' | 'after' | 'into' | undefined => {
    const d = drop();
    if (!d) return undefined;
    if (d.kind === 'group' && d.mark.id === id) return d.mark.side;
    if (d.kind === 'row' && d.into && d.group === id) return 'into';
    return undefined;
  };
  const overRow = (e: DragEvent, g: DisplayGroup, svc: LocalService) => {
    if (drag()?.kind !== 'row') return;
    e.preventDefault();
    const i = g.rows.indexOf(svc);
    const next = g.rows[i + 1];
    const id = rowHideKey(svc);
    if (upperHalf(e)) setDrop({ kind: 'row', group: g.id, before: id, mark: { id, side: 'before' } });
    else setDrop({ kind: 'row', group: g.id, before: next ? rowHideKey(next) : null, mark: { id, side: 'after' } });
  };
  const overHeader = (e: DragEvent, g: DisplayGroup) => {
    if (drag()?.kind !== 'row') return;
    e.preventDefault();
    setDrop({ kind: 'row', group: g.id, before: null, mark: null, into: true });
  };
  const overSection = (e: DragEvent, g: DisplayGroup) => {
    if (drag()?.kind !== 'group') return;
    e.preventDefault();
    const list = groups();
    const i = list.findIndex((x) => x.id === g.id);
    const next = list[i + 1];
    if (upperHalf(e)) setDrop({ kind: 'group', before: g.id, mark: { id: g.id, side: 'before' } });
    else setDrop({ kind: 'group', before: next ? next.id : null, mark: { id: g.id, side: 'after' } });
  };
  const overNewZone = (e: DragEvent) => {
    if (drag()?.kind !== 'row') return;
    e.preventDefault();
    setDrop({ kind: 'new' });
  };
  const addGroup = (): string => {
    const id = newCustomGroupId();
    updateLocalServicesLayout((l) => createGroup(l, view(), id, t('services.group_new_name')));
    setEditing(id);
    return id;
  };
  const moveTo = (rowId: string, gid: string, before: string | null = null) =>
    updateLocalServicesLayout((l) => moveRow(l, view(), rowId, gid, before));
  const moveToNew = (rowId: string) => {
    const id = newCustomGroupId();
    updateLocalServicesLayout((l) => moveRow(createGroup(l, view(), id, t('services.group_new_name')), view(), rowId, id));
    setEditing(id);
  };
  const onDrop = (e: DragEvent) => {
    const d = drop();
    const dr = drag();
    clearDrag();
    if (!d || !dr) return;
    e.preventDefault();
    if (d.kind === 'group' && dr.kind === 'group') updateLocalServicesLayout((l) => reorderGroups(l, view(), dr.id, d.before));
    else if (d.kind === 'row' && dr.kind === 'row') moveTo(dr.id, d.group, d.before);
    else if (d.kind === 'new' && dr.kind === 'row') moveToNew(dr.id);
  };
  const commitRename = (id: string, name: string) => {
    if (editing() !== id) return;
    setEditing(null);
    updateLocalServicesLayout((l) => renameGroup(l, id, name));
  };
  onMount(() => {
    const away = (e: Event) => {
      if (moveMenu() === null) return;
      const el = e.target as Element | null;
      if (!el?.closest?.('[data-services-move-menu], [data-services-move]')) setMoveMenu(null);
    };
    document.addEventListener('pointerdown', away);
    onCleanup(() => document.removeEventListener('pointerdown', away));
  });

  const open = (svc: LocalService) => {
    const url = serviceUrl(svc, probeOf(svc));
    if (url) dataStore.spawnBrowserPanel(url);
  };
  const copy = async (svc: LocalService) => {
    const url = serviceUrl(svc, probeOf(svc));
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(svc.key);
      setTimeout(() => setCopied((k) => (k === svc.key ? null : k)), 1500);
    } catch {
      /* clipboard refused: nothing to show */
    }
  };

  const healthLabel = (svc: LocalService) => {
    const p = probeOf(svc);
    if (!p) return t('services.health_unprobed');
    if (p.skipped) return t('services.health_skipped');
    if (p.error) return t('services.health_error', { error: p.error });
    if (p.redirect === 'off-loopback') return t('services.redirect_off');
    if (p.redirect) return `${t('services.health_status', { status: String(p.status ?? ''), ms: String(p.ms) })}. ${t('services.redirect_to', { path: p.redirect })}`;
    return t('services.health_status', { status: String(p.status ?? ''), ms: String(p.ms) });
  };

  const secondLine = (svc: LocalService) => {
    const parts: string[] = [];
    if (svc.container) {
      const c = svc.container;
      parts.push(c.image);
      if (c.composeProject) parts.push(c.composeProject);
      parts.push(c.state);
      const up = uptime(c.createdTs * 1000);
      if (up && c.state === 'running') parts.push(up);
    } else if (svc.process) {
      parts.push(svc.process.name);
      const dir = baseName(svc.process.cwd);
      if (dir) parts.push(dir);
    }
    return parts.join(' · ');
  };

  const nameOf = (svc: LocalService) => svc.container?.name ?? svc.process?.name ?? svc.key;
  const heading = (svc: LocalService) => probeOf(svc)?.title || nameOf(svc);
  /** The page chose its title, so the process or container that owns the port is always shown beside it. */
  const showName = (svc: LocalService) => !!probeOf(svc)?.title;

  const dockerText = () => {
    const d = localServicesSnapshot()?.docker;
    if (!d) return '';
    switch (d.state) {
      case 'ok': return t('services.docker_ok');
      case 'absent': return t('services.docker_absent');
      case 'unsupported': return t('services.docker_unsupported');
      default: return d.error ? `${t('services.docker_unreachable')}: ${d.error}` : t('services.docker_unreachable');
    }
  };

  const renderRow = (svc: LocalService, g: DisplayGroup, inHiddenGroup: boolean) => {
    const chip = () => loginChip(logins(), svc.port);
    const url = () => serviceUrl(svc, probeOf(svc));
    const busy = () => localServicesChecking().has(svc.key);
    const id = rowHideKey(svc);
    const hideId = `r:${id}`;
    const rowHidden = () => localServicesHidden().has(hideId);
    const stop = () => localServicesStops()[svc.key];
    return (
      <div
        role="listitem"
        data-services-row={svc.key}
        data-hidden={rowHidden() || inHiddenGroup ? '' : undefined}
        data-drop={rowMark(id)}
        data-dragging={drag()?.kind === 'row' && drag()?.id === id ? '' : undefined}
        draggable={true}
        onDragStart={(e) => startDrag(e, { kind: 'row', id })}
        onDragEnd={clearDrag}
        onDragOver={(e) => overRow(e, g, svc)}
        style={{ opacity: rowHidden() ? '0.55' : '1', 'border-bottom': '1px solid var(--border)' }}
      >
        <div class="svc-row" style={{ position: 'relative', display: 'flex', 'align-items': 'center', gap: 'var(--space-2)', 'min-width': '0', padding: '4px var(--space-2)', 'border-radius': 'var(--radius-md)' }}>
          <span class="svc-grip" data-services-row-grip aria-hidden="true" title={t('services.row_drag')} style={{ color: 'var(--text-muted)', cursor: 'grab', display: 'inline-flex', width: '10px', 'flex-shrink': '0', 'margin-left': '-6px' }}>
            <GripIcon size={10} />
          </span>
          <span
            data-services-dot={healthTone(probeOf(svc))}
            role="img"
            aria-label={healthLabel(svc)}
            title={healthLabel(svc)}
            style={{ width: '9px', height: '9px', 'border-radius': '50%', 'flex-shrink': '0', background: HEALTH_COLOR[healthTone(probeOf(svc))] }}
          />
          <Show when={svc.port !== null}>
            <span class="mono" data-services-port style={{ 'font-size': 'var(--font-small)', color: 'var(--text-secondary)', 'flex-shrink': '0' }}>:{svc.port}</span>
          </Show>
          {/* Page text is untrusted: a text node, clipped, never markup. */}
          <span data-services-title style={{ 'flex-shrink': '1', 'min-width': '0', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap', 'font-size': 'var(--font-ui)', 'font-weight': '500' }}>
            {heading(svc)}
          </span>
          <span data-services-meta class="mono" title={secondLine(svc)} style={{ flex: '1', 'min-width': '0', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap', 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>
            {secondLine(svc)}
          </span>
          <Show when={svc.agent}>
            <span data-services-agent title={t('services.agent_title', { name: svc.agent ?? '' })} style={chipStyle}>{t('services.agent_chip', { name: svc.agent ?? '' })}</span>
          </Show>
          <Show when={chip()}>
            {(c) => (
              <span data-services-login title={c().kind === 'exact' ? t('services.login_title') : t('services.login_other_title')} style={chipStyle}>
                {(() => {
                  const v = c();
                  return v.kind === 'exact' ? t('services.login_chip', { user: v.username }) : t('services.login_other', { n: String(v.count) });
                })()}
              </span>
            )}
          </Show>
          <div class="svc-actions" data-services-actions style={{ position: 'absolute', right: '4px', top: '50%', transform: 'translateY(-50%)', display: 'flex', gap: '2px', 'align-items': 'center', background: 'var(--surface-1)', 'box-shadow': '-8px 0 8px var(--surface-1)', 'z-index': moveMenu() === id ? '5' : undefined, opacity: moveMenu() === id ? '1' : undefined }}>
            <IconButton label={t('services.open')} title={url() ? t('services.open_title', { url: url() ?? '' }) : t('services.open')} disabled={!url()} onClick={() => open(svc)} attrs={{ 'data-services-open': '' }}>
              <ExternalLinkIcon size={14} />
            </IconButton>
            <IconButton label={copied() === svc.key ? t('services.copied') : t('services.copy')} disabled={!url()} onClick={() => void copy(svc)} attrs={{ 'data-services-copy': '' }}>
              {copied() === svc.key ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
            </IconButton>
            <IconButton label={busy() ? t('services.checking') : t('services.check')} title={t('services.check_title')} disabled={busy() || svc.port === null} onClick={() => void checkLocalService(svc.key)} attrs={{ 'data-services-check': '' }}>
              <RefreshIcon size={14} />
            </IconButton>
            <IconButton label={t('services.move_to')} title={t('services.move_to')} onClick={() => setMoveMenu(moveMenu() === id ? null : id)} attrs={{ 'data-services-move': '', 'aria-haspopup': 'menu', 'aria-expanded': String(moveMenu() === id) }}>
              <MoveIcon size={14} />
            </IconButton>
            <Show when={canStop(svc)}>
              <IconButton label={t('services.stop')} title={t('services.stop_title')} danger disabled={stop()?.phase === 'stopping'} onClick={() => void stopLocalService(svc.key)} attrs={{ 'data-services-stop': '' }}>
                <StopSquareIcon size={13} />
              </IconButton>
            </Show>
            <Show when={!inHiddenGroup}>
              <IconButton label={rowHidden() ? t('services.unhide') : t('services.hide')} title={t('services.hide_hint')} onClick={() => setLocalServicesHidden(hideId, !rowHidden())} attrs={{ 'data-services-hide': '' }}>
                {rowHidden() ? <EyeIcon size={14} /> : <EyeOffIcon size={14} />}
              </IconButton>
            </Show>
            <Show when={moveMenu() === id}>
              <div
                role="menu"
                aria-label={t('services.move_menu')}
                data-services-move-menu
                onKeyDown={(e) => { if (e.key === 'Escape') setMoveMenu(null); }}
                style={{ position: 'absolute', right: '0', top: '100%', 'min-width': '160px', 'max-height': '220px', 'overflow-y': 'auto', background: 'var(--surface-1)', border: '1px solid var(--border)', 'border-radius': 'var(--radius-md)', 'box-shadow': '0 4px 14px rgba(0,0,0,0.25)', padding: '2px', display: 'flex', 'flex-direction': 'column' }}
              >
                <For each={groups().filter((x) => x.id !== g.id)}>
                  {(target) => (
                    <button
                      type="button"
                      role="menuitem"
                      data-services-move-item={target.id}
                      ref={(el) => { if (target === groups().filter((x) => x.id !== g.id)[0]) queueMicrotask(() => el.focus()); }}
                      onClick={() => { setMoveMenu(null); moveTo(id, target.id); }}
                      style={{ ...ghostButton, 'text-align': 'left', padding: '4px 8px', 'border-radius': 'var(--radius-md)', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}
                    >
                      {titleOf(target)}
                    </button>
                  )}
                </For>
                <button type="button" role="menuitem" data-services-move-item-new onClick={() => { setMoveMenu(null); moveToNew(id); }} style={{ ...ghostButton, 'text-align': 'left', padding: '4px 8px', 'border-top': '1px solid var(--border)' }}>
                  {t('services.move_new')}
                </button>
              </div>
            </Show>
          </div>
        </div>
        <Show when={stop()}>
          {(st) => (
            <div data-services-stop-state={st().phase} role={st().phase === 'error' ? 'alert' : 'status'} style={{ display: 'flex', gap: 'var(--space-2)', 'align-items': 'center', padding: '0 var(--space-2) 4px 25px', 'font-size': 'var(--font-caption)', color: st().phase === 'error' ? 'var(--danger)' : 'var(--text-secondary)' }}>
              <Show when={st().phase === 'stopping'}>{t('services.stopping')}</Show>
              <Show when={st().phase === 'error'}>{(st() as { message: string }).message}</Show>
              <Show when={st().phase === 'still'}>
                <span>{t('services.still_running')}</span>
                <IconButton label={t('services.force_stop')} title={t('services.force_stop_title')} danger onClick={() => void stopLocalService(svc.key, true)} attrs={{ 'data-services-force-stop': '' }}>
                  <ZapIcon size={13} />
                </IconButton>
              </Show>
            </div>
          )}
        </Show>
      </div>
    );
  };

  const liveKeys = () => new Set(allServices().map((s) => s.key));

  const renderGroupStop = (g: DisplayGroup) => {
    const st = () => localServicesGroupStops()[g.id];
    return (
      <Show when={st()}>
        {(state) => {
          const done = () => (state().phase === 'done' ? (state() as { outcome: import('../../lib/local-services').StopManyOutcome }).outcome : null);
          const survivors = () => (done()?.still ?? []).filter((k) => liveKeys().has(k));
          const summary = () => {
            const o = done();
            if (!o) return '';
            const parts = [t('services.group_stopped', { n: String(o.stopped) })];
            if (o.still.length > 0) parts.push(t('services.group_still', { n: String(o.still.length) }));
            if (o.refused > 0) parts.push(t('services.group_refused', { n: String(o.refused) }));
            return parts.join(' · ');
          };
          return (
            <div data-services-group-stop-state={state().phase} role={state().phase === 'error' ? 'alert' : 'status'} style={{ display: 'flex', gap: 'var(--space-2)', 'align-items': 'center', padding: '0 var(--space-2) 4px 25px', 'font-size': 'var(--font-caption)', color: state().phase === 'error' ? 'var(--danger)' : 'var(--text-secondary)' }}>
              <Show when={state().phase === 'stopping'}>{t('services.group_stopping')}</Show>
              <Show when={state().phase === 'error'}>{(state() as { message: string }).message}</Show>
              <Show when={state().phase === 'done'}>
                <span data-services-group-summary>{summary()}</span>
                <Show when={survivors().length > 0}>
                  <IconButton label={t('services.group_force')} title={t('services.group_force_title', { n: String(survivors().length) })} danger onClick={() => void stopLocalServicesMany(g.id, survivors(), true)} attrs={{ 'data-services-group-force': '' }}>
                    <ZapIcon size={13} />
                  </IconButton>
                </Show>
              </Show>
              <Show when={state().phase !== 'stopping'}>
                <IconButton label={t('services.dismiss')} onClick={() => dismissGroupStop(g.id)} attrs={{ 'data-services-group-dismiss': '' }}>
                  <XIcon size={12} />
                </IconButton>
              </Show>
            </div>
          );
        }}
      </Show>
    );
  };

  return (
    <div
      data-services-panel
      style={{ flex: '1', 'min-height': '0', display: 'flex', 'flex-direction': 'column', background: 'var(--surface-1)', color: 'var(--text-primary)' }}
    >
      <div style={{ display: 'flex', gap: 'var(--space-2)', 'align-items': 'center', padding: 'var(--space-2) var(--space-3)', 'border-bottom': '1px solid var(--border)' }}>
        <input
          type="search"
          data-services-filter
          aria-label={t('services.filter')}
          placeholder={t('services.filter_placeholder')}
          value={needle()}
          onInput={(e) => setNeedle(e.currentTarget.value)}
          style={{
            flex: '1', 'min-width': '0', background: 'var(--surface-2)', border: '1px solid var(--border)', 'border-radius': 'var(--radius-md)',
            color: 'var(--text-primary)', padding: '4px 8px', 'font-family': 'inherit', 'font-size': 'var(--font-small)',
          }}
        />
        <IconButton label={t('services.group_new')} onClick={() => void addGroup()} attrs={{ 'data-services-new-group': '' }}>
          <PlusIcon size={14} />
        </IconButton>
        <Show when={!isDefaultLayout(localServicesLayout())}>
          <IconButton label={t('services.layout_reset')} title={t('services.layout_reset_title')} onClick={() => updateLocalServicesLayout(() => resetLayout())} attrs={{ 'data-services-reset-layout': '' }}>
            <ResetIcon size={14} />
          </IconButton>
        </Show>
        <Show when={hiddenCount() > 0 || localServicesShowHidden()}>
          <label title={t('services.show_hidden_hint')} style={{ display: 'flex', gap: '4px', 'align-items': 'center', 'font-size': 'var(--font-small)', color: 'var(--text-secondary)', cursor: 'pointer', 'white-space': 'nowrap' }}>
            <input
              type="checkbox"
              data-services-show-hidden
              checked={localServicesShowHidden()}
              onChange={(e) => setLocalServicesShowHidden(e.currentTarget.checked)}
            />
            {t('services.show_hidden', { n: String(hiddenCount()) })}
          </label>
        </Show>
        <label title={t('services.show_all_hint')} style={{ display: 'flex', gap: '4px', 'align-items': 'center', 'font-size': 'var(--font-small)', color: 'var(--text-secondary)', cursor: 'pointer', 'white-space': 'nowrap' }}>
          <input
            type="checkbox"
            data-services-show-all
            checked={localServicesShowAll()}
            onChange={(e) => setLocalServicesShowAll(e.currentTarget.checked)}
          />
          {t('services.show_all')}
        </label>
      </div>

      <style>{PANEL_CSS}</style>
      <div role="list" onDrop={onDrop} style={{ flex: '1', 'min-height': '0', 'overflow-y': 'auto', padding: 'var(--space-2)' }}>
        <Show when={localServicesError()}>
          <div role="alert" data-services-error style={{ color: 'var(--danger)', 'font-size': 'var(--font-small)', padding: 'var(--space-2)' }}>
            {t('services.error', { error: localServicesError() ?? '' })}
          </div>
        </Show>
        <Show when={localServicesSnapshot() === null && !localServicesError()}>
          <div data-services-loading style={{ color: 'var(--text-muted)', 'font-size': 'var(--font-small)', padding: 'var(--space-3)' }}>{t('services.loading')}</div>
        </Show>
        <Show when={localServicesSnapshot() !== null && (localServicesSnapshot()?.services.length ?? 0) === 0}>
          <div data-services-empty style={{ padding: 'var(--space-4) var(--space-3)', 'text-align': 'center' }}>
            <div style={{ 'font-size': 'var(--font-ui)', 'font-weight': '500' }}>{t('services.empty')}</div>
            <div style={{ 'font-size': 'var(--font-small)', color: 'var(--text-muted)', 'margin-top': 'var(--space-1)' }}>{t('services.empty_hint')}</div>
          </div>
        </Show>
        <Show when={(localServicesSnapshot()?.services.length ?? 0) > 0 && rows().length === 0 && (needle().trim() !== '' || hiddenCount() === 0)}>
          <div data-services-no-match style={{ color: 'var(--text-muted)', 'font-size': 'var(--font-small)', padding: 'var(--space-3)' }}>{t('services.no_match')}</div>
        </Show>

        <Show when={rows().length === 0 && needle().trim() === '' && hiddenCount() > 0}>
          <div data-services-all-hidden style={{ color: 'var(--text-muted)', 'font-size': 'var(--font-small)', padding: 'var(--space-3)' }}>{t('services.all_hidden', { n: String(hiddenCount()) })}</div>
        </Show>
        <For each={groups()}>
          {(group) => {
            const isCollapsed = () => localServicesCollapsed().has(group.id);
            const groupHidden = () => group.id !== OTHER_GROUP && localServicesHidden().has(`g:${group.id}`);
            const custom = () => isCustomGroup(group.id);
            const stoppable = () => stoppableKeys(group.rows);
            const stoppingGroup = () => localServicesGroupStops()[group.id]?.phase === 'stopping';
            return (
              <section
                data-services-group={group.id}
                data-services-group-custom={custom() ? '' : undefined}
                data-hidden={groupHidden() ? '' : undefined}
                data-drop={(() => { const m = groupMark(group.id); return m === 'before' || m === 'after' ? m : undefined; })()}
                data-dragging={drag()?.kind === 'group' && drag()?.id === group.id ? '' : undefined}
                onDragOver={(e) => overSection(e, group)}
                style={{ opacity: groupHidden() ? '0.55' : '1', 'margin-bottom': 'var(--space-1)' }}
              >
                <div
                  class="svc-head"
                  data-services-group-head
                  data-drop={groupMark(group.id) === 'into' ? 'into' : undefined}
                  draggable={editing() !== group.id}
                  onDragStart={(e) => startDrag(e, { kind: 'group', id: group.id })}
                  onDragEnd={clearDrag}
                  onDragOver={(e) => overHeader(e, group)}
                  style={{ display: 'flex', 'align-items': 'center', gap: 'var(--space-2)', padding: '2px var(--space-1)', 'min-width': '0' }}
                >
                  <span class="svc-grip" data-services-group-grip aria-hidden="true" title={t('services.group_drag')} style={{ color: 'var(--text-muted)', cursor: 'grab', display: 'inline-flex', 'flex-shrink': '0' }}>
                    <GripIcon size={12} />
                  </span>
                  <Show
                    when={editing() === group.id}
                    fallback={
                      <button
                        type="button"
                        data-services-group-toggle
                        aria-expanded={!isCollapsed()}
                        title={group.project?.root}
                        onClick={() => toggleLocalServicesGroup(group.id)}
                        onDblClick={(e) => { if (custom()) { e.preventDefault(); setEditing(group.id); } }}
                        style={{ ...ghostButton, flex: '1', 'min-width': '0', display: 'flex', 'align-items': 'center', gap: 'var(--space-2)', 'text-align': 'left', 'font-weight': '600' }}
                      >
                        <span aria-hidden="true" style={{ width: '10px', color: 'var(--text-muted)' }}>{isCollapsed() ? '▸' : '▾'}</span>
                        <span data-services-group-name style={{ overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>{titleOf(group)}</span>
                        <Show when={group.project}>
                          {(pr) => <span data-services-group-kind style={{ 'font-weight': '400', color: 'var(--text-muted)', 'font-size': 'var(--font-caption)' }}>{t(`services.kind_${pr().kind}`)}</span>}
                        </Show>
                        <span data-services-group-count style={{ 'font-weight': '400', color: 'var(--text-muted)', 'font-size': 'var(--font-caption)' }}>{group.rows.length}</span>
                      </button>
                    }
                  >
                    <input
                      type="text"
                      data-services-group-input
                      aria-label={t('services.group_name_label')}
                      value={titleOf(group)}
                      maxLength={60}
                      ref={(el) => queueMicrotask(() => { el.focus(); el.select(); })}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitRename(group.id, e.currentTarget.value);
                        else if (e.key === 'Escape') setEditing(null);
                      }}
                      onBlur={(e) => commitRename(group.id, e.currentTarget.value)}
                      style={{ flex: '1', 'min-width': '0', background: 'var(--surface-2)', border: '1px solid var(--accent)', 'border-radius': 'var(--radius-md)', color: 'var(--text-primary)', padding: '2px 6px', 'font-family': 'inherit', 'font-size': 'var(--font-small)' }}
                    />
                  </Show>
                  <Show when={custom() && editing() !== group.id}>
                    <IconButton class="svc-act" label={t('services.group_rename')} onClick={() => setEditing(group.id)} attrs={{ 'data-services-group-rename': '' }}>
                      <PencilIcon size={13} />
                    </IconButton>
                  </Show>
                  <Show when={stoppable().length > 0}>
                    <IconButton class="svc-act" label={t('services.stop_group')} title={t('services.stop_group_title')} danger disabled={stoppingGroup()} onClick={() => void stopLocalServicesMany(group.id, stoppable())} attrs={{ 'data-services-group-stop': '' }}>
                      <StopSquareIcon size={13} />
                    </IconButton>
                  </Show>
                  <Show when={group.id !== OTHER_GROUP}>
                    <IconButton class="svc-act" label={groupHidden() ? t('services.unhide_group') : t('services.hide_group')} title={t('services.hide_hint')} onClick={() => setLocalServicesHidden(`g:${group.id}`, !groupHidden())} attrs={{ 'data-services-group-hide': '' }}>
                      {groupHidden() ? <EyeIcon size={14} /> : <EyeOffIcon size={14} />}
                    </IconButton>
                  </Show>
                  <Show when={custom()}>
                    <IconButton class="svc-act" label={t('services.group_delete')} title={t('services.group_delete_title')} danger onClick={() => updateLocalServicesLayout((l) => deleteGroup(l, group.id))} attrs={{ 'data-services-group-delete': '' }}>
                      <TrashIcon size={13} />
                    </IconButton>
                  </Show>
                </div>
                {renderGroupStop(group)}
                <Show when={!isCollapsed()}>
                  <For each={group.rows}>{(svc) => renderRow(svc, group, groupHidden())}</For>
                </Show>
              </section>
            );
          }}
        </For>
        <Show when={drag()?.kind === 'row'}>
          <div
            data-services-new-zone
            data-drop={drop()?.kind === 'new' ? 'into' : undefined}
            onDragOver={overNewZone}
            style={{ margin: 'var(--space-2) var(--space-1)', padding: 'var(--space-2)', border: '1px dashed var(--border)', 'border-radius': 'var(--radius-md)', 'text-align': 'center', color: 'var(--text-muted)', 'font-size': 'var(--font-small)' }}
          >
            {t('services.group_drop_new')}
          </div>
        </Show>
      </div>

      <div data-services-footer style={{ padding: 'var(--space-2) var(--space-3)', 'border-top': '1px solid var(--border)', 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', display: 'flex', gap: 'var(--space-2)' }}>
        <span data-services-docker>{dockerText()}</span>
        <Show when={localServicesSnapshot()?.truncated}>
          <span>· {t('services.truncated')}</span>
        </Show>
      </div>
    </div>
  );
};

export default LocalServicesPanel;
