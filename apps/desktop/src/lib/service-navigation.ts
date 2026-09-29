/**
 * The client half of §18: what Astral does with a service's map of itself.
 *
 * Three jobs, none of which belong in a component:
 *
 *   1. **Keep the envelope.** A UADP response is `{ node, links, items }`, and
 *      the panel store has always thrown everything but `items` away. `node`
 *      says which page of the service this is and `links` say where else to go,
 *      so both are read here, once, on the way in.
 *   2. **Say what the user can read.** Node-level languages come from the
 *      manifest; when the manifest is not on the wire, the negotiation report
 *      is the only honest source, and it is narrower than it looks — see
 *      `contentLanguagesFromReport`.
 *   3. **Turn a press into an intent.** Astral does not open pages. Activating
 *      a destination puts a question to the agent, in the user's own words, in
 *      the user's own language, through the same event the rest of the app uses
 *      to submit a query.
 */

import { buildServiceMenu, type NavDestination, type ServiceMenu } from '@astral/uadp-renderer';
import { t } from '../i18n';
import type { ContentLanguageReport } from './content-language';
import type { FloatingPanel } from '../store/data';

// ---------------------------------------------------------------------------
// The envelope
// ---------------------------------------------------------------------------

export interface UadpEnvelope {
  /** The navigation node this response came from, when it said. */
  node?: string;
  /** Response-level `links`, verbatim. */
  links?: unknown;
}

/**
 * Read `node` and `links` off a UADP response body.
 *
 * Tolerant on purpose: `data` here is whatever a transport handed over — a
 * response object, a bare array of items, a single object. Anything that is not
 * an envelope simply has no envelope, which is not an error.
 */
export function readEnvelope(data: unknown): UadpEnvelope {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return {};
  const body = data as Record<string, unknown>;
  const node = typeof body.node === 'string' && body.node.length > 0 ? body.node : undefined;
  const links = Array.isArray(body.links) ? body.links : undefined;
  return { ...(node ? { node } : {}), ...(links ? { links } : {}) };
}

// ---------------------------------------------------------------------------
// Languages
// ---------------------------------------------------------------------------

/**
 * The languages a service's content exists in, as far as the client can tell.
 *
 * The authority is the manifest's `languages.content`, and when the manifest
 * reaches the client that is what gets passed. When it does not, exactly one
 * negotiation state carries the same fact: `unsupported` means the service
 * DECLARED its languages and the user's was not among them — that is a
 * statement about the service, not about this one endpoint, and it is the
 * statement the menu needs to mark a page "only in English".
 *
 * Every other state is left alone. `fallback` means this response came back in
 * another language, which may be about this endpoint only; `unknown` means
 * nothing was labelled at all. Turning either into a language list would be the
 * client inventing a declaration the service never made, and a mark the reader
 * cannot trust is worse than no mark.
 */
export function contentLanguagesFromReport(
  report: ContentLanguageReport | null | undefined,
): readonly string[] {
  if (!report || report.state !== 'unsupported') return [];
  const served = report.served ?? report.content_language ?? report.presumed;
  return typeof served === 'string' && served.length > 0 ? [served] : [];
}

// ---------------------------------------------------------------------------
// The menu
// ---------------------------------------------------------------------------

/** Every item's `links`, in item order, for the links-derived menu. */
function itemLinks(panel: FloatingPanel): unknown[] {
  return panel.items.map((item) => (item.data as { links?: unknown }).links);
}

/**
 * The panel's menu, built from whatever the service published.
 *
 * `navigation` and `manifestI18n` arrive on the gateway path now, from the same
 * manifest read that produces `publisher`. They can still be `undefined` — a
 * service that published no map, or a transport that does not forward one — and
 * that is why this reads both sources: the `links` on a response are always
 * there, and a partial menu built from them beats no menu at all.
 */
export function panelMenu(panel: FloatingPanel, userLanguage: string): ServiceMenu {
  return buildServiceMenu({
    navigation: panel.navigation,
    i18n: panel.manifestI18n,
    contentLanguages: panel.contentLanguages ?? contentLanguagesFromReport(panel.language),
    responseLinks: panel.links,
    itemLinks: itemLinks(panel),
    ...(panel.node ? { currentNode: panel.node } : {}),
    userLanguage,
  });
}

// ---------------------------------------------------------------------------
// Activation
// ---------------------------------------------------------------------------

