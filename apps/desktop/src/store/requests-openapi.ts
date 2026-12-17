/**
 * Importing a whole OpenAPI / Swagger document into a Requests project (#210).
 *
 * One session at a time: a source (pasted text or a URL), its preview, which operations are ticked
 * and, after Import, what was written. Rust reads the document again on import, so the same source
 * is sent twice. Nothing here is a secret: a spec holds none and Rust never writes a credential.
 */

import { createSignal } from 'solid-js';

import {
  requestsOpenApiImport,
  requestsOpenApiPreview,
  type OpenApiImported,
  type OpenApiPreview,
  type OpenApiSource,
} from '../lib/commands';
import { isOpenApiText, pastedUrl } from '../lib/openapi-detect';
import { devmcpEnabled } from './devmcp';
import { focusPanel } from './panel-focus';
import {
  currentProject,
  importRequestText,
  loadRequestsList,
  loadRequestsProjects,
  openRequest,
  openRequestsPanel,
  requestsProjectRoot,
  requestsProjectsList,
} from './requests';

const [source, setSource] = createSignal<OpenApiSource | null>(null);
const [preview, setPreview] = createSignal<OpenApiPreview | null>(null);
const [loading, setLoading] = createSignal(false);
const [importing, setImporting] = createSignal(false);
const [error, setError] = createSignal<string | null>(null);
const [selected, setSelected] = createSignal<readonly string[]>([]);
const [result, setResult] = createSignal<OpenApiImported | null>(null);
/** The name of the project the last import went into, for the result line. */
const [resultProject, setResultProject] = createSignal('');

export const openApiSession = source;
export const openApiPreviewOut = preview;
export const openApiLoading = loading;
export const openApiImporting = importing;
export const openApiError = error;
export const openApiSelected = selected;
export const openApiResult = result;
export const openApiResultProject = resultProject;

let epoch = 0;

const message = (e: unknown): string => (typeof e === 'string' ? e : e instanceof Error ? e.message : String(e));

async function load(keep: readonly string[] | null): Promise<void> {
  const src = source();
  if (!src) return;
  const mine = ++epoch;
  setLoading(true);
  setError(null);
  try {
    const out = await requestsOpenApiPreview(src, requestsProjectRoot() ?? undefined);
    if (mine !== epoch) return;
    setPreview(out);
    const ids = out.operations.map((o) => o.id);
    setSelected(keep ? ids.filter((id) => keep.includes(id)) : ids);
  } catch (e) {
    if (mine !== epoch) return;
    setPreview(null);
    setSelected([]);
    setError(message(e));
  } finally {
    if (mine === epoch) setLoading(false);
  }
}

/** Show the Requests panel (un-hidden, un-minimized), in front and focused. */
function showRequestsPanel(): void {
  const id = openRequestsPanel();
  if (id) focusPanel(id);
}

/**
 * Open the Requests panel on a preview of `src`. A page's offer, a pasted document and a typed URL
 * all come here. Developer mode only.
 */
export async function startOpenApiImport(src: OpenApiSource): Promise<void> {
  if (!devmcpEnabled()) return;
  showRequestsPanel();
  if (requestsProjectsList().length === 0) await loadRequestsProjects();
  setSource(src);
  setPreview(null);
  setResult(null);
  setSelected([]);
  await load(null);
}

/** The project changed: which operations exist there changes, so read the preview again. */
export async function refreshOpenApiPreview(): Promise<void> {
  if (!source() || result() || importing()) return;
  await load(selected());
}

/**
 * The Paste box: an OpenAPI document or a bare URL goes to the preview, anything else (curl, HAR,
 * one request) to the single-request import. `false` means nothing was imported.
 */
export async function importPastedText(text: string): Promise<boolean> {
  if (isOpenApiText(text)) {
    await startOpenApiImport({ text });
    return true;
  }
  return importRequestText(text);
}

/** "Import OpenAPI from URL". Returns false when `text` is not an http(s) URL. */
export async function importOpenApiUrl(text: string): Promise<boolean> {
  const url = pastedUrl(text);
  if (!url) return false;
  await startOpenApiImport({ url, fallbackOrigin: new URL(url).origin });
  return true;
}

export function toggleOpenApiOperation(id: string): void {
  const cur = selected();
  setSelected(cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]);
}

export function selectAllOpenApi(on: boolean): void {
  setSelected(on ? (preview()?.operations.map((o) => o.id) ?? []) : []);
}

/** Save the ticked operations into the selected project, then refresh the request tree. */
export async function runOpenApiImport(): Promise<void> {
  const src = source();
  const p = preview();
  const root = requestsProjectRoot();
  if (!src || !p || !root || importing() || selected().length === 0) return;
  const all = selected().length === p.operations.length;
  const mine = epoch;
  setImporting(true);
  setError(null);
  try {
    const res = await requestsOpenApiImport(root, src, p.specSha256, all ? undefined : [...selected()]);
    if (mine !== epoch) return;
    setResultProject(currentProject()?.name ?? '');
    setResult(res);
    // The user looks for the result in the panel: bring it forward again (something may have been
    // clicked since the preview), reload the tree and open the first request to send at once. The
    // tree lists every folder, so the imported ones are already visible.
    showRequestsPanel();
    await loadRequestsList();
    const first = res.created[0] ?? res.updated[0];
    if (first && mine === epoch) await openRequest(first);
  } catch (e) {
    if (mine === epoch) {
      const msg = message(e);
      setError(msg);
      // The document changed between the preview and the import: read it again, keep the ticks.
      if (/changed since the preview/i.test(msg)) {
        setImporting(false);
        await load(selected());
        setError(msg);
      }
    }
  } finally {
    setImporting(false);
  }
}

export function closeOpenApiImport(): void {
  epoch += 1;
  setSource(null);
  setPreview(null);
  setResult(null);
  setSelected([]);
  setError(null);
  setLoading(false);
  setImporting(false);
}

export const resetOpenApiImportForTests = closeOpenApiImport;
