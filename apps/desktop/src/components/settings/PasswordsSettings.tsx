/**
 * Settings → Passwords (#103): the logins saved from browser tabs.
 *
 * ## Secrets are write-only
 *
 * No command returns a password, so nothing here can show or copy one. The
 * add and change-password forms hand the value to Rust once; the signal that
 * held it is emptied right after submit or cancel, before anything else runs.
 * Inputs are `type="password"` with `autocomplete="off"`.
 *
 * Deleting asks inline (an in-app confirm, never `window.confirm`).
 */

import { type Component, For, Show, createMemo, createSignal, onMount } from 'solid-js';

import { t } from '../../i18n';
import { language } from '../../store/language';
import {
  displayOrigin,
  filterEntries,
  groupByOrigin,
  passwordsAdd,
  passwordsDelete,
  passwordsErrorMessage,
  passwordsList,
  passwordsNeverList,
  passwordsNeverRemove,
  passwordsSuggestGet,
  passwordsSuggestSet,
  passwordsSupported,
  passwordsUpdate,
  type PasswordEntry,
} from '../../lib/passwords';

const CARD = {
  background: 'var(--surface-1)',
  border: '1px solid var(--border-subtle)',
  'border-radius': '12px',
  padding: '14px 16px',
} as const;
const TITLE = { 'font-size': 'var(--font-small)', 'font-weight': 'var(--font-weight-bold)', color: 'var(--text-primary)', margin: '0' } as const;
const HINT = { 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'line-height': '1.5' } as const;
const BTN = {
  padding: '5px 10px',
  'border-radius': '8px',
  border: '1px solid var(--border-subtle)',
  background: 'transparent',
  color: 'var(--text-secondary)',
  'font-family': 'inherit',
  'font-size': 'var(--font-caption)',
  cursor: 'pointer',
} as const;
const BTN_PRIMARY = { ...BTN, background: 'var(--accent)', color: '#0a0a14', border: 'none', 'font-weight': '700' } as const;
const BTN_DANGER = { ...BTN, color: '#ef4444', border: '1px solid rgba(239,68,68,0.4)' } as const;
const INPUT = {
  width: '100%',
  'box-sizing': 'border-box',
  padding: '6px 9px',
  'font-size': 'var(--font-small)',
  color: 'var(--text-primary)',
  background: 'var(--surface-2)',
  border: '1px solid var(--border-subtle)',
  'border-radius': '6px',
  'font-family': 'inherit',
} as const;
const LABEL = { 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', display: 'block', 'margin-bottom': '3px' } as const;

type Editing = { id: string; kind: 'username' | 'password' } | null;

const PasswordsSettings: Component = () => {
  const [entries, setEntries] = createSignal<PasswordEntry[]>([]);
  const [never, setNever] = createSignal<string[]>([]);
  const [loaded, setLoaded] = createSignal(false);
  // Can tabs capture and fill on this platform? The copy only promises "Astral
  // asks whether to save" where that is true.
  const [supported, setSupported] = createSignal(true);
  // Suggest saved logins when a login field is clicked (#116); on by default.
  const [suggest, setSuggest] = createSignal(true);
  const [query, setQuery] = createSignal('');
  const [error, setError] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);

  const [adding, setAdding] = createSignal(false);
  const [site, setSite] = createSignal('');
  const [newUser, setNewUser] = createSignal('');
  // Holds a secret only between typing and submit/cancel.
  const [newPassword, setNewPassword] = createSignal('');

  const [editing, setEditing] = createSignal<Editing>(null);
  const [draftUser, setDraftUser] = createSignal('');
  const [draftPassword, setDraftPassword] = createSignal('');

  const [confirmDelete, setConfirmDelete] = createSignal<string | null>(null);

  const groups = createMemo(() => groupByOrigin(filterEntries(entries(), query())));

  async function reload() {
    try {
      const [list, nev] = await Promise.all([passwordsList(), passwordsNeverList()]);
      setEntries(list);
      setNever(nev);
      setError(null);
    } catch (e) {
      setError(passwordsErrorMessage(e));
    } finally {
      setLoaded(true);
    }
  }
  onMount(() => {
    void reload();
    void passwordsSupported().then(setSupported).catch(() => {});
    void passwordsSuggestGet().then(setSuggest).catch(() => {});
  });

  async function toggleSuggest(on: boolean) {
    const before = suggest();
    setSuggest(on);
    try {
      await passwordsSuggestSet(on);
    } catch (e) {
      setSuggest(before);
      setError(passwordsErrorMessage(e));
    }
  }

  /** Run a mutation, then reload; shows Rust's message on failure. */
  async function run(action: () => Promise<unknown>): Promise<boolean> {
    if (busy()) return false;
    setBusy(true);
    setError(null);
    try {
      await action();
      await reload();
      return true;
    } catch (e) {
      setError(passwordsErrorMessage(e));
      return false;
    } finally {
      setBusy(false);
    }
  }

  function cancelAdd() {
    setNewPassword('');
    setNewUser('');
    setSite('');
    setAdding(false);
  }

  async function submitAdd(e: Event) {
    e.preventDefault();
    const origin = site().trim();
    const username = newUser().trim();
    const password = newPassword();
    setNewPassword('');
    if (!origin || !username || !password) return;
    const ok = await run(() => passwordsAdd(origin, username, password));
    if (ok) cancelAdd();
  }

  function startEdit(entry: PasswordEntry, kind: 'username' | 'password') {
    setDraftPassword('');
    setDraftUser(entry.username);
    setEditing({ id: entry.id, kind });
  }

  function cancelEdit() {
    setDraftPassword('');
    setDraftUser('');
    setEditing(null);
  }

  async function submitEdit(e: Event) {
    e.preventDefault();
    const target = editing();
    if (!target) return;
    const password = draftPassword();
    const username = draftUser().trim();
    setDraftPassword('');
    let change: { username?: string; password?: string };
    if (target.kind === 'username') {
      if (!username) return;
      change = { username };
    } else {
      if (!password) return;
      change = { password };
    }
    const ok = await run(() => passwordsUpdate(target.id, change));
    if (ok) cancelEdit();
  }

  async function doDelete(id: string) {
    const ok = await run(() => passwordsDelete(id));
    if (ok) setConfirmDelete(null);
  }

  const lastUsed = (entry: PasswordEntry) =>
    entry.lastUsedAt == null
      ? t('passwords.never_used')
      : t('passwords.last_used', {
          date: new Date(entry.lastUsedAt).toLocaleDateString(language(), { year: 'numeric', month: 'short', day: 'numeric' }),
        });

  return (
    <div data-passwords-settings style={{ padding: '20px 24px', display: 'flex', 'flex-direction': 'column', gap: '14px', 'max-width': '720px' }}>
      <div>
        <h2 style={{ ...TITLE, 'font-size': 'var(--font-body)' }}>{t('passwords.title')}</h2>
        <p style={{ ...HINT, margin: '4px 0 0' }}>{t(supported() ? 'passwords.intro' : 'passwords.intro_unsupported')}</p>
      </div>

      <Show when={error()}>
        <div role="alert" data-passwords-error style={{ ...HINT, color: '#ef4444' }}>
          {t('passwords.error', { error: error()! })}
        </div>
      </Show>

      <Show when={supported()}>
        <label data-passwords-suggest-setting style={{ ...CARD, display: 'flex', gap: '10px', 'align-items': 'flex-start', cursor: 'pointer' }}>
          <input
            type="checkbox"
            data-passwords-suggest-toggle
            checked={suggest()}
            onChange={(e) => void toggleSuggest(e.currentTarget.checked)}
            style={{ 'margin-top': '2px' }}
          />
          <span style={{ display: 'flex', 'flex-direction': 'column', gap: '2px' }}>
            <span style={{ ...TITLE, 'font-weight': 'var(--font-weight-medium)' }}>{t('passwords.suggest_setting')}</span>
            <span style={HINT}>{t('passwords.suggest_setting_hint')}</span>
          </span>
        </label>
      </Show>

      <div style={{ display: 'flex', gap: '8px', 'align-items': 'center' }}>
        <input
          type="search"
          data-passwords-search
          aria-label={t('passwords.search')}
          placeholder={t('passwords.search')}
          value={query()}
          onInput={(e) => setQuery(e.currentTarget.value)}
          style={INPUT}
        />
        <button type="button" data-passwords-add-open style={{ ...BTN_PRIMARY, 'white-space': 'nowrap' }} onClick={() => setAdding(true)} disabled={adding()}>
          {t('passwords.add')}
        </button>
      </div>

      <Show when={adding()}>
        <form data-passwords-add-form style={{ ...CARD, display: 'flex', 'flex-direction': 'column', gap: '10px' }} onSubmit={(e) => void submitAdd(e)}>
          <h3 style={TITLE}>{t('passwords.add_title')}</h3>
          <div>
            <label for="pw-add-site" style={LABEL}>{t('passwords.field.site')}</label>
            <input id="pw-add-site" data-passwords-site type="text" required autocomplete="off" spellcheck={false}
              placeholder={t('passwords.field.site_placeholder')} value={site()} onInput={(e) => setSite(e.currentTarget.value)} style={INPUT} />
          </div>
          <div>
            <label for="pw-add-user" style={LABEL}>{t('passwords.field.username')}</label>
            <input id="pw-add-user" data-passwords-username type="text" required autocomplete="off" spellcheck={false}
              value={newUser()} onInput={(e) => setNewUser(e.currentTarget.value)} style={INPUT} />
          </div>
          <div>
            <label for="pw-add-pass" style={LABEL}>{t('passwords.field.password')}</label>
            <input id="pw-add-pass" data-passwords-password type="password" required autocomplete="off"
              value={newPassword()} onInput={(e) => setNewPassword(e.currentTarget.value)} style={INPUT} />
          </div>
          <div style={{ display: 'flex', gap: '8px', 'justify-content': 'flex-end' }}>
            <button type="button" data-passwords-add-cancel style={BTN} onClick={cancelAdd}>{t('common.cancel')}</button>
            <button type="submit" data-passwords-add-submit style={BTN_PRIMARY} disabled={busy()}>{t('common.save')}</button>
          </div>
        </form>
      </Show>

      <Show when={loaded()} fallback={<p style={HINT} role="status">{t('passwords.loading')}</p>}>
        <Show
          when={entries().length > 0}
          fallback={
            <div data-passwords-empty style={{ ...CARD, display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
              <span style={TITLE}>{t('passwords.empty_title')}</span>
              <span style={HINT}>{t(supported() ? 'passwords.empty_body' : 'passwords.empty_body_unsupported')}</span>
            </div>
          }
        >
          <Show when={groups().length > 0} fallback={<p style={HINT}>{t('passwords.search_none')}</p>}>
            <For each={groups()}>
              {(group) => (
                <section data-passwords-group={group.origin} style={{ ...CARD, display: 'flex', 'flex-direction': 'column', gap: '8px' }}>
                  <h3 style={TITLE}>{displayOrigin(group.origin)}</h3>
                  <For each={group.entries}>
                    {(entry) => {
                      const site = displayOrigin(entry.origin);
                      return (
                        <div data-passwords-entry={entry.id} style={{ display: 'flex', 'flex-direction': 'column', gap: '6px', 'border-top': '1px solid var(--border-subtle)', 'padding-top': '8px' }}>
                          <div style={{ display: 'flex', 'align-items': 'center', gap: '8px', 'flex-wrap': 'wrap' }}>
                            <div style={{ flex: '1', 'min-width': '0' }}>
                              <div style={{ 'font-size': 'var(--font-small)', color: 'var(--text-primary)', 'overflow-wrap': 'anywhere' }}>{entry.username}</div>
                              <div style={HINT}>{lastUsed(entry)}</div>
                            </div>
                            <button type="button" data-passwords-edit-username style={BTN}
                              aria-label={t('passwords.edit_username_for', { username: entry.username, site })}
                              onClick={() => startEdit(entry, 'username')}>{t('passwords.edit_username')}</button>
                            <button type="button" data-passwords-change-password style={BTN}
                              aria-label={t('passwords.change_password_for', { username: entry.username, site })}
                              onClick={() => startEdit(entry, 'password')}>{t('passwords.change_password')}</button>
                            <button type="button" data-passwords-delete style={BTN_DANGER}
                              aria-label={t('passwords.delete_for', { username: entry.username, site })}
                              onClick={() => setConfirmDelete(entry.id)}>{t('common.delete')}</button>
                          </div>

                          <Show when={editing()?.id === entry.id}>
                            <form data-passwords-edit-form style={{ display: 'flex', gap: '8px', 'align-items': 'flex-end' }} onSubmit={(e) => void submitEdit(e)}>
                              <div style={{ flex: '1' }}>
                                <Show
                                  when={editing()?.kind === 'password'}
                                  fallback={
                                    <>
                                      <label for={`pw-edit-user-${entry.id}`} style={LABEL}>{t('passwords.field.username')}</label>
                                      <input id={`pw-edit-user-${entry.id}`} data-passwords-edit-input type="text" required autocomplete="off" spellcheck={false}
                                        value={draftUser()} onInput={(e) => setDraftUser(e.currentTarget.value)} style={INPUT} />
                                    </>
                                  }
                                >
                                  <label for={`pw-edit-pass-${entry.id}`} style={LABEL}>{t('passwords.field.new_password')}</label>
                                  <input id={`pw-edit-pass-${entry.id}`} data-passwords-edit-input type="password" required autocomplete="off"
                                    value={draftPassword()} onInput={(e) => setDraftPassword(e.currentTarget.value)} style={INPUT} />
                                </Show>
                              </div>
                              <button type="button" style={BTN} onClick={cancelEdit}>{t('common.cancel')}</button>
                              <button type="submit" data-passwords-edit-submit style={BTN_PRIMARY} disabled={busy()}>{t('common.save')}</button>
                            </form>
                          </Show>

                          <Show when={confirmDelete() === entry.id}>
                            <div role="alertdialog" aria-label={t('passwords.delete_for', { username: entry.username, site })} data-passwords-confirm
                              style={{ display: 'flex', gap: '8px', 'align-items': 'center', 'flex-wrap': 'wrap', ...HINT, color: 'var(--text-secondary)' }}>
                              <span style={{ flex: '1', 'min-width': '200px' }}>{t('passwords.delete_confirm', { username: entry.username, site })}</span>
                              <button type="button" data-passwords-confirm-cancel style={BTN} onClick={() => setConfirmDelete(null)}>{t('common.cancel')}</button>
                              <button type="button" data-passwords-confirm-yes style={BTN_DANGER} disabled={busy()} onClick={() => void doDelete(entry.id)}>{t('passwords.delete_yes')}</button>
                            </div>
                          </Show>
                        </div>
                      );
                    }}
                  </For>
                </section>
              )}
            </For>
          </Show>
        </Show>

        <section data-passwords-never style={{ ...CARD, display: 'flex', 'flex-direction': 'column', gap: '8px' }}>
          <h3 style={TITLE}>{t('passwords.never_title')}</h3>
          <Show when={never().length > 0} fallback={<span style={HINT}>{t('passwords.never_empty')}</span>}>
            <For each={never()}>
              {(origin) => (
                <div data-passwords-never-row={origin} style={{ display: 'flex', 'align-items': 'center', gap: '8px' }}>
                  <span style={{ flex: '1', 'font-size': 'var(--font-small)', color: 'var(--text-primary)', 'overflow-wrap': 'anywhere' }}>{displayOrigin(origin)}</span>
                  <button type="button" data-passwords-never-remove style={BTN} disabled={busy()}
                    aria-label={t('passwords.never_remove_for', { site: displayOrigin(origin) })}
                    onClick={() => void run(() => passwordsNeverRemove(origin))}>{t('passwords.never_remove')}</button>
                </div>
              )}
            </For>
          </Show>
        </section>
      </Show>
    </div>
  );
};

export default PasswordsSettings;
