import { createSignal, createMemo, onMount, Show, For } from "solid-js";

const FALLBACK_VERSION = "v0.1.0-alpha.1";
const MANIFEST_URL = "https://downloads.perseusoft.tech/astral-releases/latest.json";

type Os = "macos_arm" | "macos_intel" | "windows" | "linux_appimage" | "linux_deb" | "unknown";

interface Manifest {
  version: string;
  date?: string;
  notes?: string;
  base_url: string;
  assets: Record<string, string>;
}

interface Platform {
  key: Os;
  label: string;
  ext: string;
  fileSuffix: string;
}

const PLATFORMS: Platform[] = [
  { key: "macos_arm",     label: "macOS · Apple Silicon", ext: "DMG",      fileSuffix: "aarch64.dmg" },
  { key: "macos_intel",   label: "macOS · Intel",         ext: "DMG",      fileSuffix: "x86_64.dmg" },
  { key: "windows",       label: "Windows 10/11",         ext: "MSI",      fileSuffix: "windows.msi" },
  { key: "linux_appimage",label: "Linux · AppImage",      ext: "APPIMAGE", fileSuffix: "linux.AppImage" },
  { key: "linux_deb",     label: "Linux · Debian/Ubuntu", ext: "DEB",      fileSuffix: "linux.deb" },
];

function fallbackManifest(): Manifest {
  const v = FALLBACK_VERSION;
  const base = `https://downloads.perseusoft.tech/astral-releases/${v}`;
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

export default function Download() {
  const [manifest, setManifest] = createSignal<Manifest>(fallbackManifest());
  const [os, setOs] = createSignal<Os>("unknown");
  const [fetched, setFetched] = createSignal(false);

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

  const primary = createMemo<Platform | null>(() => {
    const detected = os();
    if (detected === "unknown") return null;
    return PLATFORMS.find((p) => p.key === detected) ?? null;
  });

  const others = createMemo<Platform[]>(() => {
    const p = primary();
    return PLATFORMS.filter((x) => x !== p);
  });

  const urlFor = (p: Platform): string => {
    const m = manifest();
    const file = m.assets[p.key] ?? `Astral_${m.version}_${p.fileSuffix}`;
    return `${m.base_url.replace(/\/$/, "")}/${file}`;
  };

  const formatDate = (iso?: string): string => {
    if (!iso) return "";
    try {
      const d = new Date(iso);
      return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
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
          >
            <svg xmlns="http://www.w3.org/2000/svg" class="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
            <span>Download for {p().label}</span>
            <span class="rounded-md bg-[#0a0a14]/15 px-2 py-0.5 text-xs font-mono">.{p().ext}</span>
          </a>
        )}
      </Show>

      {/* Fallback: no detection — show all platforms equally */}
      <Show when={!primary()}>
        <p class="text-sm text-gray-400">Pick your platform:</p>
      </Show>

      {/* Other platforms */}
      <div class="flex flex-wrap items-center justify-center gap-3">
        <For each={others()}>
          {(p) => (
            <a
              href={urlFor(p)}
              class="inline-flex items-center gap-2 rounded-xl border border-white/[0.08] bg-white/[0.03] px-5 py-2.5 text-sm font-medium text-gray-300 transition-all duration-200 hover:border-[#00C9DB]/35 hover:bg-[#00C9DB]/[0.06] hover:text-[#00C9DB]"
              download=""
            >
              <span>{p.label}</span>
              <span class="rounded bg-white/[0.04] px-1.5 py-0.5 text-[10px] font-mono text-gray-500">.{p.ext}</span>
            </a>
          )}
        </For>
      </div>

      {/* Version + date */}
      <div class="flex items-center gap-3 text-xs text-gray-500">
        <span class="font-mono">{manifest().version}</span>
        <Show when={manifest().date}>
          <span class="h-1 w-1 rounded-full bg-gray-700"></span>
          <span>Released {formatDate(manifest().date)}</span>
        </Show>
        <Show when={!fetched()}>
          <span class="h-1 w-1 rounded-full bg-gray-700"></span>
          <span class="italic text-gray-600">manifest not live yet</span>
        </Show>
      </div>
    </div>
  );
}
