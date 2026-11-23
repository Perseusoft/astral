import { Component, Show, createMemo, createSignal, createUniqueId } from 'solid-js';
import type { AstralComponentProps } from '../index';
import { astralExt } from '../lib/astral-sections';
import { MONO_STACK, astralAccentVars, ensureAstralStyles } from '../lib/astral-styles';
import {
  copyText,
  detectDevicePlatform,
  externalRefusal,
  externalRefusalTip,
  openExternal,
} from '../lib/astral-chrome';
import {
  displayVersion,
  installerUrl,
  type ReleaseManifest,
  type ReleaseManifestErrorReason,
} from '../lib/release-manifest';
import { releaseManifestState } from '../lib/release-manifest-store';
import { rt } from '../lib/i18n';
import { CheckIcon, ChevronDownIcon, CopyIcon, DownloadIcon, astralIcon } from './AstralIcons';

ensureAstralStyles();

type ResolveState =
  | { status: 'loading' }
  | { status: 'ready'; manifest: ReleaseManifest; url: string | null }
  | { status: 'error'; reason: ReleaseManifestErrorReason | 'missing_resolve' };

/**
 * A hint that is a command gets a copy button; a hint that is a click path gets
 * read. "When SmartScreen says … click More info" is prose, not something to
 * paste into a shell.
 */
const COMMAND_START = /^(sudo|chmod|chown|xattr|dpkg|apt|open|curl|wget|\.\/|sh\b|bash\b)/;

export interface DownloadComponentProps extends AstralComponentProps {
  /**
   * Whether this build matches the machine the reader is on.
   *
   * Decided by the list when there is one, because only the list can see the
   * siblings — a service can publish two builds for one OS (Apple Silicon and
   * Intel), and what "yours" means then is a property of the set, not of one
   * object. Absent, the card answers it from its own `platform`, which is what
   * a download dispatched on its own has to do.
   */
  yours?: boolean;
}

/**
 * Renderer for `uadp:download` — one installer, drawn as a card.
 *
 * ## Why a card and not a row
 *
 * The options a service publishes here are peers: the reader is picking one of
 * them, not working down a list. A full-width row each says the opposite — it
 * reads as a sequence — and it puts every item's button at the far edge of the
 * panel, a screen's width from the name it belongs to. On a maximised panel
 * that was about 1200px of eye travel from "macOS · Apple Silicon" to the
 * button that downloads it. The card closes that distance to nothing and the
 * grid says "pick yours".
 *
 * Nothing is dropped to get there. Format, architecture, version and date are
 * what someone checks before downloading the wrong build, and they are all
 * still on the face of the card.
 *
 * The manifest is explicit, and it is the interesting part of this component:
 * "Do NOT print a version or file URL from the object — resolve both from
 * ext.astral.resolve (fetch manifest_url, read version, then base_url + '/' +
 * assets[asset_key])."
 *
 * So the object has no version to print and this component has no default to
 * fall back on. Either the release manifest answers and the card shows that
 * version, or it does not and the card shows no version at all — never a
 * remembered one. A stale version is the specific failure the data shape was
 * designed to make impossible, and inventing one here would hand it back.
 *
 * ## The command is secondary, and that is a ranking, not a hiding
 *
 * `ext.astral.install_hint` is what to do AFTER the download — the Gatekeeper
 * or SmartScreen step. It used to sit in a monospace block as wide as the row,
 * at the same weight as the thing it comes after, which is the wrong order:
 * while you are choosing you do not need it, and when you need it you already
 * know what it is. So it is one line, with the OS warning named, and the text
 * opens on request. The copy button stays outside the disclosure — someone
 * coming back for the command came back for that button, and making them open
 * a panel to reach it would be a step for nothing.
 */
