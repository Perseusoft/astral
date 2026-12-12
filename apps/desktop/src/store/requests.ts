/**
 * Saved API requests (#173): the state the Requests panel shows.
 *
 * Rust owns the files, the variables, the sending and the history; this store mirrors what the
 * commands return and holds the editor's unsaved draft. Nothing secret lives here: a secret
 * variable is set through `requestsVarSetSecret` (write-only) and listed as set / unset.
 *
 * Every command rejects with "Developer mode is off" when the mode is off; the panel is hidden
 * then, and a failure is shown as text.
 */

import { createSignal } from 'solid-js';
import {
  requestsDelete,
  requestsFromNet,
  requestsExportEvidence,
  requestsGet,
  requestsHistory,
  requestsImport,
  requestsList,
  requestsOrderGet,
  requestsProjects,
  requestsRecents,
  requestsRun,
  requestsRunGet,
  requestsSave,
  requestsVarSetSecret,
  type RequestBrief,
  type RequestEvidenceExport,
  type RequestHistoryEntry,
  type RequestFromNetArgs,
  type RequestImported,
  type RequestPanelRect,
  type RequestRecent,
  type RequestRunArgs,
  type RequestRunResult,
  type RequestsOrder,
  type RequestsProject,
} from '../lib/commands';
import {
  DEFAULT_SCENARIO,
  clampRepeat,
  draftFromSaved,
  draftToRequest,
  duplicateScenario,
  effectiveDraft,
  emptyDraft,
  findScenario,
  folderOf,
  newScenarioDraft,
  patchWithScenario,
  resetScenarioGroup,
  runTransport,
  scenarioNameError,
  uniqueScenarioName,
  type RequestDraft,
  type ScenarioGroup,
} from '../lib/requests';
import { normalizeOrder } from '../lib/requests-organize';
import { t } from '../i18n';
import { dataStore } from './data';
import { devmcpEnabled } from './devmcp';

const [projects, setProjects] = createSignal<RequestsProject[]>([]);
const [projectRoot, setProjectRoot] = createSignal<string | null>(null);
const [env, setEnv] = createSignal<string | undefined>(undefined);
const [briefs, setBriefs] = createSignal<RequestBrief[]>([]);
const [loading, setLoading] = createSignal(false);
const [error, setError] = createSignal<string | null>(null);

const [draft, setDraft] = createSignal<RequestDraft>(emptyDraft());
const [dirty, setDirty] = createSignal(false);
const [runVars, setRunVars] = createSignal<Record<string, string>>({});
const [repeat, setRepeatSignal] = createSignal(1);

const [running, setRunning] = createSignal(false);
const [runStartedAt, setRunStartedAt] = createSignal(0);
const [result, setResult] = createSignal<RequestRunResult | null>(null);
const [runError, setRunError] = createSignal<string | null>(null);

const [history, setHistory] = createSignal<RequestHistoryEntry[]>([]);
const [imported, setImported] = createSignal<RequestImported | null>(null);
const [importError, setImportError] = createSignal<string | null>(null);
const [saveError, setSaveError] = createSignal<string | null>(null);
const [saveNote, setSaveNote] = createSignal<string | null>(null);
const [evidence, setEvidence] = createSignal<RequestEvidenceExport | null>(null);
const [evidenceError, setEvidenceError] = createSignal<string | null>(null);
const [exporting, setExporting] = createSignal(false);
const [varError, setVarError] = createSignal<string | null>(null);
const [demo, setDemo] = createSignal(false);
const [recents, setRecents] = createSignal<RequestRecent[]>([]);
const [order, setOrder] = createSignal<RequestsOrder | null>(null);
/** The scenario the editor shows (#212): null is the request itself, "Default". */
const [scenario, setScenarioSignal] = createSignal<string | null>(null);

export const requestsProjectsList = projects;
export const requestsProjectRoot = projectRoot;
export const requestsEnv = env;
export const requestsBriefs = briefs;
export const requestsLoading = loading;
export const requestsError = error;
export const requestsDraft = draft;
export const requestsDirty = dirty;
export const requestsRunVars = runVars;
export const requestsRepeat = repeat;
export const requestsRunning = running;
export const requestsRunStartedAt = runStartedAt;
export const requestsResult = result;
export const requestsRunError = runError;
export const requestsHistoryList = history;
export const requestsImported = imported;
export const requestsImportError = importError;
export const requestsSaveError = saveError;
export const clearRequestsSaveError = () => setSaveError(null);
export const requestsSaveNote = saveNote;
export const requestsEvidence = evidence;
export const requestsEvidenceError = evidenceError;
export const requestsExporting = exporting;
export const requestsVarError = varError;
export const requestsDemo = demo;
export const requestsRecentList = recents;
export const requestsOrder = order;
export const setRequestsOrder = setOrder;
export const requestsScenario = scenario;
export const setRequestsDemo = setDemo;
export const setRequestsEnv = setEnv;
export const setRequestsRunVar = (name: string, value: string) => setRunVars({ ...runVars(), [name]: value });

