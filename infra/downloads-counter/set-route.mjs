// Rewrites the `routes = [...]` block of wrangler.toml for one of two stages.
//
//   node set-route.mjs narrow|wide
//
// narrow  first deploy: only the v0.2.10 folder (and the stats path) go through the Worker.
// wide    final: everything under /astral-releases/*.
//
// Anything else is refused, so the workflow input can never inject a pattern.
import { readFileSync, writeFileSync } from "node:fs";

const HOST = "downloads.perseusoft.tech";
const ZONE = "perseusoft.tech";
const STAGES = {
  narrow: [`${HOST}/astral-releases/v0.2.10/*`, `${HOST}/astral-releases/_stats`],
  wide: [`${HOST}/astral-releases/*`],
};

export function routesBlock(stage) {
  const patterns = Object.hasOwn(STAGES, stage) ? STAGES[stage] : null;
  if (!patterns) throw new Error(`route stage must be one of: ${Object.keys(STAGES).join(", ")}`);
  return `routes = [\n${patterns.map((p) => `  { pattern = "${p}", zone_name = "${ZONE}" },`).join("\n")}\n]`;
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
