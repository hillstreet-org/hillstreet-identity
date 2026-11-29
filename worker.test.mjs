import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { getMigrations } from "better-auth/db/migration";
import worker, { identityOptions } from "./worker.mjs";

const sqlite = new DatabaseSync(":memory:");

const origin = "https://identity-test.example";
const env = {
  BETTER_AUTH_URL: origin,
  BETTER_AUTH_SECRET: "test-only-secret-do-not-use-in-a-deployment",
  DB: {
    prepare(sql) {
      return { bind(...args) {
        return { async all() {
          const statement = sqlite.prepare(sql);
          const columns = statement.columns();
          if (columns.length) return { results: statement.all(...args), meta: { changes: 0 } };
          const result = statement.run(...args);
          return { results: [], meta: { changes: result.changes, last_row_id: result.lastInsertRowid } };
        } };
      } };
    },
  },
};

before(async () => {
  const migration = await getMigrations(identityOptions(env));
  await migration.runMigrations();
});
after(() => sqlite.close());

test("publishes authorization-code OAuth metadata with S256", async () => {
  const response = await worker.fetch(
    new Request(origin + "/.well-known/oauth-authorization-server/api/auth"), env,
  );
  assert.equal(response.status, 200);
  const metadata = await response.json();
  assert.equal(metadata.authorization_endpoint, origin + "/api/auth/oauth2/authorize");
  assert.equal(metadata.token_endpoint, origin + "/api/auth/oauth2/token");
  assert.deepEqual(metadata.code_challenge_methods_supported, ["S256"]);
  assert.ok(metadata.scopes_supported.includes("mcp:connect"));
});

test("publishes OpenID discovery with a signing key endpoint", async () => {
  const response = await worker.fetch(
    new Request(origin + "/api/auth/.well-known/openid-configuration"), env,
  );
  assert.equal(response.status, 200);
  const metadata = await response.json();
  assert.equal(metadata.jwks_uri, origin + "/api/auth/jwks");
});

test("rejects requests on a different origin", async () => {
  const response = await worker.fetch(
    new Request("https://other.example/api/auth/jwks"), env,
  );
  assert.equal(response.status, 421);
});
