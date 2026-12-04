import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";
import {
  fixtureGroups, fixtureHealth, fixtureInstalls, fixtureReport, fixtureStats, fixtureSummary,
} from "./src/fixtures";

/** Dev-only: answers /admin/api/* from fixtures. Imported by vite.config.ts, never by the app. */
export function mockApiPlugin(): Plugin {
  const revoked = new Set<string>();
  return {
    name: "astral-admin-mock-api",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((req: IncomingMessage, res: ServerResponse, next: () => void) => {
        const url = new URL(req.url ?? "/", "http://localhost");
        if (!url.pathname.startsWith("/admin/api/")) return next();
        const path = url.pathname.slice("/admin/api".length);
        const q = url.searchParams;
        const send = (status: number, body: unknown) => {
          res.statusCode = status;
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify(body));
        };
        if (req.method === "POST") {
          if (req.headers["x-astral-admin"] !== "1") return send(403, { error: "forbidden" });
          let raw = "";
          req.on("data", (c) => (raw += c));
          req.on("end", () => {
            const id = (JSON.parse(raw || "{}") as { install_id?: string }).install_id ?? "";
            if (path === "/gw/install/revoke") revoked.add(id);
            else if (path === "/gw/install/restore") revoked.delete(id);
            else return send(404, { error: "not found" });
            send(200, { install_id: id, revoked: path.endsWith("revoke") });
          });
          return;
        }
        if (path === "/stats") return send(200, fixtureStats(q.get("from") ?? undefined, q.get("to") ?? undefined, new Date()));
        if (path === "/health") return send(200, fixtureHealth);
        if (path === "/gw/admin/reports/groups") {
          const kind = q.get("kind");
          return send(200, { ...fixtureGroups, groups: fixtureGroups.groups.filter((g) => !kind || g.kind === kind) });
        }
        if (path.startsWith("/gw/admin/reports/")) return send(200, fixtureReport);
        if (path === "/gw/admin/installs/summary") return send(200, fixtureSummary);
        if (path === "/gw/admin/installs") {
          const data = fixtureInstalls(q.get("status") ?? "active", q.get("cursor"));
          return send(200, { ...data, items: data.items.map((i) => ({ ...i, revoked: i.revoked || revoked.has(i.install_id) })) });
        }
        send(404, { error: "not found" });
      });
    },
  };
}