/** Bumped on a project change and on every stop, so a late answer for another project is dropped. */
let epoch = 0;

const message = (e: unknown): string => (typeof e === 'string' ? e : e instanceof Error ? e.message : String(e));

export const currentProject = (): RequestsProject | undefined => projects().find((p) => p.root === projectRoot());
export const currentEnvInfo = () => currentProject()?.envs.find((e) => e.name === env());

export function setRequestsRepeat(n: number): void {
  setRepeatSignal(clampRepeat(n));
}

/** What the editor shows: the request, with the selected scenario's overrides laid over it. */
export const requestsEffective = (): RequestDraft => effectiveDraft(draft(), scenario());

/** Edit the draft. With a scenario selected, a body / query / headers / expect / notes edit becomes that scenario's override. */
export function patchDraft(patch: Partial<RequestDraft>): void {
  setDraft(patchWithScenario(draft(), scenario(), patch));
  setDirty(true);
  setSaveNote(null);
}

// ── Scenarios (#212) ────────────────────────────────────────────────────────
// The last scenario chosen for a request is remembered in localStorage (tolerant: no storage, nothing remembered).

const scenarioKey = (id: string) => `astral.requests.scenario.${projectRoot() ?? ''}|${id}`;

function rememberScenario(id: string | undefined, name: string | null): void {
  if (!id) return;
  try {
    if (name) localStorage.setItem(scenarioKey(id), name);
    else localStorage.removeItem(scenarioKey(id));
  } catch {
    /* storage refused: the choice lasts until the panel closes */
  }
}

function recalledScenario(id: string | undefined): string | null {
  if (!id) return null;
  try {
    return localStorage.getItem(scenarioKey(id));
  } catch {
    return null;
  }
}

/** Select a scenario of the open request (null or "Default": the request itself). */
export function selectScenario(name: string | null): void {
  const next = name && name !== DEFAULT_SCENARIO && findScenario(draft(), name) ? name : null;
  setScenarioSignal(next);
  rememberScenario(draft().id, next);
}

const [scenarioErr, setScenarioErr] = createSignal<string | null>(null);
export const scenarioError = (): string | null => scenarioErr();

function scenarioNameProblem(name: string, except?: string): string | null {
  const code = scenarioNameError(name, draft().scenarios.map((s) => s.name), except);
  return code ? t(`requests.scenario_err_${code}`) : null;
}

/** A new scenario, blank (it inherits everything) or a copy of what the editor shows. Selects it. */
export function addScenario(name: string, blank: boolean): boolean {
  const n = name.trim();
  const problem = scenarioNameProblem(n);
  setScenarioErr(problem);
  if (problem) return false;
  const d = draft();
  setDraft({ ...d, scenarios: [...d.scenarios, newScenarioDraft(d, scenario(), n, blank)] });
  setDirty(true);
  selectScenario(n);
  return true;
}

/** A copy of the selected scenario under a free name; selects it. */
export function duplicateSelectedScenario(): void {
  const from = scenario();
  if (!from) return;
  const d = draft();
  const name = uniqueScenarioName(from, d.scenarios.map((s) => s.name));
  const copy = duplicateScenario(d, from, name);
  if (!copy) return;
  setScenarioErr(null);
  setDraft({ ...d, scenarios: [...d.scenarios, copy] });
  setDirty(true);
  selectScenario(name);
}

export function renameSelectedScenario(name: string): boolean {
  const from = scenario();
  if (!from) return false;
  const n = name.trim();
  if (n === from) {
    setScenarioErr(null);
    return true;
  }
  const problem = scenarioNameProblem(n, from);
  setScenarioErr(problem);
  if (problem) return false;
  const d = draft();
  rememberScenario(d.id, null);
  setDraft({ ...d, scenarios: d.scenarios.map((s) => (s.name === from ? { ...s, name: n } : s)) });
  setDirty(true);
  selectScenario(n);
  return true;
}

