/**
 * Every download the landing page offers, in one place.
 *
 * ## Where downloads are served from
 *
 * Not GitHub Releases. The release pipeline (`.github/workflows/release.yml`,
 * `RELEASE.md`, `infra/r2/README.md`) uploads to the `astral-storage` R2
 * bucket behind `downloads.astrallab.dev` (primary; `downloads.perseusoft.tech` is the same bucket,
 * kept for apps up to 0.2.11 that poll it, #154):
 *
 *   astral-releases/latest.json                 one manifest, read by this page
 *                                               AND by the in-app updater
 *   astral-releases/<version>/Astral_<version>_<suffix>
 *
 * So desktop items carry no fixed URL: `url` is that manifest and `assetKey`
 * names the entry of its `assets` map. `Download.tsx` fetches the manifest at
 * runtime and links to `${base_url}/${assets[assetKey]}`; the version is never
 * baked into this file.
 *
 * `astral-mcp` has no download of its own: the same workflow builds it as a
 * Tauri sidecar and ships it inside every installer
 * (`Astral.app/Contents/MacOS/astral-mcp`, beside `astral.exe`,
 * `/usr/bin/astral-mcp` in the .deb).
 *
 * `astral-test` follows the same scheme in its own folder of the same bucket
 * (release.yml job `upload-astral-test`, format in RELEASE.md and
 * `.github/astral-test-manifest.example.json`):
 *
 *   astral-test/latest.json                       its manifest (versions, sha256)
 *   astral-test/<version>/astral-test-<version>-<triple>.{tar.gz,zip}
 *   astral-test/latest/astral-test-<triple>.{tar.gz,zip}   same bytes, stable name
 *
 * Its rows link the stable name, so this page needs no fetch for them; the
 * manifest is where a reader gets the version and checksum. A row is
 * available only when its key is in ASTRAL_TEST_PUBLISHED, a build-time copy
 * of the manifest's `assets` keys: the tool rows are static HTML
 * (Download.astro), so they cannot read the manifest at runtime. `windows_x64`
 * is optional in the manifest (#34); if a release lacks it, leave it out of
 * the list and the Windows row stays "Coming soon".
 *
 * The VS Code extension and the Claude Code plugin are not published (no
 * workflow publishes them); their `url` is `null`.
 *
 * ## Rules
 *
 * - `available: true` only for what a visitor can actually download or install
 *   today. Checked 2026-11-14: the desktop manifest is live (v0.2.3) with its
 *   five installers and astral-test v0.2.3 is published for four targets;
 *   the extension and the plugin are not.
 * - `available: false` renders as a disabled "Coming soon" with no link, and the
 *   type forbids giving such an item a URL that would be clicked.
 * - Lightpanda is a third-party project (AGPL-3.0) that `astral-test` starts as a
 *   separate process if the user installed it. We link to its official
 *   repository and never host, bundle or download it.
 */

export const RELEASE_HOST = "https://downloads.astrallab.dev";

/** The single release manifest shared by the download page and the updater. */
export const DESKTOP_MANIFEST_URL = `${RELEASE_HOST}/astral-releases/latest.json`;

/**
 * The installer link on the page. `?src=web` tells the downloads Worker
 * (infra/downloads-counter, #124) this is a website download and not an in-app
 * update (`?src=update`, added to the manifest's `platforms` by the release
 * script). The query does not change which object is served.
 */
