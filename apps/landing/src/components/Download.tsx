import { createSignal, createMemo, onCleanup, onMount, Show, For } from "solid-js";
import {
  createDownloadClickHandler,
  type AssetSource,
  type DownloadClick,
  type LinkLocation,
} from "../lib/download-analytics";
import {
  DESKTOP_MANIFEST_URL,
  RELEASE_HOST,
  desktopDownloads,
  webInstallerUrl,
  type ReleaseAssetKey,
} from "../data/downloads";
import type { SiteStrings } from "../i18n/site";
import { fmt } from "../i18n/locales";

type DownloadStrings = SiteStrings["downloads"];

const FALLBACK_VERSION = "v0.2.1";
const MANIFEST_URL = DESKTOP_MANIFEST_URL;

type Os = ReleaseAssetKey | "unknown";

interface Manifest {
  version: string;
  date?: string;
  notes?: string;
  base_url: string;
  assets: Record<string, string>;
}

interface Platform {
  /** Id in `src/data/downloads.ts`, the key of its localized texts. */
  id: string;
  key: ReleaseAssetKey;
  label: string;
  ext: string;
  fileSuffix: string;
  /** From `src/data/downloads.ts`: false renders a disabled "Coming soon" chip. */
  available: boolean;
  /** Shown under the chips, e.g. which developer tools the platform lacks. */
  note: string;
}

/**
 * The desktop rows of `src/data/downloads.ts`, the one list of downloads on
 * this site. Order there is order here.
 */
const PLATFORMS: Platform[] = desktopDownloads().flatMap((d) =>
  d.assetKey
    ? [
        {
          id: d.id,
          key: d.assetKey,
          label: d.label,
          ext: d.format ?? "",
          fileSuffix: d.fileSuffix ?? "",
          available: d.available,
          note: d.note,
        },
      ]
    : [],
);

/**
 * What the OS does the first time you open each build, and the exact command
 * that gets past it. Same data UADP already carries per download object
 * (`ext.astral.install_hint` in public/uadp/v1/downloads.json): the agentic
 * surface shows the hint on the download card, so the HTML page shows it on
 * the download button instead of only in a block below the fold.
 *
 * Commands are verbatim — never paraphrase them. The two macOS remedies are
 * NOT interchangeable: `xattr -d ...dmg` is the preventive one for someone
 * who has just downloaded and not opened anything yet (the step a reader of
 * this note is actually at), `sudo xattr -cr /Applications/Astral.app` is the
 * repair for someone already stuck on "cannot be verified".
 */
interface InstallNote {
  /** What the OS will do, stated plainly. */
  headline: string;
  /** Label above the command, naming when to run it. */
  commandLabel?: string;
  /** Exact command, copyable. */
  command?: string;
  /** Click path, for platforms where the fix is not a command. */
  clickPath?: string;
  /** The other remedy, for the reader who is one step further along. */
  secondary?: { text: string; command: string };
}

// Commands are verbatim and never translated; the sentences around them come from the catalog.
const MACOS_COMMAND = "xattr -d com.apple.quarantine ~/Downloads/Astral_*.dmg";
const MACOS_REPAIR_COMMAND = "sudo xattr -cr /Applications/Astral.app";

function installNotes(ui: DownloadStrings["island"]): Record<Os, InstallNote> {
  // Both Macs get the same note: Gatekeeper does not care about the arch.
  const macos: InstallNote = {
    headline: ui.notes.macos.headline,
    commandLabel: ui.notes.macos.commandLabel,
    command: MACOS_COMMAND,
    secondary: { text: ui.notes.macos.secondary, command: MACOS_REPAIR_COMMAND },
  };
  return {
    macos_arm: macos,
    macos_intel: macos,
    windows: {
      headline: ui.notes.windows.headline,
      commandLabel: ui.notes.windows.commandLabel,
      clickPath: ui.notes.windows.clickPath,
    },
    linux_appimage: {
      headline: ui.notes.linuxAppimage.headline,
      commandLabel: ui.notes.linuxAppimage.commandLabel,
      command: "chmod +x Astral_*.AppImage && ./Astral_*.AppImage",
    },
    linux_deb: {
      headline: ui.notes.linuxDeb.headline,
      commandLabel: ui.notes.linuxDeb.commandLabel,
      command: "sudo dpkg -i Astral_*.deb",
    },
    // Detection failed, so there is no primary button and every platform is a
    // chip below this note. Point at one and the note becomes that platform's.
    unknown: { headline: ui.notes.unknown.headline },
  };
}