export function deleteSelectedScenario(): void {
  const from = scenario();
  if (!from) return;
  const d = draft();
  setScenarioErr(null);
  setDraft({ ...d, scenarios: d.scenarios.filter((s) => s.name !== from) });
  setDirty(true);
  selectScenario(null);
}

/** Drop one override of the selected scenario: that group inherits the request's again. */
export function resetScenarioOverride(group: ScenarioGroup): void {
  const name = scenario();
  if (!name) return;
  setDraft(resetScenarioGroup(draft(), name, group));
  setDirty(true);
  setSaveNote(null);
}

export const clearScenarioError = () => setScenarioErr(null);

/** After a folder rename or a move: the open request's id follows (null clears the editor). */
export function remapDraftId(map: (id: string) => string | null): void {
  const id = draft().id;
  if (!id) return;
  const next = map(id);
  if (next === id) return;
  if (next === null) {
    setDraft(emptyDraft());
    setDirty(false);
    setScenarioSignal(null);
    setHistory([]);
    resetEditorOutputs();
  } else {
    const keep = scenario();
    setDraft({ ...draft(), id: next });
    rememberScenario(next, keep);
  }
}

function resetEditorOutputs(): void {
  setResult(null);
  setRunError(null);
  setEvidence(null);
  setEvidenceError(null);
  setImported(null);
  setImportError(null);
  setSaveError(null);
  setSaveNote(null);
}

/** Load the projects added in Astral, then the selected one's requests. */
export async function loadRequestsProjects(): Promise<void> {
  if (!devmcpEnabled()) return;
  const mine = epoch;
  try {
    const list = await requestsProjects();
    if (mine !== epoch) return;
    setProjects(list);
    setError(null);
    const keep = list.find((p) => p.root === projectRoot());
    const next = keep ?? list[0];
    if (next) {
      if (!keep) selectProjectLocal(next);
      await loadRequestsList();
    } else {
      setProjectRoot(null);
      setBriefs([]);
    }
  } catch (e) {
    if (mine === epoch) setError(message(e));
  }
}

function selectProjectLocal(p: RequestsProject): void {
  setProjectRoot(p.root);
  setEnv(p.defaultEnv ?? p.envs[0]?.name);
}

export async function selectRequestsProject(root: string): Promise<void> {
  const p = projects().find((x) => x.root === root);
  if (!p || root === projectRoot()) return;
  epoch += 1;
  setRunning(false);
  selectProjectLocal(p);
  setBriefs([]);
  setOrder(null);
  setHistory([]);
  setDraft(emptyDraft());
  setScenarioSignal(null);
  setDirty(false);
  resetEditorOutputs();
  await loadRequestsList();
}

export async function loadRequestsList(): Promise<void> {
  const root = projectRoot();
  if (!root) return;
  const mine = epoch;
  setLoading(true);
  try {
    const [list, saved] = await Promise.all([requestsList(root), requestsOrderGet(root).then(normalizeOrder, () => null)]);
    if (mine === epoch) {
      setBriefs(list);
      setOrder(saved);
      setError(null);
    }
  } catch (e) {
    if (mine === epoch) setError(message(e));
  } finally {
    if (mine === epoch) setLoading(false);
  }
}

export async function loadRequestsHistory(): Promise<void> {
  const id = draft().id;
  const root = projectRoot();
  if (!id || !root) {
    setHistory([]);
    return;
  }
  const mine = epoch;
  try {
    const list = await requestsHistory(id, 20);
    // Runs from other projects can share an id: keep this project's.
    if (mine === epoch && draft().id === id) setHistory(list.filter((h) => !h.project || h.project === root));
  } catch {
    if (mine === epoch) setHistory([]);
  }
}

export async function openRequest(id: string): Promise<void> {
  const root = projectRoot();
  if (!root) return;
  const mine = epoch;
  try {
    const req = await requestsGet(root, id);
    if (mine !== epoch) return;
    const opened = draftFromSaved(req, id);
    setDraft(opened);
    const remembered = recalledScenario(id);
    setScenarioSignal(remembered && findScenario(opened, remembered) ? remembered : null);
    setScenarioErr(null);
    setDirty(false);
    resetEditorOutputs();
    setError(null);
    await loadRequestsHistory();
  } catch (e) {
    if (mine === epoch) setError(message(e));
  }
}

/**
 * Re-read the list and the open request from disk: an agent (request_save, request_scenario) or an editor may
 * have changed them while the window was in the background. Unsaved edits win: a dirty draft is left alone.
 * The last response stays on screen.
 */
