/**
 * Drizzle Kit config — SQLite dialect for Cloudflare D1.
 * `drizzle-kit generate` (via `npm run db:generate`) emits SQL migrations
 * into ./drizzle; apply them with `npm run db:migrate:local` / `db:migrate:remote`.
 */
import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "sqlite",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
});
