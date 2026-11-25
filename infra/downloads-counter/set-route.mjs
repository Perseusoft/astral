// Rewrites the `routes = [...]` block of wrangler.toml for one of two stages.
//
//   node set-route.mjs narrow|wide
//
// narrow  first deploy: only the v0.2.10 folder (and the stats path) go through the Worker.
// wide    final: everything under /astral-releases/*.
// Both keep astrallab.dev/admin/* (the Access-protected dashboard); nothing else
// on astrallab.dev matches.
//
// Anything else is refused, so the workflow input can never inject a pattern.
import { readFileSync, writeFileSync } from "node:fs";

const HOST = "downloads.perseusoft.tech";
const ZONE = "perseusoft.tech";
const ADMIN = { pattern: "astrallab.dev/admin/*", zone: "astrallab.dev" };
const route = (pattern) => ({ pattern, zone: ZONE });
const STAGES = {
  narrow: [route(`${HOST}/astral-releases/v0.2.10/*`), route(`${HOST}/astral-releases/_stats`), ADMIN],
  wide: [route(`${HOST}/astral-releases/*`), ADMIN],
};

export function routesBlock(stage) {
  const patterns = Object.hasOwn(STAGES, stage) ? STAGES[stage] : null;
  if (!patterns) throw new Error(`route stage must be one of: ${Object.keys(STAGES).join(", ")}`);
  return `routes = [\n${patterns.map((r) => `  { pattern = "${r.pattern}", zone_name = "${r.zone}" },`).join("\n")}\n]`;
}

export function applyRoute(toml, stage) {
  const block = routesBlock(stage);
  if (!/^routes = \[[\s\S]*?^\]/m.test(toml)) throw new Error("no routes block in wrangler.toml");
  return toml.replace(/^routes = \[[\s\S]*?^\]/m, block);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const file = new URL("./wrangler.toml", import.meta.url);
  writeFileSync(file, applyRoute(readFileSync(file, "utf8"), process.argv[2] ?? ""));
}