export async function refreshRequestsFromDisk(): Promise<void> {
  const root = projectRoot();
  if (!root) return;
  await loadRequestsList();
  const id = draft().id;
  if (!id || dirty()) return;
  const mine = epoch;
  try {
    const req = await requestsGet(root, id);
    if (mine !== epoch || draft().id !== id || dirty()) return;
    const fresh = draftFromSaved(req, id);
    setDraft(fresh);
    const sel = scenario();
    if (sel && !findScenario(fresh, sel)) setScenarioSignal(null);
  } catch {
    // Gone or unreadable now: the list shows that; keep what is on screen.
  }
}

export function newRequest(): void {
  setScenarioSignal(null);
  setScenarioErr(null);
  setDraft({ ...emptyDraft(), url: currentEnvInfo() ? '{{baseUrl}}/' : '' });
  setDirty(false);
  setHistory([]);
  resetEditorOutputs();
}

/** Paste curl / JSON / HAR: fills the editor with a new, unsaved request. */
export async function importRequestText(text: string): Promise<boolean> {
  setImportError(null);
  if (text.trim() === '') return false;
  try {
    showImported(await requestsImport(text, currentEnvInfo()?.baseUrl));
    return true;
  } catch (e) {
    setImportError(message(e));
    return false;
  }
}

/** The "imported" note has done its job (the first Send or Save) or the user closed it. */
export function dismissRequestsImported(): void {
  setImported(null);
}

/** Show a draft that came from outside the editor (a pasted text, a Network row, a recent call). */
function showImported(res: RequestImported): void {
  setScenarioSignal(null);
  setDraft(draftFromSaved(res.request));
  setDirty(true);
  setHistory([]);
  setResult(null);
  setRunError(null);
  setEvidence(null);
  setImported(res);
}

/**
 * DevTools → Network → "Save as request": open the Requests panel with the captured request as a
 * new draft (credentials are `{{variables}}`, the URL is `{{baseUrl}}/…` when it matches an env of
 * a project you added). Developer mode only.
 */
export async function saveNetRequest(net: RequestFromNetArgs): Promise<void> {
  if (!devmcpEnabled()) return;
  const res = await requestsFromNet(net);
  openRequestsPanel();
  if (projects().length === 0) await loadRequestsProjects();
  if (res.project && res.project !== projectRoot() && projects().some((p) => p.root === res.project)) await selectRequestsProject(res.project);
  if (res.env && currentProject()?.envs.some((e) => e.name === res.env)) setEnv(res.env);
  showImported(res);
}

/** The page's recent calls Astral remembered (loopback and your projects' env origins). */
export async function loadRequestsRecents(): Promise<void> {
  if (!devmcpEnabled()) return;
  try {
    const list = await requestsRecents();
    setRecents(Array.isArray(list) ? list : []);
  } catch {
    setRecents([]);
  }
}

/**
 * Open a recent call as a new draft. Its absolute URL becomes `{{baseUrl}}/…` when it is on the
 * selected env's origin, so it can be sent on another env.
 */
export function openRecent(r: RequestRecent): void {
  const base = currentEnvInfo()?.baseUrl?.replace(/\/+$/, '');
  const url = base && (r.request.url === base || r.request.url.startsWith(`${base}/`) || r.request.url.startsWith(`${base}?`)) ? `{{baseUrl}}${r.request.url.slice(base.length)}` : r.request.url;
  showImported({
    request: { ...r.request, url },
    variables: r.variables.map((name) => ({ name, hint: t('requests.recent_var_hint', { name }) })),
    missing: [],
    notes: [],
  });
}

/** Save the draft. `id` replaces that file; none saves a new one (a folder may be given). */
export async function saveDraft(opts: { name?: string; folder?: string; asNew?: boolean } = {}): Promise<boolean> {
  const root = projectRoot();
  if (!root) return false;
  setSaveError(null);
  const d = opts.name !== undefined ? { ...draft(), name: opts.name } : draft();
  const replace = !opts.asNew && !!d.id;
  try {
    const saved = await requestsSave(root, draftToRequest(d), {
      id: replace ? d.id : undefined,
      folder: opts.asNew ? opts.folder || undefined : undefined,
      replace,
    });
    setDraft({ ...d, id: saved.id });
    if (opts.asNew) setScenarioSignal(null);
    else rememberScenario(saved.id, scenario());
    setDirty(false);
    setImported(null);
    setSaveNote(t('requests.saved', { path: saved.path }));
    await loadRequestsList();
    await loadRequestsHistory();
    return true;
  } catch (e) {
    setSaveError(message(e));
    return false;
  }
}

