import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema.js";

// Fail closed: no fallback connection string. Committing a default would leak
// credentials into git and let the service silently start against the wrong
// database. Mirrors the fail-closed pattern in ../config.ts.
const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error(
    "DATABASE_URL must be set. Format: postgresql://<user>:<password>@<host>:<port>/<database>"
  );
}

const client = postgres(connectionString, {
  max: 10,
  idle_timeout: 20,
  connect_timeout: 10,
});

export const db = drizzle(client, { schema });

export { schema };
