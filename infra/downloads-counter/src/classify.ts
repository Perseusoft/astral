/**
 * Decides whether a request/response pair is a download, and which one.
 * Pure: no I/O, and nothing here returns or stores an IP, a user agent or any
 * identifier. The User-Agent is read only to tell the updater's check apart
 * from the landing page's fetch of latest.json.
 */

export const RELEASES_PREFIX = "/astral-releases/";

export type Kind = "download" | "update" | "check" | "manifest";

export type Platform =
  | "macos-arm64"
  | "macos-x64"
  | "windows-msi"
  | "windows-nsis"
  | "linux-appimage"
  | "linux-deb"
  | "unknown"
  | "-";

export interface CountEvent {
  kind: Kind;
  platform: Platform;
  version: string;
}

/** tauri-plugin-updater sets `tauri-plugin-updater/<version>` (CARGO_PKG_NAME/VERSION). */
export function looksLikeTauriUpdater(userAgent: string | null): boolean {
  return (userAgent ?? "").toLowerCase().includes("tauri-plugin-updater");
}

export function platformFromFile(file: string): Platform {
  const f = file.toLowerCase();
  if (f.endsWith(".msi")) return "windows-msi";
  if (f.endsWith(".exe")) return "windows-nsis";
  if (f.endsWith(".appimage")) return "linux-appimage";
  if (f.endsWith(".deb")) return "linux-deb";
  if (f.endsWith(".dmg") || f.endsWith(".app.tar.gz")) {
    if (f.includes("aarch64") || f.includes("arm64")) return "macos-arm64";
    if (f.includes("x86_64") || f.includes("x64")) return "macos-x64";
  }
  return "unknown";
}

/** True for `bytes=0-...` (and `bytes=0-`): the first chunk of a ranged download. */
export function rangeStartsAtZero(range: string | null): boolean {
  if (!range) return false;
  const m = /^\s*bytes\s*=\s*(\d*)\s*-/i.exec(range);
  return m !== null && m[1] !== "" && Number(m[1]) === 0;
}

export function isCountableResponse(method: string, status: number, range: string | null): boolean {
  if (method !== "GET") return false;
  if (status === 200) return true;
  return status === 206 && rangeStartsAtZero(range);
}

export function classify(request: Request, response: Response): CountEvent | null {
  if (!isCountableResponse(request.method, response.status, request.headers.get("range"))) {
    return null;
  }
  const url = new URL(request.url);
  if (!url.pathname.startsWith(RELEASES_PREFIX)) return null;
  const parts = url.pathname.slice(RELEASES_PREFIX.length).split("/").filter(Boolean);

  if (parts.length === 1 && parts[0] === "latest.json") {
    const kind = looksLikeTauriUpdater(request.headers.get("user-agent")) ? "check" : "manifest";
    return { kind, platform: "-", version: "-" };
  }

  if (parts.length !== 2 || !/^v\d/.test(parts[0])) return null;
  const file = parts[1];
  if (/\.(sig|json)$/i.test(file)) return null;

  const kind = url.searchParams.get("src") === "update" ? "update" : "download";
  return { kind, platform: platformFromFile(file), version: parts[0] };
}
