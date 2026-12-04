import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, MSG_GATEWAY_TOKEN, MSG_LOCKED, MSG_NO_ADMIN_TOKEN, MSG_SESSION, api } from "./api";

function reply(status: number, body: unknown = {}) {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
afterEach(() => vi.unstubAllGlobals());

describe("api client", () => {
  it("builds same-origin urls with the query", async () => {
    const f = reply(200, { groups: [], truncated: false });
    await api.reportGroups("2026-11-01", "crash", 50);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/gw/admin/reports/groups?since=2026-11-01&kind=crash&limit=50");
    expect(init.credentials).toBe("same-origin");
    expect(init.headers).toBeUndefined();
  });

  it("sends the admin header and a JSON body on POST", async () => {
    const f = reply(200, { install_id: "inst_12345678", revoked: true });
    await api.revokeInstall("inst_12345678", "test");
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/gw/install/revoke");
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({ "content-type": "application/json", "X-Astral-Admin": "1" });
    expect(JSON.parse(init.body as string)).toEqual({ install_id: "inst_12345678", reason: "test" });
  });

  it.each([403])("maps %i to the refused-request message", async (status) => {
    reply(status);
    await expect(api.health()).rejects.toMatchObject({ message: MSG_SESSION, kind: "session" });
  });

  it("maps 404 on /gw/* to the missing admin token message", async () => {
    reply(404, { error: "not found" });
    await expect(api.installsSummary()).rejects.toMatchObject({ message: MSG_NO_ADMIN_TOKEN, kind: "no-admin-token" });
  });

  it("maps a 502 gateway_rejected_token to the token mismatch message", async () => {
    reply(502, { error: "gateway_rejected_token", message: "the gateway rejected the admin token" });
    await expect(api.installsSummary()).rejects.toMatchObject({
      message: "The stored gateway admin token does not match the gateway's GATEWAY_ADMIN_TOKEN",
      kind: "gateway-token",
    });
    expect(MSG_GATEWAY_TOKEN).toContain("GATEWAY_ADMIN_TOKEN");
  });

  it("keeps a 404 outside /gw/ as a plain error", async () => {
    reply(404, { error: "not found" });
    const e = await api.stats().catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect((e as ApiError).kind).toBe("other");
  });

  it("reports an unknown install on restore", async () => {
    reply(404, { error: "unknown_install" });
    await expect(api.restoreInstall("inst_12345678")).rejects.toMatchObject({ message: "Unknown install" });
  });

  it("turns a network failure into an error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
    await expect(api.health()).rejects.toMatchObject({ status: 0, kind: "other" });
  });
});

describe("not configured section", () => {
  it("maps a 503 not_configured to a clear message with the hint", async () => {
    reply(503, { error: "not_configured", hint: "store the stats token" });
    await expect(api.stats()).rejects.toMatchObject({ kind: "not-configured", status: 503, message: "Not configured: store the stats token" });
  });
});

describe("locked panel", () => {
  it("maps a 401 from the local server to the open-the-link message", async () => {
    reply(401, { error: "unauthorized" });
    await expect(api.health()).rejects.toMatchObject({ message: MSG_LOCKED, kind: "locked", status: 401 });
    expect(MSG_LOCKED).toBe("Open the panel with the link printed in the terminal");
  });
});