function fallbackManifest(): Manifest {
  const v = FALLBACK_VERSION;
  const base = `${RELEASE_HOST}/astral-releases/${v}`;
  return {
    version: v,
    base_url: base,
    assets: {
      macos_arm:      `Astral_${v}_aarch64.dmg`,
      macos_intel:    `Astral_${v}_x86_64.dmg`,
      windows:        `Astral_${v}_windows.msi`,
      linux_appimage: `Astral_${v}_linux.AppImage`,
      linux_deb:      `Astral_${v}_linux.deb`,
    },
  };
}

// `navigator.platform` reports "MacIntel" on BOTH Intel and Apple Silicon
// Macs (browser spoofs it for compat). Same with the UA string. So we can't
// tell them apart synchronously. Modern Chromium exposes the real arch via
// `navigator.userAgentData.getHighEntropyValues(['architecture'])`.
type UserAgentDataLike = {
  getHighEntropyValues?: (hints: string[]) => Promise<{ architecture?: string }>;
};

function detectOsSync(): Os {
  if (typeof navigator === "undefined") return "unknown";
  const ua = navigator.userAgent;
  const platform = (navigator.platform || "") + " " + ua;
  if (/Mac/i.test(platform)) {
    // Default to Apple Silicon — every Mac sold since Nov 2020 is arm.
    // The async refinement below corrects to macos_intel when needed.
    return "macos_arm";
  }
  if (/Win/i.test(platform)) return "windows";
  if (/Linux|X11/i.test(platform)) return "linux_appimage";
  return "unknown";
}

async function refineMacArchitecture(current: Os): Promise<Os> {
  if (current !== "macos_arm" && current !== "macos_intel") return current;
  const uaData = (navigator as unknown as { userAgentData?: UserAgentDataLike })
    .userAgentData;
  if (!uaData?.getHighEntropyValues) return current;
  try {
    const hints = await uaData.getHighEntropyValues(["architecture"]);
    if (hints.architecture === "x86") return "macos_intel";
    if (hints.architecture === "arm") return "macos_arm";
  } catch {
    // Ignore; keep current default.
  }
  return current;
}

/**
 * The whole point of this note is a command somebody has to run, so it must be
 * one tap away from the clipboard. `navigator.clipboard` is unavailable on
 * insecure origins and in old Safari; the textarea path keeps those working.
 */
function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
  return new Promise((resolve, reject) => {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      resolve();
    } catch (err) {
      reject(err);
    }
  });
}

function CommandLine(props: { command: string; compact?: boolean; ui: DownloadStrings["island"] }) {
  const [copied, setCopied] = createSignal(false);
  let timer: ReturnType<typeof setTimeout> | undefined;

  const copy = () => {
    copyText(props.command)
      .then(() => {
        setCopied(true);
        clearTimeout(timer);
        timer = setTimeout(() => setCopied(false), 2000);
      })
      .catch(() => {
        // Clipboard denied — the command is on screen and selectable anyway.
      });
  };

  onCleanup(() => clearTimeout(timer));

  return (
    <div
      class="flex items-stretch gap-2 rounded-lg border border-white/[0.07] bg-[#0a0a14]/80"
      classList={{ "mt-1.5": props.compact, "mt-2": !props.compact }}
    >
      <code
        class="flex-1 min-w-0 overflow-x-auto px-3 py-2 font-mono text-[#00C9DB] break-words whitespace-pre-wrap sm:whitespace-pre sm:break-normal [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        classList={{ "text-[11px]": props.compact, "text-xs": !props.compact }}
      >
        {props.command}
      </code>
      <button
        type="button"
        onClick={copy}
        class="flex flex-shrink-0 items-center gap-1.5 rounded-e-lg border-s border-white/[0.07] px-3 text-[11px] font-medium text-gray-400 transition-colors hover:bg-white/[0.04] hover:text-[#00C9DB] focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#00C9DB]"
        aria-label={copied() ? props.ui.commandCopied : fmt(props.ui.copyCommand, { command: props.command })}
      >
        <Show
          when={copied()}
          fallback={
            <svg xmlns="http://www.w3.org/2000/svg" class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
            </svg>
          }
        >
          <svg xmlns="http://www.w3.org/2000/svg" class="h-3.5 w-3.5 text-[#00C9DB]" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="20 6 9 17 4 12" />
          </svg>
        </Show>
        <span class="hidden sm:inline">{copied() ? props.ui.copied : props.ui.copy}</span>
      </button>
    </div>
  );
}

