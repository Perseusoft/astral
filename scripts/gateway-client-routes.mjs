/**
 * What the desktop client asks of the gateway, read out of the client.
 *
 * ## Why this is derived and not written down
 *
 * `POST /v1/web/search` shipped in the client before it existed on the gateway.
 * Every web turn 404'd, and the client words a 404 as "nothing was searched" —
 * so the symptom was a browser that had stopped searching the web, with nothing
 * anywhere saying why. The only thing that stood between that release and a
 * working one was a sentence in a report asking that the gateway go out first.
 *
 * `scripts/check-gateway-contract.mjs` turns that sentence into a release gate.
 * A gate needs to know which routes to check, and a list of routes typed into a
 * workflow is the same class of object as a constant read on one side and never
 * written on the other: it is correct on the day it is written and silently
 * wrong afterwards. So the *set of paths* comes from here — scanned out of the
 * client's own source — and `scripts/gateway-contract.mjs` only says how each
 * one may be probed and what breaks when it is missing, which is knowledge that
 * cannot be scanned for.
 *
 * `scripts/gateway-contract.test.ts` holds the two against each other, so a new
 * gateway call in the client fails `pnpm test` until it is declared, and a
 * declaration for a route the client stopped calling fails too.
 *
 * ## What this scan can and cannot see
 *
 * It finds a path written as a literal immediately after the gateway base —
 * `` `${GATEWAY_URL}/v1/chat` ``, `format!("{}/v1/llm", …)`, `const PATH:
 * &'static str = "/v1/web/search"` — which is how every gateway call in this
 * repository is spelled today. It cannot see a path assembled from pieces
 * (`` `${base}/v1/${kind}/action` ``). That is a real hole and the reason the
 * contract is a checked-in file rather than purely generated: a route the scan
 * cannot name can still be declared by hand, and the test will then ask for it
 * to be marked `derived: false` so the exemption is visible.
 *
 * Deliberately skipped:
 *   - test files (`*.test.ts`, Rust `tests.rs` / `testkit.rs` / `interop.rs`)
 *     and Rust `#[cfg(test)] mod` blocks — fixtures
 *     like `/v1/mark/9f2c` are not routes, and a gate that collects them would
 *     teach everyone to add exemptions by reflex;
 *   - whole-line comments — this file's own prose names routes it does not call;
 *   - `/v1/` that is not at a path boundary, so `{base}/uadp/v1/auth/login` (a
 *     UADP service, not the gateway) does not read as `/v1/auth/login`.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Where client code lives. Only code that runs on a user's machine: the gateway
 * calling itself is not a client, and the landing page is not shipped in a
 * desktop release.
 */
const CLIENT_SOURCES = [
  { dir: "apps/desktop/src-tauri/src", exts: [".rs"] },
  { dir: "apps/desktop/src", exts: [".ts", ".tsx"] },
  { dir: "packages/uadp-renderer/src", exts: [".ts", ".tsx"] },
  { dir: "packages/uadp-core/src", exts: [".ts", ".tsx"] },
  { dir: "packages/astral-ui/src", exts: [".ts", ".tsx"] },
];

// Rust files that are only ever compiled under `#[cfg(test)]` (declared as
// `#[cfg(test)] mod tests;` and so on): their paths are fixtures, not calls.
const TEST_FILE = /(\.(test|spec)\.[cm]?[jt]sx?|^(tests|testkit|interop)\.rs)$/;

/**
 * A path written right after the gateway base.
 *
 * The lookbehind is the whole precision of this: `/v1/…` counts only when it
 * follows the end of an interpolation (`}`) or the start of a string literal.
 * `"{}/uadp/v1/auth/register"` has a `p` there and is correctly not a gateway
 * route.
 */
const ROUTE = /(?<=["'`}])\/v1\/[A-Za-z0-9_\-./${}:]*/g;

/** A line that is nothing but comment, in either language. */
const COMMENT_LINE = /^\s*(\/\/|\/\*|\*\/|\*(?!\/)|#\s)/;

function walk(dir, exts, out = []) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return out; // A source root that moved is the test's problem to report.
  }
  for (const entry of entries) {
    if (entry === "node_modules" || entry === "dist" || entry === "target") continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      walk(full, exts, out);
      continue;
    }
    if (!exts.some((ext) => entry.endsWith(ext))) continue;
    if (TEST_FILE.test(entry)) continue;
    out.push(full);
  }
  return out;
}

