import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { manifestPublisher } from "../src/agent/service-manifest.js";

/**
 * Who published a panel's contents, on the browser path.
 *
 * `/v1/chat` used to drop the manifest's `provider` on the floor, so every result
 * reached the client with no publisher — and a client with no publisher refuses
 * the service's surface and says "Unidentified source". The whole visual-identity
 * feature was therefore inert through the gateway. These tests are about the two
 * ways forwarding it could still be wrong: inventing one when there is none, and
 * changing the shape of the one there is.
 */

const repoRoot = join(import.meta.dir, "../../..");
const landingManifest = JSON.parse(
  readFileSync(join(repoRoot, "apps/landing/public/.well-known/uadp.json"), "utf8"),
) as Record<string, unknown>;

describe("the publisher that travels", () => {
  it("forwards the real manifest's provider block", () => {
    // The reference service: Astral's own manifest, so the gateway and the client
    // are exercised against the same bytes. Its `provider` also carries a
    // `logo_url`, which is the one field that does not travel — see below.
    const declared = landingManifest.provider as Record<string, unknown>;
    expect(manifestPublisher(landingManifest)).toEqual({
      name: declared.name,
      domain: declared.domain,
    });
  });

  it("keeps an object an object and a string a string", () => {
    // The client accepts both shapes and tells the reader a different amount in
    // each: a bare hostname is shown as its own name, because that is all the
    // manifest committed to. Flattening one into the other would overstate or
    // understate what was published.
    expect(manifestPublisher({ provider: { name: "PerseuSoft", domain: "astral.perseusoft.tech" } })).toEqual({
      name: "PerseuSoft",
      domain: "astral.perseusoft.tech",
    });
    expect(manifestPublisher({ provider: "astral.perseusoft.tech" })).toBe("astral.perseusoft.tech");
  });

  it("is absent — never a placeholder — when nothing usable was published", () => {
    // The refusal downstream is the point. A default here (the service id, the
    // host we fetched from) would hand an anonymous service the attribution it
    // declined to publish, and with it the right to paint its own surface.
    for (const manifest of [
      null,
      {},
      { provider: "" },
      { provider: "   " },
      { provider: {} },
      { provider: { name: "", domain: "  " } },
      { provider: [] },
      { provider: 42 },
      { provider: { logo_url: "https://evil.example/pixel.png" } },
    ]) {
      expect(manifestPublisher(manifest as Record<string, unknown> | null)).toBeUndefined();
    }
  });

  it("forwards half an identity as half an identity", () => {
    // The gateway is not the authority on whether an identity is complete — the
    // client's `providerIdentity()` is, and it refuses a name without a domain.
    // Dropping the half here would pre-empt that judgement with a guess.
    expect(manifestPublisher({ provider: { name: "PerseuSoft" } })).toEqual({ name: "PerseuSoft" });
    expect(manifestPublisher({ provider: { domain: "perseusoft.tech" } })).toEqual({
      domain: "perseusoft.tech",
    });
  });

  it("does not forward logo_url", () => {
    // A service-controlled URL fetched on every panel render is the same beacon
    // the font policy exists to prevent. The client shows text; the URL has no
    // consumer, so it does not travel.
    const publisher = manifestPublisher({
      provider: { name: "PerseuSoft", domain: "perseusoft.tech", logo_url: "https://x.example/l.png" },
    }) as Record<string, unknown>;
    expect(Object.keys(publisher).sort()).toEqual(["domain", "name"]);
  });

  it("caps a name and a domain at lengths a header can hold", () => {
    const publisher = manifestPublisher({
      provider: { name: "N".repeat(400), domain: "d".repeat(400) },
    }) as Record<string, string>;
    expect(publisher.name.length).toBe(128);
    expect(publisher.domain.length).toBe(253);
  });
});