/** The UI has already asked the user; this deletes. */
export async function deleteRequest(id: string): Promise<void> {
  const root = projectRoot();
  if (!root) return;
  try {
    await requestsDelete(root, id);
    if (draft().id === id) {
      setScenarioSignal(null);
      setDraft(emptyDraft());
      setDirty(false);
      setHistory([]);
      resetEditorOutputs();
    }
    await loadRequestsList();
  } catch (e) {
    setError(message(e));
  }
}

/** Send what the editor shows. A saved, unedited request goes by id so its run is filed under it. */
export async function sendRequest(): Promise<void> {
  const root = projectRoot();
  if (!root || running()) return;
  const d = draft();
  const vars = Object.fromEntries(Object.entries(runVars()).filter(([, v]) => v !== ''));
  const args: RequestRunArgs = {
    project: root,
    env: env(),
    vars: Object.keys(vars).length ? vars : undefined,
    repeat: repeat() > 1 ? repeat() : undefined,
    transport: runTransport(d),
    ...(d.id && !dirty() ? { id: d.id } : { request: draftToRequest(d) }),
    ...(scenario() ? { scenario: scenario() ?? undefined } : {}),
  };
  const mine = epoch;
  setRunning(true);
  setRunStartedAt(Date.now());
  setImported(null);
  setRunError(null);
  setEvidence(null);
  setEvidenceError(null);
  try {
    const res = await requestsRun(args);
    if (mine !== epoch) return;
    setResult(res);
    await loadRequestsHistory();
  } catch (e) {
    if (mine === epoch) {
      setResult(null);
      setRunError(message(e));
    }
  } finally {
    if (mine === epoch) setRunning(false);
  }
}

/** Show a past run (its stored, redacted outcome). */
export async function openRun(runId: string): Promise<void> {
  try {
    const run = await requestsRunGet(runId);
    setResult({ runId: run.runId, headline: run.headline, repeatLine: run.repeatLine, passed: run.passed, outcome: run.outcome, ...(run.scenario ? { scenario: run.scenario } : {}) });
    setRunError(null);
    setEvidence(null);
    setEvidenceError(null);
  } catch (e) {
    setRunError(message(e));
  }
}

export async function exportEvidence(includeScreenshot: boolean, panelRect?: RequestPanelRect): Promise<void> {
  const runId = result()?.runId;
  const root = projectRoot();
  if (!runId || !root || exporting()) return;
  setExporting(true);
  setEvidenceError(null);
  try {
    setEvidence(await requestsExportEvidence(runId, root, includeScreenshot ? { includeScreenshot: true, panelRect } : {}));
  } catch (e) {
    setEvidence(null);
    setEvidenceError(message(e));
  } finally {
    setExporting(false);
  }
}

/**
 * Store a secret variable. The value goes to Rust once; this store never keeps it. `env` is the
 * environment the variable belongs to, undefined for a project-level one.
 */
export async function setSecretVar(name: string, value: string, forEnv?: string): Promise<boolean> {
  const root = projectRoot();
  if (!root || value === '') return false;
  setVarError(null);
  try {
    await requestsVarSetSecret(root, name, value, forEnv);
    const list = await requestsProjects();
    setProjects(list);
    return true;
  } catch (e) {
    setVarError(message(e));
    return false;
  }
}

/** Open (or bring forward) the Requests panel. Developer mode only; returns '' when off. */
export function openRequestsPanel(): string {
  if (!devmcpEnabled()) return '';
  return dataStore.openRequestsPanel(t('requests.title'));
}

/** Folder of the open request, for the "Save as" form. */
export const draftFolder = (): string => folderOf(draft().id);

/** Test hook: back to the empty state. */
export function resetRequestsForTests(): void {
  epoch += 1;
  setProjects([]);
  setProjectRoot(null);
  setEnv(undefined);
  setBriefs([]);
  setOrder(null);
  setScenarioSignal(null);
  setScenarioErr(null);
  setLoading(false);
  setError(null);
  setDraft(emptyDraft());
  setDirty(false);
  setRunVars({});
  setRepeatSignal(1);
  setRunning(false);
  setResult(null);
  setRunError(null);
  setHistory([]);
  setImported(null);
  setImportError(null);
  setSaveError(null);
  setSaveNote(null);
  setEvidence(null);
  setEvidenceError(null);
  setExporting(false);
  setVarError(null);
  setDemo(false);
  setRecents([]);
}
