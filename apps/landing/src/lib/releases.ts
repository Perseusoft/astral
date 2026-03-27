/** Fetches the latest Astral release from Cloudflare R2. */

const DOWNLOADS_BASE = "https://downloads.perseusoft.tech/astral-releases";

export interface PlatformDownload {
  name: string;
  url: string;
}

export interface ReleaseInfo {
  version: string;
  date: string;
  macosArm: PlatformDownload | null;
  macosIntel: PlatformDownload | null;
  windows: PlatformDownload | null;
  linuxAppImage: PlatformDownload | null;
  linuxDeb: PlatformDownload | null;
}

function buildDownload(
  baseUrl: string,
  filename: string | undefined
): PlatformDownload | null {
  if (!filename) return null;
  return {
    name: filename,
    url: `${baseUrl}/${filename}`,
  };
}

export async function getLatestRelease(): Promise<ReleaseInfo | null> {
  try {
    const res = await fetch(`${DOWNLOADS_BASE}/latest.json`);
    if (!res.ok) return null;

    const data = (await res.json()) as {
      version: string;
      date: string;
      base_url: string;
      assets: {
        macos_arm?: string;
        macos_intel?: string;
        windows?: string;
        linux_appimage?: string;
        linux_deb?: string;
      };
    };

    const baseUrl = data.base_url;

    return {
      version: data.version,
      date: new Date(data.date).toLocaleDateString("en-US", {
        year: "numeric",
        month: "long",
        day: "numeric",
      }),
      macosArm: buildDownload(baseUrl, data.assets.macos_arm),
      macosIntel: buildDownload(baseUrl, data.assets.macos_intel),
      windows: buildDownload(baseUrl, data.assets.windows),
      linuxAppImage: buildDownload(baseUrl, data.assets.linux_appimage),
      linuxDeb: buildDownload(baseUrl, data.assets.linux_deb),
    };
  } catch {
    return null;
  }
}
