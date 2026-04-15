/**
 * End-to-end provider × service matrix.
 *
 * Hits a running gateway at $GATEWAY_URL (default http://localhost:47893)
 * and verifies that each configured provider can correctly route a
 * canonical query to the expected UADP service.
 *
 * Usage:
 *   bun run tests/e2e-providers.ts
 *   GATEWAY_URL=https://astral-gateway.perseusoft.tech bun run tests/e2e-providers.ts
 *   ONLY_PROVIDER=gemini bun run tests/e2e-providers.ts     # filter one provider
 *   ONLY_SERVICES=stream,herald bun run tests/e2e-providers.ts
 *
 * Designed to be resilient: one failure never stops the suite, a final
 * table summarises pass/fail per (provider, service) pair.
 */

const GATEWAY_URL = process.env.GATEWAY_URL ?? "http://localhost:47893";
const ONLY_PROVIDER = process.env.ONLY_PROVIDER ?? "";
const ONLY_SERVICES = (process.env.ONLY_SERVICES ?? "").split(",").filter(Boolean);
const REQUEST_TIMEOUT_MS = 60_000;
/** Delay between requests to avoid hammering free-tier rate limits. */
const BETWEEN_MS = 1500;

interface ServiceCase {
  /** UADP service id we expect the LLM to call. */
  expected: string;
  /** Query that should unambiguously route to `expected`. */
  query: string;
  /** Skip for providers known not to support this intent (rare). */
  skipProviders?: string[];
}

const CASES: ServiceCase[] = [
  { expected: "stream",  query: "videos about macbook pro" },
  { expected: "herald",  query: "blogs about ai regulation" },
  { expected: "market",  query: "buy a new macbook pro" },
  { expected: "nova",    query: "trending tweets about react" },
  { expected: "pulse",   query: "photos from my instagram feed" },
  { expected: "lyra",    query: "playlist of chill music for coding" },
  { expected: "orbit",   query: "show me my bank balance" },
  { expected: "zinc",    query: "recent payment transactions" },
  { expected: "echo",    query: "check my email inbox" },
  { expected: "vortex",  query: "my cloud storage files" },
  { expected: "beacon",  query: "any new alerts or notifications" },
  { expected: "compass", query: "directions to downtown" },
  { expected: "flame",   query: "food delivery restaurants near me" },
  { expected: "atlas",   query: "events on my calendar this week" },
];

interface TestResult {
  provider: string;
  service: string;
  query: string;
  status: "pass" | "fail" | "skip";
  servicesCalled: string[];
  tokens: number;
  elapsedMs: number;
  model: string;
  error?: string;
}

async function fetchProviders(): Promise<string[]> {
  const res = await fetch(`${GATEWAY_URL}/v1/chat/providers`);
  if (!res.ok) throw new Error(`Failed to fetch providers: HTTP ${res.status}`);
  const data = (await res.json()) as { providers: Array<{ id: string }> };
  return data.providers.map((p) => p.id);
}