export default function Download(props: { strings: DownloadStrings; lang: string }) {
  const ui = () => props.strings.island;
  const labelOf = (p: Platform) => props.strings.items[p.id]?.label ?? p.label;
  const noteOf = (p: Platform) => props.strings.items[p.id]?.note ?? p.note;
  const installNote = createMemo(() => installNotes(ui()));
  const [manifest, setManifest] = createSignal<Manifest>(fallbackManifest());
  const [os, setOs] = createSignal<Os>("unknown");
  const [fetched, setFetched] = createSignal(false);
  // Which platform the install note is talking about. Defaults to the detected
  // one; pointing at or tabbing to another platform swaps the note to it, so
  // nobody has to say what their OS is twice.
  const [previewed, setPreviewed] = createSignal<Os | null>(null);

  onMount(() => {
    const initial = detectOsSync();
    setOs(initial);
    // Refine macOS arch via userAgentData when available (Chromium).
    refineMacArchitecture(initial).then((refined) => {
      if (refined !== initial) setOs(refined);
    });
    fetch(MANIFEST_URL, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((m: Manifest) => {
        setManifest(m);
        setFetched(true);
      })
      .catch(() => {
        // Keep fallback; manifest may not be live yet (pre first release).
      });
  });

  // A platform marked unavailable in the data file never gets the big button:
  // it would be a link to nothing.
  const primary = createMemo<Platform | null>(() => {
    const detected = os();
    if (detected === "unknown") return null;
    return PLATFORMS.find((p) => p.key === detected && p.available) ?? null;
  });

  const others = createMemo<Platform[]>(() => {
    const p = primary();
    return PLATFORMS.filter((x) => x !== p);
  });

  /** Platform notes that say more than "unsigned", grouped so Linux appears once. */
  const platformNotes = createMemo<{ label: string; note: string }[]>(() => {
    // Grouped and filtered by the English text of the data file; shown in the page's language.
    const byNote = new Map<string, { labels: string[]; shown: string }>();
    for (const p of PLATFORMS) {
      if (/^Unsigned pre-alpha build\.$/.test(p.note)) continue;
      const family = p.label.split(" · ")[0].replace(" 10/11", "");
      const entry = byNote.get(p.note) ?? { labels: [], shown: noteOf(p) };
      if (!entry.labels.includes(family)) entry.labels.push(family);
      byNote.set(p.note, entry);
    }
    return [...byNote.values()].map(({ labels, shown }) => ({ label: labels.join(", "), note: shown }));
  });

  const noteOs = createMemo<Os>(() => previewed() ?? os());
  const note = createMemo<InstallNote>(() => installNote()[noteOs()]);
  const noteLabel = createMemo<string>(() => {
    const p = PLATFORMS.find((x) => x.key === noteOs());
    return p ? labelOf(p) : ui().everyPlatform;
  });

  /**
   * The filename to serve, plus where it came from. The provenance is reported
   * to analytics: a manifest that is live but missing an asset key is a real
   * failure mode (the URL is then a guess), and it is indistinguishable from a
   * healthy download unless the event says so.
   */
  const assetFor = (p: Platform): { file: string; source: AssetSource } => {
    const m = manifest();
    const listed = m.assets[p.key];
    if (listed) return { file: listed, source: "manifest" };
    return { file: `Astral_${m.version}_${p.fileSuffix}`, source: "derived" };
  };

  const urlFor = (p: Platform): string => {
    const m = manifest();
    return webInstallerUrl(m.base_url, assetFor(p).file);
  };

  /** Read at click time, not bind time: the manifest arrives asynchronously. */
  const downloadDetail = (p: Platform, linkLocation: LinkLocation): DownloadClick => {
    const m = manifest();
    const asset = assetFor(p);
    return {
      platform: p.key,
      platformLabel: p.label,
      version: m.version,
      // `fetched()` is only set after latest.json parses. Until then the
      // version on screen — and in the URL — is the hardcoded fallback.
      versionSource: fetched() ? "manifest" : "fallback",
      assetSource: asset.source,
      fileName: asset.file,
      linkLocation,
    };
  };

  /**
   * `onClick` for a download link. Takes no event, so it cannot cancel or delay
   * the navigation; see `createDownloadClickHandler` for the guarantees and the
   * test that holds them.
   *
   * `platform` is an accessor, not a value, and that is load-bearing. Solid does
   * not wrap event-handler expressions in an effect the way it does attributes,
   * so this call runs once at bind time. Passing `p()` from the primary button
   * would freeze the platform detected synchronously — and the async
   * `refineMacArchitecture` step can still change it from `macos_arm` to
   * `macos_intel` afterwards, which would silently report the wrong build.
   */
  const reportDownload = (
    platform: () => Platform,
    linkLocation: LinkLocation,
  ): (() => void) =>
    createDownloadClickHandler(() => downloadDetail(platform(), linkLocation));

  const formatDate = (iso?: string): string => {
    if (!iso) return "";
    try {
      const d = new Date(iso);
      return d.toLocaleDateString(props.lang, { year: "numeric", month: "short", day: "numeric" });
    } catch {
      return "";
    }
  };

  return (
    <div class="flex flex-col items-center gap-8">
      {/* Primary CTA: detected OS */}
      <Show when={primary()}>
        {(p) => (
          <a
            href={urlFor(p())}
            class="group inline-flex items-center gap-3 rounded-2xl bg-gradient-to-r from-[#FF7A3D] to-[#FFB84D] px-10 py-5 text-lg font-bold text-[#0a0a14] shadow-2xl shadow-[#FF7A3D]/40 transition-all duration-300 hover:shadow-[#FF7A3D]/60 hover:scale-[1.03] hover:-translate-y-0.5"
            download=""
            onClick={reportDownload(p, "primary_button")}
            onPointerEnter={() => setPreviewed(null)}
            onFocusIn={() => setPreviewed(null)}
          >
            <svg xmlns="http://www.w3.org/2000/svg" class="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
            <span>{fmt(ui().downloadFor, { label: labelOf(p()) })}</span>
            <span class="rounded-md bg-[#0a0a14]/15 px-2 py-0.5 text-xs font-mono">.{p().ext}</span>
          </a>
        )}
      </Show>

      {/* Fallback: no detection — show all platforms equally */}
      <Show when={!primary()}>
        <p class="text-sm text-gray-400">{ui().pickPlatform}</p>
      </Show>

      {/* First-open note. Lives between the big button and the platform chips
          on purpose: the thing it warns about happens one click from here, and
          it used to sit 56px below that click. */}
      {/* The min-height is the tallest note (macOS, which carries two
          commands). Without it, pointing at a chip would resize this box and
          slide the chips out from under the cursor. Desktop only: there is no
          hover on touch, so narrow viewports reserve nothing. */}
      <div class="w-full max-w-xl sm:min-h-[272px]">
        <div
          class="rounded-xl border border-[#FFB84D]/15 bg-[#FFB84D]/[0.025] px-4 py-3.5 sm:px-5 sm:py-4"
          aria-live="polite"
        >
          <div class="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-[#FFB84D]/90">
            <svg xmlns="http://www.w3.org/2000/svg" class="h-3.5 w-3.5 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="16" x2="12" y2="12" />
              <line x1="12" y1="8" x2="12.01" y2="8" />
            </svg>
            <span>{fmt(ui().firstOpenOn, { label: noteLabel() })}</span>
          </div>

          <p class="mt-2 text-[13px] leading-relaxed text-gray-400">{note().headline}</p>

          <Show when={note().commandLabel}>
            {(label) => (
              <p class="mt-3 text-[11px] font-medium uppercase tracking-wider text-gray-500">
                {label()}
              </p>
            )}
          </Show>
          <Show when={note().command}>{(cmd) => <CommandLine command={cmd()} ui={ui()} />}</Show>
          <Show when={note().clickPath}>
            {(path) => (
              <p class="mt-2 rounded-lg border border-white/[0.07] bg-[#0a0a14]/80 px-3 py-2 text-xs font-medium text-gray-200">
                {path()}
              </p>
            )}
          </Show>

          <Show when={note().secondary}>
            {(sec) => (
              <div class="mt-3">
                <p class="text-[11px] font-medium uppercase tracking-wider text-gray-500">
                  {sec().text}
                </p>
                <CommandLine command={sec().command} compact ui={ui()} />
              </div>
            )}
          </Show>

          <a
            href="#install-notes"
            class="mt-3 inline-block text-[11px] font-medium text-gray-500 underline decoration-dotted underline-offset-2 transition-colors hover:text-[#FFB84D]"
          >
            {ui().whyUnsigned}
          </a>
        </div>
      </div>

      {/* Other platforms */}
      <div
        class="flex flex-wrap items-center justify-center gap-3"
        onPointerLeave={() => setPreviewed(null)}
        onFocusOut={() => setPreviewed(null)}
      >
        <For each={others()}>
          {(p) => (
            <Show
              when={p.available}
              fallback={
                <span
                  class="inline-flex cursor-not-allowed items-center gap-2 rounded-xl border border-dashed border-white/[0.08] px-5 py-2.5 text-sm font-medium text-gray-500"
                  aria-disabled="true"
                >
                  <span>{labelOf(p)}</span>
                  <span class="rounded bg-white/[0.04] px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-gray-500">
                    {ui().comingSoon}
                  </span>
                </span>
              }
            >
            <a
              href={urlFor(p)}
              class="inline-flex items-center gap-2 rounded-xl border border-white/[0.08] bg-white/[0.03] px-5 py-2.5 text-sm font-medium text-gray-300 transition-all duration-200 hover:border-[#00C9DB]/35 hover:bg-[#00C9DB]/[0.06] hover:text-[#00C9DB]"
              download=""
              onClick={reportDownload(() => p, "platform_list")}
              onPointerEnter={() => setPreviewed(p.key)}
              onFocusIn={() => setPreviewed(p.key)}
            >
              <span>{labelOf(p)}</span>
              <span class="rounded bg-white/[0.04] px-1.5 py-0.5 text-[10px] font-mono text-gray-500">.{p.ext}</span>
            </a>
            </Show>
          )}
        </For>
      </div>

      {/* What each platform gets today. Same text as src/data/downloads.ts. */}
      <ul class="w-full max-w-xl space-y-1 text-center text-xs leading-relaxed text-gray-500" role="list">
        <For each={platformNotes()}>
          {(n) => (
            <li>
              <span class="font-medium text-gray-400">{n.label}:</span> {n.note}
            </li>
          )}
        </For>
      </ul>

      {/* Version + date */}
      <div class="flex items-center gap-3 text-xs text-gray-500">
        <span class="font-mono">{manifest().version}</span>
        <Show when={manifest().date}>
          <span class="h-1 w-1 rounded-full bg-gray-700"></span>
          <span>{fmt(ui().released, { date: formatDate(manifest().date) })}</span>
        </Show>
        <Show when={!fetched()}>
          <span class="h-1 w-1 rounded-full bg-gray-700"></span>
          <span class="italic text-gray-600">{ui().manifestNotLive}</span>
        </Show>
      </div>
    </div>
  );
}
