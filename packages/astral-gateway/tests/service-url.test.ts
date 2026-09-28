/**
 * Which URL a service id can turn into.
 *
 * `serviceUrl` pastes its argument onto the UADP base, and `/v1/uadp/translate`
 * hands it whatever `service_id` arrived in the request body — a plain string
 * with a length cap and nothing else. The tool-call path checks the id against
 * the service registry first; that route does not, and its "Unknown service"
 * reply is decided by whether the base came back empty.
 *
 * So the ids below must not be accepted: `..` walks out of the service, `?`
 * turns the rest of the URL into a query, and `@` on a base that has no path of
 * its own (the local dev form, `http://localhost:4001`) moves the host into
 * userinfo and the request to another one entirely.
 */

import { describe, expect, it } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// config.ts is a module singleton built once, from whatever env exists the
// first time anything imports it, and `bun test` evaluates every file in one
// process — so importing the executor here can fix the config for the quota and
// rate-limit files too, depending on evaluation order. This file needs only
// JWT_SECRET, and pins the same values those two do for exactly that reason.
process.env.JWT_SECRET = "service-url-test-secret-0123456789abcdef01";
process.env.GATEWAY_METERING_DB = join(
  mkdtempSync(join(tmpdir(), "astral-serviceurl-")),
  "service-url-test.sqlite"
);
process.env.GATEWAY_MONTHLY_BUDGET_USD = "1000";
process.env.GATEWAY_DEVICE_DAILY_LIMIT = "3";
process.env.GATEWAY_FREE_MAX_TOKENS = "800";
process.env.GATEWAY_FALLBACK_COST_PER_MTOK = "1.00";
process.env.LLM_PROVIDER_CHAIN = "";
delete process.env.NODE_ENV;

const { serviceUrl } = await import("../src/agent/executor.js");

describe("serviceUrl — a service id is a slug, and only a slug", () => {
  it("resolves a real service", () => {
    const url = serviceUrl("nova");
    expect(url).not.toBe("");
    expect(url.endsWith("/nova") || url.startsWith("http://localhost:")).toBe(true);
  });

  it.each([
    "../evil",
    "..%2Fevil",
    "nova/../../evil",
    "nova?q=1",
    "nova#x",
    "@evil.example",
    "nova@evil.example",
    "/nova",
    "//evil.example",
    "nova ",
    "",
  ])("refuses %j", (id) => {
    expect(serviceUrl(id)).toBe("");
  });
});