/**
 * The file's lines with Rust's top-level test modules removed.
 *
 * `#[cfg(test)]` at column 0 followed by `mod … {` opens one; the matching `}`
 * at column 0 closes it. Brace counting would be more general and less
 * trustworthy — these test bodies are full of `json!({ … })` and of strings
 * containing braces, and a miscount silently swallows production code. A `}` in
 * the first column is this repository's own formatting and cannot appear inside
 * a string literal that rustfmt has touched.
 *
 * `#[cfg(test)]` on anything else (a struct field, a single `if let`) is left
 * alone: it sits inside production code and names no routes.
 */
function productionLines(text) {
  const lines = text.split("\n");
  const kept = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].trimEnd() === "#[cfg(test)]" && /^(pub )?mod [A-Za-z0-9_]+ \{/.test(lines[i + 1] ?? "")) {
      let j = i + 2;
      while (j < lines.length && lines[j] !== "}") j += 1;
      i = j;
      continue;
    }
    kept.push([i + 1, lines[i]]);
  }
  return kept;
}

/** `${key}`, `{}` and `:key` are all one dynamic segment. */
function normalise(path) {
  return path
    .replace(/\$\{[^}]*\}/g, ":param")
    .replace(/\{\}/g, ":param")
    .replace(/\{[A-Za-z0-9_]+\}/g, ":param")
    .replace(/[.,;:)\]'"`\\]+$/g, "")
    .replace(/\/+$/, "");
}

/**
 * Every gateway call the client source spells out, with where it is spelled.
 *
 * @returns {{ path: string, where: string, line: string }[]}
 */