async function runCase(provider: string, c: ServiceCase): Promise<TestResult> {
  const start = Date.now();

  if (c.skipProviders?.includes(provider)) {
    return {
      provider,
      service: c.expected,
      query: c.query,
      status: "skip",
      servicesCalled: [],
      tokens: 0,
      elapsedMs: 0,
      model: "",
    };
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    const res = await fetch(`${GATEWAY_URL}/v1/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: [{ role: "user", content: c.query }], provider }),
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) {
      const text = await res.text();
      return {
        provider,
        service: c.expected,
        query: c.query,
        status: "fail",
        servicesCalled: [],
        tokens: 0,
        elapsedMs: Date.now() - start,
        model: "",
        error: `HTTP ${res.status}: ${text.slice(0, 120)}`,
      };
    }

    const data = (await res.json()) as {
      data?: Array<{ serviceId: string; success: boolean }>;
      provider: string;
      model: string;
      usage: { total_tokens?: number };
    };
    const servicesCalled = (data.data ?? []).map((d) => d.serviceId);
    const hit = servicesCalled.includes(c.expected);

    return {
      provider,
      service: c.expected,
      query: c.query,
      status: hit ? "pass" : "fail",
      servicesCalled,
      tokens: data.usage?.total_tokens ?? 0,
      elapsedMs: Date.now() - start,
      model: data.model,
      error: hit
        ? undefined
        : servicesCalled.length === 0
          ? "no tool calls (text-only response)"
          : `wrong service(s): ${servicesCalled.join(", ")}`,
    };
  } catch (err: any) {
    return {
      provider,
      service: c.expected,
      query: c.query,
      status: "fail",
      servicesCalled: [],
      tokens: 0,
      elapsedMs: Date.now() - start,
      model: "",
      error: err?.message ?? String(err),
    };
  }
}

function pad(s: string, n: number) {
  return s.length >= n ? s.slice(0, n) : s + " ".repeat(n - s.length);
}

function emoji(status: TestResult["status"]) {
  return status === "pass" ? "✅" : status === "skip" ? "⏭️ " : "❌";
}

async function main() {
  console.log(`\nE2E provider × service matrix → ${GATEWAY_URL}\n`);

  let providers: string[];
  try {
    providers = await fetchProviders();
  } catch (err: any) {
    console.error(`Cannot reach gateway: ${err.message}`);
    process.exit(1);
  }

  if (ONLY_PROVIDER) providers = providers.filter((p) => p === ONLY_PROVIDER);
  let cases = CASES;
  if (ONLY_SERVICES.length > 0) cases = cases.filter((c) => ONLY_SERVICES.includes(c.expected));

  console.log(`Providers: ${providers.join(", ")}`);
  console.log(`Cases: ${cases.length}`);
  console.log(`Total requests: ${providers.length * cases.length}\n`);

  const all: TestResult[] = [];

  for (const provider of providers) {
    console.log(`─── ${provider.toUpperCase()} ───`);
    for (const c of cases) {
      const result = await runCase(provider, c);
      all.push(result);
      const tag = result.status === "pass"
        ? `${result.tokens} tok · ${(result.elapsedMs / 1000).toFixed(1)}s`
        : result.error ?? "";
      console.log(
        `  ${emoji(result.status)} ${pad(result.service, 8)} ${pad(`"${c.query}"`, 44)} ${tag}`
      );
      // Be nice to the rate limiter on free tier.
      await new Promise((r) => setTimeout(r, BETWEEN_MS));
    }
    console.log();
  }

  // Summary table
  console.log("\n─── SUMMARY ───\n");
  const svcIds = Array.from(new Set(all.map((r) => r.service)));
  const header = "service   " + providers.map((p) => pad(p, 10)).join("");
  console.log(header);
  console.log("─".repeat(header.length));
  for (const svc of svcIds) {
    const row = providers
      .map((p) => {
        const r = all.find((x) => x.provider === p && x.service === svc);
        return pad(r ? emoji(r.status) + " " + r.status : "-", 10);
      })
      .join("");
    console.log(pad(svc, 10) + row);
  }

  const passed = all.filter((r) => r.status === "pass").length;
  const failed = all.filter((r) => r.status === "fail").length;
  const skipped = all.filter((r) => r.status === "skip").length;
  console.log(`\nResult: ${passed} passed · ${failed} failed · ${skipped} skipped · ${all.length} total\n`);

  if (failed > 0) {
    console.log("Failures:");
    for (const r of all.filter((x) => x.status === "fail")) {
      console.log(`  [${r.provider}] ${r.service} ← "${r.query}"`);
      console.log(`    called: [${r.servicesCalled.join(", ") || "none"}]`);
      if (r.error) console.log(`    error: ${r.error}`);
    }
  }

  process.exit(failed > 0 ? 1 : 0);
}

main();
