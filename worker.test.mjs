import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { betterAuth } from "better-auth";
import { testUtils } from "better-auth/plugins";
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
  if (process.env.IDENTITY_SCHEMA_FIXTURE) {
    sqlite.exec(readFileSync(process.env.IDENTITY_SCHEMA_FIXTURE, "utf8"));
  }
  sqlite.exec(readFileSync(new URL("./migrations/0001_better_auth_oauth.sql", import.meta.url), "utf8"));
  sqlite.exec(readFileSync(new URL("./migrations/0002_identity_passkeys.sql", import.meta.url), "utf8"));
  const migration = await getMigrations(identityOptions(env));
  assert.deepEqual(migration.toBeCreated, []);
  assert.deepEqual(migration.toBeAdded, []);
  assert.deepEqual(migration.toBeAddedIndexes, []);
  assert.deepEqual(sqlite.prepare("PRAGMA foreign_key_check").all(), []);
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

test("rejects unsigned consent and renders configured social providers", async () => {
  const invalid = await worker.fetch(new Request(origin + "/consent?client_id=fake"), env);
  assert.equal(invalid.status, 400);
  const login = await worker.fetch(new Request(origin + "/sign-in"), {
    ...env, GOOGLE_CLIENT_ID: "fixture", GOOGLE_CLIENT_SECRET: "fixture",
  });
  assert.equal(login.status, 200);
  assert.match(await login.text(), /Continue with Google/);
});

test("issues and exchanges a consented authorization code with PKCE", async () => {
  const options = identityOptions(env);
  const fixtureAuth = betterAuth({ ...options, plugins: [...options.plugins, testUtils()] });
  const { test: fixture } = await fixtureAuth.$context;
  const user = await fixture.saveUser(fixture.createUser({ email: "oauth-fixture@example.test" }));
  const { headers } = await fixture.login({ userId: user.id });
  const callback = "https://client.example.test/callback";
  const adminAuth = betterAuth(identityOptions({ ...env, IDENTITY_ADMIN_USER_ID: user.id }));
  const client = await adminAuth.api.adminCreateOAuthClient({
    headers,
    body: {
      client_name: "MCP fixture",
      redirect_uris: [callback],
      token_endpoint_auth_method: "none",
      require_pkce: true,
      scope: "openid mcp:connect",
      resources: ["https://open-connect.site/mcp"],
    },
  });
  const verifier = "local-pkce-verifier-with-enough-characters-1234";
  const query = new URLSearchParams({
    client_id: client.client_id,
    redirect_uri: callback,
    response_type: "code",
    scope: "openid mcp:connect",
    resource: "https://open-connect.site/mcp",
    state: "fixture-state",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
  });
  const authorizeUrl = origin + "/api/auth/oauth2/authorize?" + query;
  const anonymous = await worker.fetch(new Request(authorizeUrl, { headers: { accept: "text/html" } }), env);
  assert.equal(anonymous.status, 302);
  assert.equal(new URL(anonymous.headers.get("location"), origin).pathname, "/sign-in");
  const authorize = await worker.fetch(new Request(authorizeUrl, {
    headers: new Headers([...headers, ["accept", "text/html"]]),
  }), env);
  assert.equal(authorize.status, 302, await authorize.text());
  const consentUrl = new URL(authorize.headers.get("location"), origin);
  assert.equal(consentUrl.pathname, "/consent");
  assert.equal((await worker.fetch(new Request(consentUrl, { headers }), env)).status, 200);
  const approval = await worker.fetch(new Request(origin + "/api/auth/oauth2/consent", {
    method: "POST",
    headers: new Headers([...headers, ["content-type", "application/json"], ["origin", origin]]),
    body: JSON.stringify({ accept: true, oauth_query: consentUrl.search.slice(1) }),
  }), env);
  assert.equal(approval.status, 200);
  const result = new URL((await approval.json()).url);
  assert.equal(result.origin + result.pathname, callback);
  assert.equal(result.searchParams.get("state"), "fixture-state");
  const exchange = () => worker.fetch(new Request(origin + "/api/auth/oauth2/token", {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "authorization_code", client_id: client.client_id,
      code: result.searchParams.get("code"), redirect_uri: callback, code_verifier: verifier,
      resource: "https://open-connect.site/mcp",
    }),
  }), env);
  const token = await exchange();
  const tokens = await token.json();
  assert.equal(token.status, 200, JSON.stringify(tokens));
  assert.ok(tokens.access_token);
  assert.ok(tokens.id_token);
  const claims = JSON.parse(Buffer.from(tokens.access_token.split(".")[1], "base64url"));
  assert.ok([claims.aud].flat().includes("https://open-connect.site/mcp"));
  assert.equal(claims.sub, user.id);
  assert.ok(claims.scope.split(" ").includes("mcp:connect"));
  const replay = await exchange();
  assert.equal(replay.status, 400);
});

test("issues passkey options for the configured origin and protects enrollment", async () => {
  const options = await worker.fetch(new Request(origin + "/api/auth/passkey/generate-authenticate-options"), env);
  assert.equal(options.status, 200);
  const challenge = await options.json();
  assert.equal(challenge.rpId, new URL(origin).hostname);
  assert.equal(challenge.userVerification, "required");
  const enrollment = await worker.fetch(new Request(origin + "/api/auth/passkey/generate-register-options"), env);
  assert.equal(enrollment.status, 401);
});

test("renders passkey enrollment only for a signed-in identity user", async () => {
  const endpoint = origin + "/security";
  const anonymous = await worker.fetch(new Request(endpoint), env);
  assert.equal(anonymous.status, 401);
  assert.doesNotMatch(await anonymous.text(), /id="add-passkey"/);

  const options = identityOptions(env);
  const fixtureAuth = betterAuth({ ...options, plugins: [...options.plugins, testUtils()] });
  const { test: fixture } = await fixtureAuth.$context;
  const user = await fixture.saveUser(fixture.createUser({ email: "passkey-fixture@example.test" }));
  const { headers } = await fixture.login({ userId: user.id });
  const page = await worker.fetch(new Request(endpoint, { headers }), env);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("cache-control"), "no-store");
  assert.match(await page.text(), /Add a passkey/);
  const challenge = await worker.fetch(new Request(origin + "/api/auth/passkey/generate-register-options", { headers }), env);
  assert.equal(challenge.status, 200);
  assert.equal((await challenge.json()).rp.id, new URL(origin).hostname);
});
