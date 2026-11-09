/**
 * Every download the landing page offers, in one place.
 *
 * ## Where downloads are served from
 *
 * Not GitHub Releases. The release pipeline (`.github/workflows/release.yml`,
 * `RELEASE.md`, `infra/r2/README.md`) uploads to the `astral-storage` R2
 * bucket behind `downloads.perseusoft.tech`:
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
 * `astral-test`, the VS Code extension and the Claude Code plugin have no
 * publishing pipeline yet. When `astral-test` gets one, it should follow the
 * desktop scheme above (its own folder in the same bucket, plus a manifest)
 * rather than introduce a second host. Until then their `url` is `null`.
 *
 * ## Rules
 *
 * - `available: true` only for what a visitor can actually download or install
 *   today. Checked 2026-11-09: the desktop manifest is live (v0.1.10) and its
 *   five installers answer 200; nothing else listed here is published.
 * - `available: false` renders as a disabled "Coming soon" with no link, and the
 *   type forbids giving such an item a URL that would be clicked.
 * - Lightpanda is a third-party project (AGPL-3.0) that `astral-test` starts as a
 *   separate process if the user installed it. We link to its official
 *   repository and never host, bundle or download it.
 */

export const RELEASE_HOST = "https://downloads.perseusoft.tech";

/** The single release manifest shared by the download page and the updater. */
export const DESKTOP_MANIFEST_URL = `${RELEASE_HOST}/astral-releases/latest.json`;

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

export const DOWNLOADS: readonly DownloadItem[] = [
  // ── Astral desktop ───────────────────────────────────────────────────────
  // Live on R2 (v0.1.10 on 2026-11-09). The developer tools on this page are
  // macOS first: Windows support (WebView2 over CDP) is in progress and Linux
  // has no page engine for them yet, so the notes say so.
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
    note: "Agent and test tools are coming to Windows: WebView2 support is in progress.",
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
    note: "Agent and test tools are not available on Linux yet.",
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
    note: "Agent and test tools are not available on Linux yet.",
  },

  // ── astral-test (headless runner, crates/astral-test) ────────────────────
  {
    id: "astral-test-macos-arm64",
    group: "cli",
    label: "astral-test · macOS Apple Silicon",
    platform: "macos-arm64",
    available: false,
    url: null,
    note: "Single binary. Uses a Chrome, Chromium or Edge you already have.",
  },
  {
    id: "astral-test-macos-x64",
    group: "cli",
    label: "astral-test · macOS Intel",
    platform: "macos-x64",
    available: false,
    url: null,
    note: "Single binary. Uses a Chrome, Chromium or Edge you already have.",
  },
  {
    id: "astral-test-linux-x64",
    group: "cli",
    label: "astral-test · Linux x64",
    platform: "linux-x64",
    available: false,
    url: null,
    note: "For CI runners such as GitHub Actions ubuntu-latest, which ship Chrome.",
  },
  {
    id: "astral-test-windows-x64",
    group: "cli",
    label: "astral-test · Windows x64",
    platform: "windows-x64",
    available: false,
    url: null,
    note: "Single binary. Uses a Chrome, Chromium or Edge you already have.",
  },

  // ── astral-mcp (stdio bridge, crates/astral-mcp) ─────────────────────────
  {
    id: "astral-mcp",
    group: "mcp",
    label: "astral-mcp",
    platform: "any",
    available: false,
    url: null,
    note: "No separate download: it ships inside the Astral desktop installer, starting with the release that brings the MCP server.",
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
