import { describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { createRateLimit, clientIp, normalizeIp } from "./ratelimit.js";

function app(max: number) {
  return new Elysia()
    .group("/v1", (a) => a.use(createRateLimit(max, `rl-${max}-${Math.random()}`)).get("/x", () => "ok"))
    .get("/health", () => "ok");
}

const req = (path: string, xff?: string) =>
  new Request(`http://localhost${path}`, { headers: xff ? { "x-forwarded-for": xff } : {} });

describe("sentinel rate limit", () => {
  test("returns 429 over the limit on grouped routes", async () => {
    const a = app(3);
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) codes.push((await a.handle(req("/v1/x", "9.9.9.9"))).status);
    expect(codes).toEqual([200, 200, 200, 429, 429]);
  });

  test("keys on the last XFF hop, not a spoofed first entry", async () => {
    const a = app(2);
    const codes: number[] = [];
    for (let i = 0; i < 4; i++) codes.push((await a.handle(req("/v1/x", `1.1.1.${i}, 8.8.8.8`))).status);
    expect(codes).toEqual([200, 200, 429, 429]);
  });

  test("health is never throttled", async () => {
    const a = app(1);
    for (let i = 0; i < 4; i++) expect((await a.handle(req("/health", "7.7.7.7"))).status).toBe(200);
  });

  test("ipv6 is bucketed by /64", () => {
    expect(normalizeIp("2001:db8:1:2:aaaa::1")).toBe(normalizeIp("2001:db8:1:2:bbbb::9"));
    expect(clientIp(req("/", "x, 2001:db8::1"))).toContain("/64");
    expect(normalizeIp("1.2.3.4")).toBe("1.2.3.4");
  });
});