export function webInstallerUrl(baseUrl: string, file: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/${file.replace(/^\/+/, "")}?src=web`;
}

/** astral-test's own manifest (see `.github/astral-test-manifest.example.json`). */
export const ASTRAL_TEST_MANIFEST_URL = `${RELEASE_HOST}/astral-test/latest.json`;

/** Where the newest astral-test archives are copied under stable names. */
export const ASTRAL_TEST_LATEST_BASE = `${RELEASE_HOST}/astral-test/latest`;

/** Keys of `assets` in astral-test's `latest.json`. */
export type AstralTestAssetKey = "macos_arm" | "macos_intel" | "linux_x64" | "windows_x64";

// The keys of astral-test/latest.json `assets` (Windows is optional). Checked 2026-11-14: v0.2.3 lists all four.
export const ASTRAL_TEST_PUBLISHED: readonly AstralTestAssetKey[] = ["macos_arm", "macos_intel", "linux_x64", "windows_x64"];

/** Keys of `assets` in `latest.json` (see `.github/release-manifest.example.json`). */
export type ReleaseAssetKey =
  | "macos_arm"
  | "macos_intel"
  | "windows"
  | "linux_appimage"
  | "linux_deb";

export type DownloadGroup = "desktop" | "cli" | "mcp" | "editor" | "agent" | "engine";

export type DownloadPlatform =
  | "macos-arm64"
  | "macos-x64"
  | "windows-x64"
  | "linux-x64"
  | "vscode"
  | "claude-code"
  | "any";

interface DownloadBase {
  /** Stable id, also used as the DOM id suffix. */
  id: string;
  group: DownloadGroup;
  /** Visible name of the item. */
  label: string;
  platform: DownloadPlatform;
  /** One plain sentence shown under the label. */
  note: string;
  /** A command to copy instead of (or as well as) a link. */
  command?: string;
  /**
   * For astral-test: its release manifest and the `assets` key of this row.
   * The link itself is the stable-name copy, `${ASTRAL_TEST_LATEST_BASE}/${fileName}`.
   */
  manifest?: { url: string; assetKey: AstralTestAssetKey; fileName: string };
}

/** Something a visitor can download or open right now. */
export interface AvailableDownload extends DownloadBase {
  available: true;
  url: string;
  /** Set for desktop installers: `url` is the release manifest, see above. */
  assetKey?: ReleaseAssetKey;
  /** Short format tag shown on the button (".dmg", "repo"). */
  format: string;
  /** For desktop installers: the filename suffix used when the manifest has no entry. */
  fileSuffix?: string;
  /** Opens a third-party site rather than downloading from ours. */
  external?: boolean;
}

/** Listed so people know it is coming. Rendered disabled, never linked. */
export interface UpcomingDownload extends DownloadBase {
  available: false;
  url: null;
  assetKey?: ReleaseAssetKey;
  format?: string;
  fileSuffix?: string;
}

export type DownloadItem = AvailableDownload | UpcomingDownload;

/** One astral-test row: linked to its stable-name archive once published. */
function astralTest(
  id: string,
  label: string,
  platform: DownloadPlatform,
  assetKey: AstralTestAssetKey,
  fileName: string,
  note: string,
): DownloadItem {
  const base = {
    id,
    group: "cli" as const,
    label,
    platform,
    note,
    format: fileName.endsWith(".zip") ? "ZIP" : "TAR.GZ",
    manifest: { url: ASTRAL_TEST_MANIFEST_URL, assetKey, fileName },
  };
  return ASTRAL_TEST_PUBLISHED.includes(assetKey)
    ? { ...base, available: true, url: `${ASTRAL_TEST_LATEST_BASE}/${fileName}` }
    : { ...base, available: false, url: null };
}

export const DOWNLOADS: readonly DownloadItem[] = [
  // ── Astral desktop ───────────────────────────────────────────────────────
  // Live on R2 (v0.2.3 on 2026-11-14). Developer mode has an engine on every OS
  // (docs/Astral_Developer.md, platform matrix): verified on macOS and Linux,
  // implemented but not verified on Windows. The notes say so.
  {
    id: "desktop-macos-arm64",
    group: "desktop",
    label: "macOS · Apple Silicon",
    platform: "macos-arm64",
    available: true,
    url: DESKTOP_MANIFEST_URL,
    assetKey: "macos_arm",
    format: "DMG",
    fileSuffix: "aarch64.dmg",
    note: "Unsigned pre-alpha build.",
  },
  {
    id: "desktop-macos-x64",
    group: "desktop",
    label: "macOS · Intel",
    platform: "macos-x64",
    available: true,
    url: DESKTOP_MANIFEST_URL,
    assetKey: "macos_intel",
    format: "DMG",
    fileSuffix: "x86_64.dmg",
    note: "Unsigned pre-alpha build.",
  },
  {
    id: "desktop-windows-x64",
    group: "desktop",
    label: "Windows 10/11",
    platform: "windows-x64",
    available: true,
    url: DESKTOP_MANIFEST_URL,
    assetKey: "windows",
    format: "MSI",
    fileSuffix: "windows.msi",
    note: "Developer tools are implemented on Windows (WebView2) but not yet verified on a real machine.",
  },
  {
    id: "desktop-linux-appimage",
    group: "desktop",
    label: "Linux · AppImage",
    platform: "linux-x64",
    available: true,
    url: DESKTOP_MANIFEST_URL,
    assetKey: "linux_appimage",
    format: "APPIMAGE",
    fileSuffix: "linux.AppImage",
    note: "Developer tools need WebKitGTK 2.40 or later; verified on X11, Wayland not verified.",
  },
  {
    id: "desktop-linux-deb",
    group: "desktop",
    label: "Linux · Debian/Ubuntu",
    platform: "linux-x64",
    available: true,
    url: DESKTOP_MANIFEST_URL,
    assetKey: "linux_deb",
    format: "DEB",
    fileSuffix: "linux.deb",
    note: "Developer tools need WebKitGTK 2.40 or later; verified on X11, Wayland not verified.",
  },

  // ── astral-test (headless runner, crates/astral-test) ────────────────────
  // Each row unavailable until its key is in ASTRAL_TEST_PUBLISHED (see above).
  astralTest(
    "astral-test-macos-arm64",
    "astral-test · macOS Apple Silicon",
    "macos-arm64",
    "macos_arm",
    "astral-test-aarch64-apple-darwin.tar.gz",
    "Single binary. Uses a Chrome, Chromium or Edge you already have.",
  ),
  astralTest(
    "astral-test-macos-x64",
    "astral-test · macOS Intel",
    "macos-x64",
    "macos_intel",
    "astral-test-x86_64-apple-darwin.tar.gz",
    "Single binary. Uses a Chrome, Chromium or Edge you already have.",
  ),
  astralTest(
    "astral-test-linux-x64",
    "astral-test · Linux x64",
    "linux-x64",
    "linux_x64",
    "astral-test-x86_64-unknown-linux-gnu.tar.gz",
    "For CI runners such as GitHub Actions ubuntu-latest, which ship Chrome.",
  ),
  astralTest(
    "astral-test-windows-x64",
    "astral-test · Windows x64",
    "windows-x64",
    "windows_x64",
    "astral-test-x86_64-pc-windows-msvc.zip",
    "Single binary. Uses a Chrome, Chromium or Edge you already have.",
  ),

  // ── astral-mcp (stdio bridge, crates/astral-mcp) ─────────────────────────
  {
    id: "astral-mcp",
    group: "mcp",
    label: "astral-mcp",
    platform: "any",
    available: false,
    url: null,
    note: "No separate download: it ships inside every Astral desktop installer.",
  },

  // ── Editors (integrations/vscode, publisher perseusoft) ──────────────────
  {
    id: "vscode-marketplace",
    group: "editor",
    label: "VS Code extension · Visual Studio Marketplace",
    platform: "vscode",
    available: false,
    url: null,
    note: "Astral Tests (perseusoft.astral-tests) for VS Code.",
  },
  {
    id: "vscode-open-vsx",
    group: "editor",
    label: "VS Code extension · Open VSX",
    platform: "vscode",
    available: false,
    url: null,
    note: "The same extension for Cursor, Windsurf, Antigravity and VSCodium.",
  },

  // ── Agents (integrations/claude-code, marketplace at the repo root) ──────
  {
    id: "claude-code-plugin",
    group: "agent",
    label: "Claude Code plugin",
    platform: "claude-code",
    available: false,
    url: null,
    command: "/plugin marketplace add Perseusoft/astral\n/plugin install astral@astral",
    // The command needs the marketplace repository to be public, which it is
    // not yet: both landing sections label it as what to run once published.
    note: "The astral-testing skill: when to use Astral and how to save, run and read tests.",
  },

  // ── Optional engine (third party) ────────────────────────────────────────
  {
    id: "lightpanda",
    group: "engine",
    label: "Lightpanda (optional engine)",
    platform: "any",
    available: true,
    url: "https://github.com/lightpanda-io/browser",
    format: "repo",
    external: true,
    note: "Experimental lite engine for astral-test: DOM and JavaScript without rendering. AGPL-3.0, installed by you; Astral never bundles or downloads it.",
  },
];

export const desktopDownloads = (): DownloadItem[] =>
  DOWNLOADS.filter((d) => d.group === "desktop");

export const toolDownloads = (): DownloadItem[] =>
  DOWNLOADS.filter((d) => d.group !== "desktop");

export const GROUP_LABELS: Record<DownloadGroup, string> = {
  desktop: "Astral desktop",
  cli: "astral-test · CI runner",
  mcp: "MCP bridge",
  editor: "Editor extension",
  agent: "Agent plugin",
  engine: "Optional engine",
};