export function clientGatewayCalls() {
  const calls = [];
  for (const { dir, exts } of CLIENT_SOURCES) {
    for (const file of walk(join(REPO_ROOT, dir), exts)) {
      const text = readFileSync(file, "utf8");
      const lines = file.endsWith(".rs")
        ? productionLines(text)
        : text.split("\n").map((line, index) => [index + 1, line]);
      for (const [lineNo, line] of lines) {
        if (COMMENT_LINE.test(line)) continue;
        for (const match of line.matchAll(ROUTE)) {
          // `"/v1/install/"` closing on a quote is a prefix being tested
          // (`path.starts_with("/v1/install/")`), not a route being called.
          if (match[0].endsWith("/") && /["'`]/.test(line[match.index + match[0].length] ?? "")) continue;
          const path = normalise(match[0]);
          if (path === "/v1" || path === "") continue;
          calls.push({
            path,
            where: `${relative(REPO_ROOT, file)}:${lineNo}`,
            line: line.trim().slice(0, 160),
          });
        }
      }
    }
  }
  return calls.sort((a, b) => a.path.localeCompare(b.path) || a.where.localeCompare(b.where));
}

/** The distinct gateway paths the client calls. */
export function clientGatewayPaths() {
  return [...new Set(clientGatewayCalls().map((call) => call.path))].sort();
}

/* ────────────────────────────────────────────────────────────────────────────
 * Which gateway a release will talk to
 * ──────────────────────────────────────────────────────────────────────────── */

const ENV_PRODUCTION = "apps/desktop/.env.production";
const MIND_RS = "apps/desktop/src-tauri/src/agent_runtime/mind.rs";

function readIfPresent(relPath) {
  try {
    return readFileSync(join(REPO_ROOT, relPath), "utf8");
  } catch {
    return null;
  }
}

function envValue(text, key) {
  if (!text) return null;
  for (const line of text.split("\n")) {
    const match = line.match(new RegExp(`^\\s*${key}\\s*=\\s*(.*)$`));
    if (!match) continue;
    const value = match[1].trim().replace(/^["']|["']$/g, "").replace(/\/+$/, "");
    if (value) return value;
  }
  return null;
}

/**
 * How a release build resolves the gateway, read the same way the build does.
 *
 * Both halves of the client resolve it independently and a release can only
 * probe one host, so a disagreement is reported rather than picked between:
 *
 *   Rust  `AstralMind::gateway_base_url()` — `ASTRAL_GATEWAY_URL`, else the
 *         `DEFAULT_GATEWAY_URL` constant compiled into the binary.
 *   TS    `VITE_GATEWAY_URL` at build time, else a per-file literal (Vite
 *         inlines it, so there is no runtime fallback to correct later).
 *
 * The env vars come from `apps/desktop/.env.production`, which the release
 * workflow copies over `apps/desktop/.env` before building — so that file, not
 * the developer's shell, is what a release reads.
 *
 * @returns {{ baseUrl: string|null, how: string, problems: string[] }}
 */
export function resolveReleaseGatewayBaseUrl() {
  const problems = [];
  const envText = readIfPresent(ENV_PRODUCTION);
  const fromRustEnv = envValue(envText, "ASTRAL_GATEWAY_URL");
  const fromViteEnv = envValue(envText, "VITE_GATEWAY_URL");

  const mind = readIfPresent(MIND_RS);
  const rustDefault = mind?.match(/DEFAULT_GATEWAY_URL:\s*&str\s*=\s*"([^"]+)"/)?.[1]?.replace(/\/+$/, "") ?? null;
  if (!rustDefault) {
    problems.push(
      `could not find DEFAULT_GATEWAY_URL in ${MIND_RS}. That constant is where a release build ` +
        `gets its gateway when the env does not name one; if it was renamed, this check is reading ` +
        `the wrong thing and must be updated with it.`
    );
  }

  // Every production fallback the TS half compiles in. Found by looking at the
  // expression around each `VITE_GATEWAY_URL` mention rather than by grepping
  // for the host, so a second host added there is discovered instead of assumed
  // away. `localhost` is the dev branch of the same ternary and is not one.
  const tsFallbacks = [];
  for (const { dir, exts } of CLIENT_SOURCES) {
    for (const file of walk(join(REPO_ROOT, dir), exts)) {
      const lines = readFileSync(file, "utf8").split("\n");
      lines.forEach((line, index) => {
        if (!line.includes("VITE_GATEWAY_URL")) return;
        for (const candidate of lines.slice(index, index + 5).join("\n").matchAll(/["'`](https?:\/\/[^"'`\s]+)["'`]/g)) {
          const url = candidate[1].replace(/\/+$/, "");
          if (/localhost|127\.0\.0\.1/.test(url)) continue;
          tsFallbacks.push({ url, where: `${relative(REPO_ROOT, file)}:${index + 1}` });
        }
      });
    }
  }

  let baseUrl = fromRustEnv ?? fromViteEnv ?? rustDefault;
  let how;
  if (fromRustEnv || fromViteEnv) {
    how = `${ENV_PRODUCTION} (${fromRustEnv ? "ASTRAL_GATEWAY_URL" : "VITE_GATEWAY_URL"})`;
  } else {
    how = `${MIND_RS} DEFAULT_GATEWAY_URL (no gateway URL in ${ENV_PRODUCTION})`;
  }

  if (fromRustEnv && fromViteEnv && fromRustEnv !== fromViteEnv) {
    problems.push(
      `${ENV_PRODUCTION} sets ASTRAL_GATEWAY_URL=${fromRustEnv} and VITE_GATEWAY_URL=${fromViteEnv}. ` +
        `The Rust half and the webview half of one build would talk to different gateways, and this ` +
        `check can only speak for one of them.`
    );
  }
  if (!fromViteEnv && baseUrl) {
    for (const { url, where } of tsFallbacks) {
      if (url !== baseUrl) {
        problems.push(
          `${where} compiles in ${url} as its production gateway, but this release resolves ` +
            `${baseUrl} from ${how}. Vite inlines that literal, so the mismatch ships. Either set ` +
            `VITE_GATEWAY_URL in ${ENV_PRODUCTION} or make the literal agree.`
        );
      }
    }
  }

  return { baseUrl, how, problems, rustDefault, fromRustEnv, fromViteEnv, tsFallbacks };
}
