import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DOWNLOAD_EVENT_NAME,
  buildDownloadEventParams,
  createDownloadClickHandler,
  fileExtensionOf,
  trackDownload,
  type DownloadClick,
} from "./download-analytics";

/**
 * Download-click analytics.
 *
 * The thing worth protecting here is not the event — it is the download. An
 * analytics call that can swallow someone's download is strictly worse than no
 * analytics at all, so most of this file is about what happens when `gtag` is
 * missing, replaced by a stub, or throwing: in every one of those cases a
 * cancelable click dispatched at the real listener must come back uncancelled,
 * which is exactly the signal a browser uses to decide whether to follow an
 * href.
 *
 * There is no jsdom in this repo and the landing has no component test setup, so
 * the proof uses Node's built-in `EventTarget` + `Event`. That is a real event
 * dispatch with real cancelation semantics — `dispatchEvent` returns false iff
 * some listener called `preventDefault` — just without an HTML element attached.
 */

const MAC: DownloadClick = {
  platform: "macos_arm",
  platformLabel: "macOS · Apple Silicon",
  version: "v0.1.5",
  versionSource: "manifest",
  assetSource: "manifest",
  fileName: "Astral_v0.1.5_aarch64.dmg",
  linkLocation: "primary_button",
};

const LINUX_FALLBACK: DownloadClick = {
  platform: "linux_appimage",
  platformLabel: "Linux · AppImage",
  version: "v0.1.0-alpha.1",
  versionSource: "fallback",
  assetSource: "derived",
  fileName: "Astral_v0.1.0-alpha.1_linux.AppImage",
  linkLocation: "platform_list",
};

/**
 * Dispatch a cancelable click at `handler` the way the DOM would, and report
 * whether the default action survived.
 */
function clickSurvives(handler: () => void): boolean {
  const target = new EventTarget();
  target.addEventListener("click", handler);
  const event = new Event("click", { cancelable: true });
  const notCancelled = target.dispatchEvent(event);
  // Both directions of the same fact, so a change to either is caught.
  return notCancelled && !event.defaultPrevented;
}

afterEach(() => {
  delete (globalThis as { gtag?: unknown }).gtag;
  vi.restoreAllMocks();
});

describe("fileExtensionOf", () => {
  it("lowercases, because .AppImage and .dmg must group as one dimension each", () => {
    expect(fileExtensionOf("Astral_v0.1.5_linux.AppImage")).toBe("appimage");
    expect(fileExtensionOf("Astral_v0.1.5_aarch64.dmg")).toBe("dmg");
    expect(fileExtensionOf("Astral_v0.1.5_windows.msi")).toBe("msi");
    expect(fileExtensionOf("Astral_v0.1.5_linux.deb")).toBe("deb");
  });

  it("returns empty rather than guessing when there is no extension", () => {
    expect(fileExtensionOf("Astral")).toBe("");
    expect(fileExtensionOf("Astral.")).toBe("");
    expect(fileExtensionOf("")).toBe("");
  });

  it("takes the last dot, not the first — versions contain dots", () => {
    expect(fileExtensionOf("Astral_v0.1.0-alpha.1_x86_64.dmg")).toBe("dmg");
  });
});

describe("buildDownloadEventParams", () => {
  it("carries platform and version, the two questions that get asked", () => {
    const params = buildDownloadEventParams(MAC);
    expect(params.platform).toBe("macos_arm");
    expect(params.release_version).toBe("v0.1.5");
  });

  it("distinguishes a live-manifest download from a hardcoded-fallback one", () => {
    expect(buildDownloadEventParams(MAC).version_source).toBe("manifest");
    expect(buildDownloadEventParams(LINUX_FALLBACK).version_source).toBe("fallback");
  });

  it("distinguishes a listed asset from a filename we composed ourselves", () => {
    expect(buildDownloadEventParams(MAC).asset_source).toBe("manifest");
    expect(buildDownloadEventParams(LINUX_FALLBACK).asset_source).toBe("derived");
  });

  it("names which of the two link sites was clicked", () => {
    expect(buildDownloadEventParams(MAC).link_location).toBe("primary_button");
    expect(buildDownloadEventParams(LINUX_FALLBACK).link_location).toBe("platform_list");
  });

  it("emits only flat scalars — GA4 drops nested values", () => {
    for (const value of Object.values(buildDownloadEventParams(LINUX_FALLBACK))) {
      expect(typeof value).toBe("string");
    }
  });

  /**
   * Not a style rule. Anything beyond this list would be personal data riding
   * along on an event that does not need it, so the key set is pinned exactly:
   * adding a field has to be a deliberate edit to this assertion.
   */
  it("carries nothing that identifies a person", () => {
    expect(Object.keys(buildDownloadEventParams(MAC)).sort()).toEqual([
      "asset_source",
      "file_extension",
      "file_name",
      "link_location",
      "platform",
      "platform_label",
      "release_version",
      "version_source",
    ]);
  });

  it("does not reuse GA4's automatic file_download event name", () => {
    expect(DOWNLOAD_EVENT_NAME).toBe("astral_download");
    expect(DOWNLOAD_EVENT_NAME).not.toBe("file_download");
  });
});

