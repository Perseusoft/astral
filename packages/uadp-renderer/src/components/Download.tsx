import { Component, Show, createMemo, createSignal } from 'solid-js';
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
import { CheckIcon, CopyIcon, DownloadIcon, astralIcon } from './AstralIcons';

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

/**
 * Renderer for `uadp:download` — one installer row.
 *
 * The manifest is explicit, and it is the interesting part of this component:
 * "Do NOT print a version or file URL from the object — resolve both from
 * ext.astral.resolve (fetch manifest_url, read version, then base_url + '/' +
 * assets[asset_key])."
 *
 * So the object has no version to print and this component has no default to
 * fall back on. Either the release manifest answers and the row shows that
 * version, or it does not and the row shows no version at all — never a
 * remembered one. A stale version is the specific failure the data shape was
 * designed to make impossible, and inventing one here would hand it back.
 *
 * Every build is unsigned, so `ext.astral.install_hint` rides under the row with
 * the OS warning it defuses.
 */
export const DownloadComponent: Component<AstralComponentProps> = (props) => {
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
        'font-size': '10px',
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

  return (
    <div
      class="uadp-astral uadp-astral-row"
      data-uadp-type="uadp:download"
      data-yours={isForThisDevice() ? 'true' : 'false'}
      style={vars()}
    >
      <div style={{ display: 'flex', 'align-items': 'center', gap: '10px', 'flex-wrap': 'wrap', 'min-width': '0' }}>
        <div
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
        </div>

        <div style={{ display: 'flex', 'flex-direction': 'column', gap: '3px', flex: '1 1 180px', 'min-width': '0' }}>
          <div style={{ display: 'flex', 'align-items': 'center', gap: '7px', 'flex-wrap': 'wrap', 'min-width': '0' }}>
            <span
              style={{
                'font-size': '13px',
                'font-weight': 'var(--font-weight-medium)',
                color: 'var(--text-primary)',
                'overflow-wrap': 'anywhere',
              }}
            >
              {name()}
            </span>
            <Show when={isForThisDevice()}>
              <span
                title={rt('astral.download.your_system_tip')}
                style={{
                  'font-size': '9.5px',
                  'font-weight': 'var(--font-weight-semibold)',
                  'text-transform': 'uppercase',
                  'letter-spacing': '0.08em',
                  padding: '1.5px 6px',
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
                  'font-size': '10.5px',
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
                style={{ 'font-family': MONO_STACK, 'font-size': '10px', color: 'var(--text-muted)', 'white-space': 'nowrap' }}
              >
                {releaseDate()}
              </span>
            </Show>
          </div>
        </div>

        <button
          type="button"
          class="uadp-astral-btn uadp-astral-btn-primary"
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
      </div>

      {/* Resolution failed: the row stays and simply shows no version. The
          reason and the retry belong to the list, not to five rows that share
          one manifest — see DownloadList in AstralSectionsView. A row that
          names no manifest at all is its own problem, so it says so here. */}
      <Show when={state().status === 'error' && !ext().resolve?.manifest_url}>
        <span style={{ 'font-size': '11px', 'line-height': '1.5', color: 'var(--text-muted)' }}>
          {errorMessage()}
        </span>
      </Show>

      {/* Unsigned build: the exact way past the OS warning. Divided from the row
          by a rule rather than boxed inside it — a panel holding a card holding
          a card is one container too many. */}
      <Show when={hint()}>
        <div
          style={{
            display: 'flex',
            'align-items': 'flex-start',
            gap: '8px',
            'padding-top': '8px',
            'border-top': '1px solid var(--border-subtle)',
            'min-width': '0',
          }}
        >
          <div style={{ display: 'flex', 'flex-direction': 'column', gap: '3px', flex: '1', 'min-width': '0' }}>
            <span
              style={{
                'font-size': '10px',
                'font-weight': 'var(--font-weight-semibold)',
                'text-transform': 'uppercase',
                'letter-spacing': '0.08em',
                color: 'var(--text-muted)',
              }}
            >
              {hintLabel()}
            </span>
            <span
              style={{
                'font-family': hintIsCommand() ? MONO_STACK : 'inherit',
                'font-size': hintIsCommand() ? '11px' : '11.5px',
                'line-height': '1.55',
                color: 'var(--text-secondary)',
                'overflow-wrap': 'anywhere',
              }}
            >
              {hint()}
            </span>
          </div>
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
      </Show>
    </div>
  );
};
