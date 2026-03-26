import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./src/db/migrations",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "postgresql://astral_dev:njXcSGt7iZJM674QqR0p@157.180.104.2:54876/astral_sentinel",
  },
});