describe("trackDownload", () => {
  it("sends one gtag event with the built parameters", () => {
    const gtag = vi.fn();
    expect(trackDownload(MAC, gtag)).toBe(true);
    expect(gtag).toHaveBeenCalledTimes(1);
    expect(gtag).toHaveBeenCalledWith("event", "astral_download", buildDownloadEventParams(MAC));
  });

  it("picks up gtag from the global when none is injected", () => {
    const gtag = vi.fn();
    (globalThis as { gtag?: unknown }).gtag = gtag;
    expect(trackDownload(MAC)).toBe(true);
    expect(gtag).toHaveBeenCalledTimes(1);
  });

  it("re-resolves the global on every call, since gtag.js loads async", () => {
    expect(trackDownload(MAC)).toBe(false);
    const gtag = vi.fn();
    (globalThis as { gtag?: unknown }).gtag = gtag;
    expect(trackDownload(MAC)).toBe(true);
  });

  it("no-ops when gtag is undefined — an ad blocker removed the script", () => {
    expect((globalThis as { gtag?: unknown }).gtag).toBeUndefined();
    expect(() => trackDownload(MAC)).not.toThrow();
    expect(trackDownload(MAC)).toBe(false);
  });

  it("no-ops when gtag exists but is not callable — a blocker's stub", () => {
    (globalThis as { gtag?: unknown }).gtag = { push: () => {} };
    expect(trackDownload(MAC)).toBe(false);
  });

  it("swallows a throwing gtag", () => {
    const gtag = vi.fn(() => {
      throw new Error("blocked");
    });
    expect(trackDownload(MAC, gtag)).toBe(false);
  });

  it("survives a global getter that itself throws", () => {
    Object.defineProperty(globalThis, "gtag", {
      configurable: true,
      get() {
        throw new Error("hostile global");
      },
    });
    expect(trackDownload(MAC)).toBe(false);
  });

  it("is synchronous — a promise would mean the download waits on something", () => {
    expect(trackDownload(MAC, vi.fn())).not.toBeInstanceOf(Promise);
  });
});

describe("createDownloadClickHandler — the download must happen", () => {
  it("lets the click through when gtag is undefined", () => {
    expect((globalThis as { gtag?: unknown }).gtag).toBeUndefined();
    const handler = createDownloadClickHandler(() => MAC);
    expect(clickSurvives(handler)).toBe(true);
  });

  it("lets the click through when gtag throws", () => {
    (globalThis as { gtag?: unknown }).gtag = () => {
      throw new Error("blocked");
    };
    expect(clickSurvives(createDownloadClickHandler(() => MAC))).toBe(true);
  });

  it("lets the click through when gtag is a non-function stub", () => {
    (globalThis as { gtag?: unknown }).gtag = 42;
    expect(clickSurvives(createDownloadClickHandler(() => MAC))).toBe(true);
  });

  it("lets the click through even when building the detail throws", () => {
    const handler = createDownloadClickHandler(() => {
      throw new Error("manifest signal exploded");
    });
    expect(clickSurvives(handler)).toBe(true);
  });

  it("lets the click through on the happy path too", () => {
    const gtag = vi.fn();
    (globalThis as { gtag?: unknown }).gtag = gtag;
    expect(clickSurvives(createDownloadClickHandler(() => MAC))).toBe(true);
    expect(gtag).toHaveBeenCalledTimes(1);
  });

  it("takes no event argument, so it has nothing to preventDefault on", () => {
    expect(createDownloadClickHandler(() => MAC).length).toBe(0);
  });

  /**
   * The component binds the handler once but the manifest arrives later, and the
   * macOS arch refinement can change the platform after mount. If the detail
   * were read at bind time instead of click time, every event would report the
   * fallback version forever.
   */
  it("reads the detail at click time, not bind time", () => {
    const gtag = vi.fn();
    let current = LINUX_FALLBACK;
    const handler = createDownloadClickHandler(() => current);
    (globalThis as { gtag?: unknown }).gtag = gtag;

    handler();
    expect(gtag.mock.calls[0]?.[2]).toMatchObject({ version_source: "fallback" });

    current = MAC;
    handler();
    expect(gtag.mock.calls[1]?.[2]).toMatchObject({
      version_source: "manifest",
      release_version: "v0.1.5",
    });
  });
});
