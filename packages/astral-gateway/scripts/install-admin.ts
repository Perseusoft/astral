#!/usr/bin/env bun
/**
 * Revoke, restore and list installs straight against the metering database.
 *
 * The HTTP routes under `/v1/install` do the same things, but they only exist
 * when the operator configured `GATEWAY_ADMIN_TOKEN`. Revocation is the part of
 * this design that makes identity worth having, so it must not depend on a
 * variable someone forgot to set — this script needs nothing but the SQLite file
 * and a shell on the host.
 *
 * Usage (from packages/astral-gateway):
 *
 *   bun run scripts/install-admin.ts list [limit]
 *   bun run scripts/install-admin.ts revoke <install_id> [reason…]
 *   bun run scripts/install-admin.ts restore <install_id>
 *
 * Honours GATEWAY_METERING_DB, defaulting to the same ./data/metering.sqlite the
 * server uses. Safe to run while the gateway is live: every statement is a single
 * autocommitted write and the database is in WAL mode.
 */

import { MeteringStore } from "../src/metering/store.js";

const dbPath = (process.env.GATEWAY_METERING_DB ?? "./data/metering.sqlite").trim();
const [command, ...rest] = process.argv.slice(2);

function usage(): never {
  console.error(
    [
      "usage:",
      "  bun run scripts/install-admin.ts list [limit]",
      "  bun run scripts/install-admin.ts revoke <install_id> [reason…]",
      "  bun run scripts/install-admin.ts restore <install_id>",
      "",
      `database: ${dbPath} (override with GATEWAY_METERING_DB)`,
    ].join("\n")
  );
  process.exit(2);
}

// autoCleanup off: a one-shot script has no business holding a 6-hourly timer.
const store = new MeteringStore({ path: dbPath, autoCleanup: false });

function iso(ms: number | null): string {
  return ms ? new Date(ms).toISOString().replace("T", " ").slice(0, 19) : "—";
}

try {
  switch (command) {
    case "list": {
      const limit = rest[0] ? parseInt(rest[0], 10) : 50;
      const counts = store.installCounts();
      console.log(`${counts.total} installs, ${counts.revoked} revoked · ${dbPath}\n`);
      console.log(
        ["install_id", "reqs", "today", "ip_hash", "last_seen", "revoked"].join("\t")
      );
      for (const row of store.recentInstalls(isNaN(limit) ? 50 : limit)) {
        console.log(
          [
            row.install_id,
            row.request_count,
            store.deviceCount(`inst:${row.install_id}`),
            row.created_ip_hash || "—",
            iso(row.last_seen_at),
            row.revoked_at ? `${iso(row.revoked_at)} (${row.revoked_reason ?? ""})` : "—",
          ].join("\t")
        );
      }
      break;
    }

    case "revoke": {
      const id = rest[0];
      if (!id) usage();
      const reason = rest.slice(1).join(" ") || "revoked by operator";
      if (!store.revokeInstall(id, reason)) {
        console.error(`no such install: ${id}`);
        process.exit(1);
      }
      console.log(`revoked ${id}: ${reason}`);
      console.log("Takes effect on that install's next request.");
      // The honest limit, printed where the decision is made rather than buried
      // in a document: this ends a credential, not a person.
      console.log(
        "Note: whoever held it can enrol again, bounded by GATEWAY_ENROLL_PER_IP_DAY."
      );
      break;
    }

    case "restore": {
      const id = rest[0];
      if (!id) usage();
      if (!store.restoreInstall(id)) {
        console.error(`no such install: ${id}`);
        process.exit(1);
      }
      console.log(`restored ${id}`);
      break;
    }

    default:
      usage();
  }
} finally {
  store.close();
}
