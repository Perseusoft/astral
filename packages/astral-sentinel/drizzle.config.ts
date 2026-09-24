import { defineConfig } from "drizzle-kit";

// Fail closed: no fallback connection string. A committed default would leak
// real credentials into git and silently point migrations at the wrong
// database. Mirrors the fail-closed pattern in src/config.ts.
const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error(
    "DATABASE_URL must be set to run drizzle-kit. Format: postgresql://<user>:<password>@<host>:<port>/<database>"
  );
}

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./src/db/migrations",
  dialect: "postgresql",
  dbCredentials: {
    url: databaseUrl,
  },
});