export const DownloadComponent: Component<DownloadComponentProps> = (props) => {
  const d = () => props.data as unknown as Record<string, unknown>;
  const ext = () => astralExt(props.data);
  const accent = () => ext().accent ?? props.config.theme.accent;
  const vars = createMemo(() => astralAccentVars(accent()));

  const name = () => (d().name ?? d().label ?? '') as string;
  const platform = () => (d().platform ?? '') as string;
  const arch = () => (d().arch ?? '') as string;
  const format = () => (d().format ?? '') as string;

  const [copied, setCopied] = createSignal(false);
  /**
   * Whether the post-install step is spelled out.
   *
   * Closed by default. It matters after you have downloaded, not while you are
   * choosing, and five cards each carrying a monospace block as wide as itself
   * is a grid where half the ink is instructions for a thing nobody has done
   * yet. The label stays visible either way, and so does the copy button.
   */
  const [hintOpen, setHintOpen] = createSignal(false);

  /**
   * Resolution state, shared with every other row that names the same manifest:
   * one request, one answer, one retry. A row that does not say where its
   * manifest lives resolves to an error of its own.
   */
  const state = createMemo<ResolveState>(() => {
    const target = ext().resolve;
    if (!target?.manifest_url || !target.asset_key) {
      return { status: 'error', reason: 'missing_resolve' };
    }
    const shared = releaseManifestState(target.manifest_url).state();
    if (shared.status !== 'ready') return shared;
    return {
      status: 'ready',
      manifest: shared.manifest,
      url: installerUrl(shared.manifest, target.asset_key),
    };
  });

  const version = () => {
    const s = state();
    return s.status === 'ready' ? displayVersion(s.manifest.version) : null;
  };
  const releaseDate = () => {
    const s = state();
    if (s.status !== 'ready' || !s.manifest.date) return null;
    // ISO date only: locale-free and unambiguous, which is what the manifest's
    // `date_format: absolute` asks for.
    const match = /^(\d{4}-\d{2}-\d{2})/.exec(s.manifest.date);
    return match ? match[1] : null;
  };
  const downloadUrl = (): string => {
    const s = state();
    return s.status === 'ready' ? (s.url ?? '') : '';
  };

  /**
   * An installer URL is a URL from a remote release manifest, and it ends up at
   * the OS opener. `file://` or a custom scheme there would hand a publisher's
   * string to whatever application claimed that scheme, so the button treats a
   * refused URL exactly as it treats a missing one — disabled, with the reason
   * in its tooltip.
   */
  const refusal = () => (downloadUrl() ? externalRefusal(downloadUrl()) : null);
  const openableUrl = () => (downloadUrl() && !refusal() ? downloadUrl() : '');

  const errorMessage = () => {
    const s = state();
    if (s.status !== 'error') return '';
    switch (s.reason) {
      case 'http':
        return rt('astral.download.error.http');
      case 'malformed':
        return rt('astral.download.error.malformed');
      case 'timeout':
        return rt('astral.download.error.timeout');
      case 'missing_resolve':
        return rt('astral.download.error.missing_resolve');
      default:
        return rt('astral.download.error.network');
    }
  };

  const isForThisDevice = createMemo(() => {
    if (props.yours !== undefined) return props.yours;
    const p = platform();
    return !!p && detectDevicePlatform() === p;
  });

  const hint = () => ext().install_hint ?? '';
  const hintLabel = () => {
    switch (ext().os_warning) {
      case 'gatekeeper':
        return rt('astral.download.warning.gatekeeper');
      case 'smartscreen':
        return rt('astral.download.warning.smartscreen');
      default:
        return rt('astral.download.warning.none');
    }
  };
  const hintIsCommand = () => COMMAND_START.test(hint());

  const copyHint = async (): Promise<void> => {
    if (await copyText(hint())) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    }
  };

  const Icon = () => {
    const Glyph = astralIcon(ext().icon ?? 'download');
    return <Glyph size={15} style={{ color: 'var(--uadp-a-ink)' }} />;
  };

  const Badge: Component<{ children: string }> = (p) => (
    <span
      class="uadp-astral-num"
      style={{
        'font-family': MONO_STACK,
        'font-size': 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))',
        'line-height': '1.5',
        padding: '1px 6px',
        'border-radius': '5px',
        background: 'var(--surface-2)',
        border: '1px solid var(--border-subtle)',
        color: 'var(--text-secondary)',
        'white-space': 'nowrap',
      }}
    >
      {p.children}
    </span>
  );


  const hintId = createUniqueId();

  return (
    <div
      class="uadp-astral uadp-astral-dl"
      data-uadp-type="uadp:download"
      data-yours={isForThisDevice() ? 'true' : 'false'}
      style={vars()}
    >
      {/* What this build IS. Grows, so the control below it sits on the card's
          floor and the buttons line up across a row of cards. */}
      <div class="uadp-astral-dl-body">
        <div class="uadp-astral-dl-top">
          <span
            style={{
              width: '30px',
              height: '30px',
              'border-radius': '9px',
              'flex-shrink': '0',
              display: 'flex',
              'align-items': 'center',
              'justify-content': 'center',
              background: 'var(--surface-2)',
              border: '1px solid var(--uadp-a-edge)',
            }}
          >
            <Icon />
          </span>

          {/* The single most useful thing on this screen, and the reason the
              matching card is also first in the grid. */}
          <Show when={isForThisDevice()}>
            <span
              title={rt('astral.download.your_system_tip')}
              style={{
                'font-size': 'max(min(9.5px, 10px), calc(9.5px * var(--uadp-text-scale, 1)))',
                'font-weight': 'var(--font-weight-semibold)',
                'text-transform': 'uppercase',
                'letter-spacing': '0.08em',
                padding: '2px 7px',
                'border-radius': '999px',
                color: 'var(--uadp-a-ink)',
                border: '1px solid var(--uadp-a-edge)',
                'white-space': 'nowrap',
              }}
            >
              {rt('astral.download.your_system')}
            </span>
          </Show>
        </div>

        <span
          style={{
            'font-size': 'calc(13.5px * var(--uadp-text-scale, 1))',
            'font-weight': 'var(--font-weight-medium)',
            'line-height': '1.3',
            color: 'var(--text-primary)',
            'overflow-wrap': 'anywhere',
          }}
        >
          {name()}
        </span>

        {/* File type, architecture, version and date: what someone checks
            before downloading the wrong build. A card that dropped them to
            look tidy would be worse than the row it replaces. */}
        <div style={{ display: 'flex', 'align-items': 'center', gap: '6px', 'flex-wrap': 'wrap', 'min-width': '0' }}>
          <Show when={format()}>
            <Badge>{`.${format()}`}</Badge>
          </Show>
          <Show when={arch()}>
            <Badge>{arch()}</Badge>
          </Show>

          {/* The version exists only if the release manifest answered. */}
          <Show when={state().status === 'loading'}>
            <span title={rt('astral.download.resolving')} style={{ display: 'inline-flex', 'align-items': 'center' }}>
              <span class="uadp-astral-sr">{rt('astral.download.resolving')}</span>
              <span
                class="uadp-astral-anim-pulse"
                aria-hidden="true"
                style={{
                  display: 'inline-block',
                  width: '52px',
                  height: '11px',
                  'border-radius': '4px',
                  background: 'var(--surface-2)',
                }}
              />
            </span>
          </Show>
          <Show when={version()}>
            <span
              class="uadp-astral-num"
              title={rt('astral.download.version_tip')}
              style={{
                'font-family': MONO_STACK,
                'font-size': 'max(min(10.5px, 10px), calc(10.5px * var(--uadp-text-scale, 1)))',
                color: 'var(--uadp-a-ink)',
                'white-space': 'nowrap',
              }}
            >
              {version()}
            </span>
          </Show>
          <Show when={releaseDate()}>
            <span
              class="uadp-astral-num"
              style={{ 'font-family': MONO_STACK, 'font-size': 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)', 'white-space': 'nowrap' }}
            >
              {releaseDate()}
            </span>
          </Show>
        </div>

        {/* Resolution failed: the card stays and simply shows no version. The
            reason and the retry belong to the grid, not to five cards that
            share one manifest — see DownloadGrid in AstralSectionsView. A card
            that names no manifest at all is its own problem, so it says so. */}
        <Show when={state().status === 'error' && !ext().resolve?.manifest_url}>
          <span style={{ 'font-size': 'max(min(11px, 10px), calc(11px * var(--uadp-text-scale, 1)))', 'line-height': '1.5', color: 'var(--text-muted)' }}>
            {errorMessage()}
          </span>
        </Show>
      </div>

      <button
        type="button"
        class="uadp-astral-btn uadp-astral-btn-primary uadp-astral-dl-get"
        disabled={!openableUrl()}
        // A disabled control has to say why it is disabled, and the four
        // reasons are different: still resolving, the manifest never answered,
        // the release has no file for this platform — or the URL it named is
        // not a web address at all, which is a thing to SAY rather than a
        // button that quietly does nothing when pressed.
        title={
          openableUrl()
            ? rt('astral.download.get_tip', { name: name() })
            : refusal()
              ? externalRefusalTip(refusal()!, downloadUrl())
              : state().status === 'loading'
                ? rt('astral.download.resolving')
                : state().status === 'error'
                  ? errorMessage()
                  : rt('astral.download.unavailable_tip')
        }
        onClick={() => {
          const url = openableUrl();
          if (url) void openExternal(url);
        }}
      >
        <DownloadIcon size={13} />
        {rt('astral.download.get')}
      </button>

      {/* Unsigned build: the exact way past the OS warning, named but not
          spelled out until asked for. The label is the OS's own warning, so
          the collapsed line still says what the step is FOR — which is what
          makes copying it without opening it a reasonable thing to do. */}
      <Show when={hint()}>
        <div class="uadp-astral-dl-hint">
          <div class="uadp-astral-dl-hint-row">
            <button
              type="button"
              class="uadp-astral-dl-disclose"
              aria-expanded={hintOpen() ? 'true' : 'false'}
              aria-controls={hintId}
              title={hintOpen() ? rt('astral.download.hint_hide') : rt('astral.download.hint_show')}
              onClick={() => setHintOpen(!hintOpen())}
            >
              <ChevronDownIcon size={12} class="uadp-astral-dl-chevron" />
              <span
                style={{
                  'font-size': 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))',
                  'font-weight': 'var(--font-weight-semibold)',
                  'text-transform': 'uppercase',
                  'letter-spacing': '0.08em',
                  'overflow-wrap': 'anywhere',
                }}
              >
                {hintLabel()}
              </span>
            </button>
            <Show when={hintIsCommand()}>
              <button
                type="button"
                class="uadp-astral-btn uadp-astral-btn-icon"
                data-done={copied() ? 'true' : 'false'}
                title={copied() ? rt('astral.download.copied') : rt('astral.download.copy_command')}
                aria-label={copied() ? rt('astral.download.copied') : rt('astral.download.copy_command')}
                onClick={() => void copyHint()}
              >
                <Show when={copied()} fallback={<CopyIcon size={12} />}>
                  <CheckIcon size={12} />
                </Show>
              </button>
            </Show>
          </div>
          <Show when={hintOpen()}>
            <span
              id={hintId}
              style={{
                'font-family': hintIsCommand() ? MONO_STACK : 'inherit',
                'font-size': hintIsCommand() ? 'max(min(11px, 10px), calc(11px * var(--uadp-text-scale, 1)))' : 'max(min(11.5px, 10px), calc(11.5px * var(--uadp-text-scale, 1)))',
                'line-height': '1.55',
                color: 'var(--text-secondary)',
                'overflow-wrap': 'anywhere',
              }}
            >
              {hint()}
            </span>
          </Show>
        </div>
      </Show>
    </div>
  );
};
