/**
 * HillStreet Identity — Better Auth CLI entry (Node only, never bundled into
 * the Worker).
 *
 * `npm run db:generate` runs:
 *   better-auth generate --config src/auth-cli.ts
 * which loads this module in Node to introspect the Better Auth instance and
 * append the plugin tables (twoFactor, passkey, organization, admin, apiKey,
 * jwt, multiSession, emailOTP, oauthProvider, …) to src/db/schema.ts.
 *
 * A schema-only D1 stub stands in for the real binding — drizzle does not
 * touch the client at construction, and generation never executes queries.
 * A placeholder secret is injected because generation does not validate it.
 */
import { createAuth, type Env } from "./auth.js";

/** Minimal D1 surface — schema introspection only, never queried. */
class D1SchemaStub {
  prepare(): never {
    throw new Error("D1 stub — schema introspection only, never query");
  }
}

const nodeEnv: Record<string, string | undefined> =
  (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};

export const auth = createAuth({
  ...nodeEnv,
  DB: new D1SchemaStub() as unknown as Env["DB"],
  BETTER_AUTH_URL: nodeEnv.BETTER_AUTH_URL ?? "http://localhost:8787",
  BETTER_AUTH_SECRET: nodeEnv.BETTER_AUTH_SECRET ?? "cli-placeholder-secret",
} as Env);
