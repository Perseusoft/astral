import PrimeVue from "primevue/config";
import ConfirmationService from "primevue/confirmationservice";
import ToastService from "primevue/toastservice";
import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import ServicesPage from "./pages/ServicesPage.vue";
import OverviewPage from "./pages/OverviewPage.vue";
import { fixtureGroups, fixtureHealth, fixtureStats, fixtureSummary } from "./fixtures";

const plugins = [[PrimeVue], [ConfirmationService], [ToastService]] as never;
afterEach(() => vi.unstubAllGlobals());

function stubFetch(routes: Record<string, () => Response>) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const key = Object.keys(routes).find((k) => url.startsWith(k));
    return key ? routes[key]() : new Response("{}", { status: 404 });
  }));
}
const ok = (b: unknown) => () => new Response(JSON.stringify(b), { status: 200 });

describe("pages", () => {
  it("renders the services table from the health fixture", async () => {
    stubFetch({ "/admin/api/health": ok(fixtureHealth) });
    const w = mount(ServicesPage, { global: { plugins } });
    await flushPromises();
    expect(w.text()).toContain("Gateway");
    expect(w.text()).toContain("upstream unavailable");
    expect(w.text()).toContain("down");
  });

  it("shows the overview KPIs", async () => {
    stubFetch({
      "/admin/api/stats": ok(fixtureStats(undefined, undefined, new Date())),
      "/admin/api/gw/admin/reports/groups": ok(fixtureGroups),
      "/admin/api/gw/admin/installs/summary": ok(fixtureSummary),
      "/admin/api/health": ok(fixtureHealth),
    });
    const w = mount(OverviewPage, { global: { plugins } });
    await flushPromises();
    expect(w.text()).toContain("268");
    expect(w.text()).toContain("2 up / 1 down");
  });

  it("shows the session message when Access has expired", async () => {
    stubFetch({ "/admin/api/": () => new Response("", { status: 403 }) });
    const w = mount(ServicesPage, { global: { plugins } });
    await flushPromises();
    expect(w.text()).toContain("Your Cloudflare Access session expired, reload the page");
  });
});