/**
 * Ask the agent for a destination.
 *
 * This is the whole reason the menu is not a list of hyperlinks. Astral has no
 * "go to URL" for UADP: the client does not fetch a service endpoint on its own
 * initiative, the agent does, after deciding which service and action answer
 * the user. So a press composes the question the user would have typed and
 * submits it through `astral:submit-query` — the same event the welcome dialog,
 * the example chips and the in-panel "ask Astral" button already use.
 *
 * **The question names the page, not the chip.** A bar shows the publisher's
 * menu word — "Por qué Astral" — and the page it belongs to is called "¿Qué es
 * un navegador agéntico?" (§21.2). The word is what fits in a bar; the title is
 * what the agent routes on, because the title is what the manifest's
 * `description`, `focus_when` and `tags` are written about. The reader is not
 * surprised by it: the tooltip and the accessible name on that chip are the
 * same sentence they are about to see in the chat.
 *
 * **A section entry says which part.** `primary[].section` is the web's
 * `/#features` (§21.3), and it is expressed here the only way it can be — in
 * the question, by name. There is no new transport and there is no promise of
 * a scroll: the agent fetches the node, the panel groups it by
 * `ext.astral.section`, and naming the section is what makes the answer lead
 * with the part that was pressed. A host that cannot group simply gets the
 * page, which §21.7 already calls the correct degradation.
 *
 * The consequence is deliberate and visible: the question appears in the chat
 * as the user's own turn, the agent's reasoning is shown as it always is, and
 * nothing happens that the user cannot see happening. The cost is equally
 * deliberate — it spends a turn, and the agent may route somewhere other than
 * the node that was pressed.
 *
 * Fetching the node's `endpoint` directly would be faster and exact, and it is
 * not available: no Tauri command and no gateway route takes a service path
 * from the client. That seam is named in the report rather than invented here.
 */
export function askForDestination(serviceName: string, destination: NavDestination): void {
  const place = destination.title ?? destination.label;
  const text = destination.section
    ? t('nav.intent_section', { section: destination.label, place, service: serviceName })
    : t('nav.intent', { place, service: serviceName });
  window.dispatchEvent(new CustomEvent('astral:submit-query', { detail: { text } }));
}

// ---------------------------------------------------------------------------
// Reload
// ---------------------------------------------------------------------------

/**
 * How long a reload waits before it admits nothing came back.
 *
 * A turn is an LLM call plus one or more HTTP fetches, and the gateway's own
 * client timeout is generous. Too short and a slow-but-successful reload
 * accuses the service of failing; too long and a user stares at a spinner that
 * will never resolve. Forty-five seconds is past the point where any successful
 * turn has landed and well short of abandonment.
 */
export const REFRESH_TIMEOUT_MS = 45_000;

/**
 * Ask the service for this panel's contents again.
 *
 * Mechanically it is `askForDestination` pointed at the page the panel is
 * already on — a reload IS activating the current node — and it inherits
 * everything that follows from that: the question is visible in the chat, the
 * fetch carries a fresh `Accept-Language` (so a service that has since added
 * the user's language will be asked for it and the report will say so), and the
 * publisher and render hints are re-read from the response.
 *
 * The manifest behind the answer is re-read too, not just the content. It is
 * cached for ten minutes, which is right for a document with a version number
 * and wrong for the one moment a human asks for this page again: a publisher
 * who has just changed a theme, added a node or added a language would press
 * this and see none of it, and conclude the button does nothing. `refreshManifest`
 * rides on the event for exactly that turn.
 *
 * One honest limit remains. The agent may decide the question is answered
 * better somewhere else, in which case this panel is not refreshed and the
 * watchdog marks the attempt failed rather than pretending. And on the Tauri
 * path the force flag has no transport yet — `agent_send_text` takes no such
 * parameter — so a reload there still refetches content against a manifest the
 * Rust agent may have cached.
 */
export function reloadPanelIntent(serviceName: string, place: string, language?: string): void {
  const text = language
    ? t('panel.reload_language_intent', { place, service: serviceName, language })
    : t('panel.reload_intent', { place, service: serviceName });
  // `language` rides on the event, not on the language store: it is the
  // `Accept-Language` for this ONE turn. The gateway negotiates with it and
  // reports what came back, so a service that does not have it answers in what
  // it does have and says so — the honest path, not a promise made in a menu.
  //
  // `refreshManifest` is scoped the same way and for the same reason: it is an
  // explicit gesture by this user about this panel, not a setting, and a flag
  // that outlived its turn would quietly turn a cached contract into a fetch
  // per question.
  window.dispatchEvent(
    new CustomEvent('astral:submit-query', {
      detail: { text, refreshManifest: true, ...(language ? { language } : {}) },
    }),
  );
}
