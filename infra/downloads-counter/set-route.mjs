// Rewrites the `routes = [...]` block of wrangler.toml for one of two stages.
//
//   node set-route.mjs narrow|wide
//
// narrow  first deploy: only the v0.2.10 folder (and the stats path) go through the Worker, on both download hosts.
// wide    final: everything under /astral-releases/*.
// Both keep the admin.astrallab.dev custom domain (the Access-protected dashboard);
// nothing on astrallab.dev itself matches.
//
// Anything else is refused, so the workflow input can never inject a pattern.
import { readFileSync, writeFileSync } from "node:fs";

// Both hosts are custom domains of the same R2 bucket (#154).
const HOSTS = [
  { host: "downloads.astrallab.dev", zone: "astrallab.dev" },
  { host: "downloads.perseusoft.tech", zone: "perseusoft.tech" },
];
const ADMIN = { pattern: "admin.astrallab.dev", custom: true };
const routes = (path) => HOSTS.map(({ host, zone }) => ({ pattern: `${host}${path}`, zone }));
const STAGES = {
  narrow: [...routes("/astral-releases/v0.2.10/*"), ...routes("/astral-releases/_stats"), ADMIN],
  wide: [...routes("/astral-releases/*"), ADMIN],
};

export function routesBlock(stage) {
  const patterns = Object.hasOwn(STAGES, stage) ? STAGES[stage] : null;
  if (!patterns) throw new Error(`route stage must be one of: ${Object.keys(STAGES).join(", ")}`);
  return `routes = [\n${patterns.map((r) => r.custom ? `  { pattern = "${r.pattern}", custom_domain = true },` : `  { pattern = "${r.pattern}", zone_name = "${r.zone}" },`).join("\n")}\n]`;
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
