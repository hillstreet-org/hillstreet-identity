# HillStreet Identity

Centralized authentication, authorization and account-management service for every HillStreet website and application (open-connect, open-tgate, open-system, open-box, and future clients) — one shared identity like a Google/Microsoft Account, powered by [Better Auth](https://better-auth.com).

**Status:** scaffolded and configuration-complete. Not yet deployed — see [§8 Deployment runbook](#8-deployment-runbook) for the remaining one-time provider actions.

---

## 1. Capabilities

| Capability | Implementation | State |
| --- | --- | --- |
| Email + password | Core (`emailAndPassword`) | ✅ configured |
| Google OAuth | `socialProviders.google` | ✅ configured (needs client IDs — §8.3) |
| GitHub OAuth | `socialProviders.github` | ✅ configured (needs client IDs — §8.3) |
| Central SSO (OAuth 2.1 / OIDC provider) | `oauthProvider()` plugin | ✅ configured |
| Two-factor (TOTP + OTP + recovery codes) | `twoFactor()` plugin | ✅ configured |
| Passkeys (WebAuthn / FIDO2) | `passkey()` plugin | ✅ configured |
| Passwordless | passkeys + `emailOTP()` | ✅ configured |
| Email verification | `sendVerificationEmail` | ✅ wired via Resend integration in `src/auth.ts` (needs `RESEND_API_KEY` — §8.5) |
| Password recovery | `sendResetPasswordEmail` | ✅ wired via Resend integration in `src/auth.ts` |
| Recovery codes | twoFactor backup codes | ✅ configured |
| Trusted devices | multiSession + twoFactor trust | ✅ configured |
| Session management | core + `multiSession()` | ✅ configured |
| Connected accounts / linking | core accounts API | ✅ configured |
| Role-based access | `admin()` + `organization()` | ✅ configured |
| Security audit trail | server logs + Sentry + admin plugin (§8.6) | ✅ configured |
| Multiple client applications | `oauthProvider()` + `TRUSTED_ORIGINS` | ✅ configured |
| JWT / service tokens | `jwt()` plugin | ✅ configured |
| API keys | `apiKey()` plugin | ✅ configured |

All remaining proposal plugins are now enabled, with export names verified against the Better Auth v1.7.29 source: `lastLoginMethod`, `deviceAuthorization`, `apiKey`, `emailOTP`, `jwt`, and `mcp` (activated by the `MCP_RESOURCE` env switch — it replaces `oauthProvider()` when set, per the plugin's own constraint). Only `genericOAuth` is enable-on-demand for providers beyond Google/GitHub — see `docs/PLUGINS.md`.

## 2. Stack

Cloudflare Workers (TypeScript, `nodejs_compat`) · Hono (HTTP) · Better Auth v1.7 (auth core + plugins; D1 state via Drizzle ORM, sqlite dialect) · Workers Assets (login/account UI from `./public`) · Cloudflare free tier end-to-end — no Docker, no Railway, no Zeabur, no per-user license cost.

## 3. Repository layout

```
src/                     TypeScript Worker source (commands run from repo root)
src/auth.ts              Better Auth factory (createAuth/getAuth) + all plugins + Resend email — env-driven, no secrets
src/auth-cli.ts          Node-only entry for the Better Auth CLI (npm run db:generate) — never bundled into the Worker
src/index.ts             Hono Worker: /api/auth/*, /health (UI served by Workers Assets)
src/db/schema.ts         Core sqlite/D1 tables — plugin tables added by npm run db:generate
public/index.html        Account & Security UI (Profile → Settings → Security panels)
wrangler.jsonc           Cloudflare Worker config: D1 binding, assets, vars, nodejs_compat
package.json             Dependencies + scripts (dev, deploy, db:generate, db:migrate:*)
drizzle.config.ts        SQLite/D1 migration tooling config
tsconfig.json            TypeScript build config
.env.example             Template for .dev.vars (local) and wrangler secrets (production)
.github/workflows/ci.yml typecheck + build + wrangler bundle smoke (commit via web editor — connector cannot write workflows)
docs/                    DEPLOYMENT.md, CLIENT-APPS.md, PLUGINS.md
```

## 4. Local development

```
cp .env.example .dev.vars   # fill BETTER_AUTH_SECRET (openssl rand -base64 32)
npm install
npm run db:generate    # core + plugin tables (better-auth generate + drizzle-kit, sqlite dialect)
npm run db:migrate:local  # apply migrations to the local (miniflare-simulated) D1
npm run dev            # http://localhost:8787 (wrangler dev)
```

## 5. How client apps consume HillStreet Identity

1. In the client app, register an OAuth client (via the admin plugin or provider config).
2. Sign-in: redirect the user to `https://<identity-domain>/api/auth/oauth2/authorize?client_id=…&redirect_uri=…&response_type=code&scope=openid` (canonical domain pending decision — `auth.hillstreet.site` proposed).
3. Exchange the code server-side; validate ID tokens against the provider's JWKS.
4. Client apps keep **application-specific roles** locally; identity stays central. Passkeys/2FA always happen on the identity domain — client sites never store credentials.

For non-interactive integration (CLIs, services), use the `jwt()` bearer tokens or `apiKey()`.

## 6. Mandatory MFA policy (important)

Better Auth **does not automatically enforce the 2FA challenge after Google/GitHub social login**. The enforcement hook is implemented in `src/auth.ts` (`databaseHooks.session.create.before`): when `REQUIRE_MFA=true`, any new session for a user without `twoFactorEnabled` set is rejected — social logins included. It is **off by default** (`REQUIRE_MFA=false`): enabling it locks out every account that has not set up 2FA, so distribute recovery codes and enable 2FA for all administrators first, then set the variable in the deploy platform.

## 7. Passkey domain-binding

Passkeys are bound to the identity domain (the relying party, `RP_ID`; canonical domain pending decision — `auth.hillstreet.site` proposed vs `identity.hillstreet.space` originally planned). All passkey registration and authentication happen **on the identity domain only**; client apps receive the resulting session via OAuth. Never attempt to share passkey credentials across unrelated domains — it cannot work with WebAuthn.

## 8. Deployment runbook (one-time actions)

**Blocked on user authorization (all are 30-second UI actions):**

1. **GitHub repo** — ✅ done 2026-11-29: repo created and scaffold pushed. One manual step remains: commit `.github/workflows/ci.yml` via the web editor (the connector cannot push workflow files).
2. **D1 database** — `wrangler d1 create hillstreet-identity-db`, paste the printed `database_id` into `wrangler.jsonc` (replacing the placeholder), then `npm run db:generate && npm run db:migrate:remote` to build the schema.
3. **⚠️ scrypt CPU acceptance gate (do this BEFORE real users)** — Workers Free allows 10 ms CPU per invocation. Validate password registration, verification, reset and concurrent sign-ins inside the actual runtime (`wrangler dev` measures local, production behavior differs — check Cloudflare observability). Do **not** weaken password hashing to fit the limit: if it fails, fall back to the previous Zeabur/Postgres plan or a paid Workers plan instead. See `docs/DEPLOYMENT.md` §5.
4. **Secrets** — `wrangler secret put BETTER_AUTH_SECRET` (required), plus `RESEND_API_KEY`, `EMAIL_FROM`, `GOOGLE_CLIENT_ID/SECRET`, `GITHUB_CLIENT_ID/SECRET`, `SENTRY_DSN` as they become available. Non-secret vars go in `wrangler.jsonc` `[vars]`.
5. **OAuth apps for the identity domain** (after the canonical domain is decided): Google Cloud Console → Credentials → OAuth client → authorized origin; GitHub → Developer settings → OAuth Apps → callback `https://<identity-domain>/api/auth/oauth/google` / `github` per Better Auth docs.
6. **DNS / route** — the Worker is reachable at its `*.workers.dev` subdomain immediately; add a custom domain or route for the canonical identity hostname once decided, add the hostname to the Cloudflare WAF allow-list (see the cloudflare-waf-allowlist skill), and optionally Turnstile in front of sign-up (Better Auth `captcha` plugin available). Cloudflare Access can protect an admin route.
7. **Transactional email** — sign up for Resend free tier and set `RESEND_API_KEY` + `EMAIL_FROM` (delivery is implemented in `src/auth.ts`; without a key, email flows log only). Cloudflare's own Workers email sending only delivers to verified addresses, so public verification/recovery mail must go through Resend.
8. **Observability** — create a Sentry project (free tier) and set `SENTRY_DSN`. The Worker initializes `@sentry/cloudflare` automatically when the variable is present (errors only, no traces) and reports unhandled route errors; without it, Sentry is a no-op. Surface the audit trail via the admin plugin list endpoints.
9. **Supabase user migration** — **blocked**: the Supabase org is paused on unpaid invoices. Once restored, export `auth.users` (emails + password hashes re-issue forced reset or social-link matching by email) and import via a one-off script against this service's admin API.

## 9. Costs

Better Auth: $0 for every feature above (MIT). The whole runtime sits on Cloudflare free tiers — Workers (100k requests/day, 10 ms CPU), D1 (5M reads / 100k writes per day, 5 GB), Workers Assets, Turnstile, Access — plus Resend free (100 emails/day, 3k/month). Only domain renewals and usage beyond the free allowances can ever cost anything; per the zero-cost policy the service must fail securely at quota rather than auto-upgrade.

## 10. Databricks integration (HillHouse)

The identity database itself is NOT in Databricks (Quota: keep it thin). Databricks' role is analytics/mirroring: once live, scheduled syncs can mirror `user`/`session`/audit tables into a `hillstreet.identity` schema as files in a managed volume (volumes don't count against metastore table quota) for reporting. See `STORAGE_AND_AUTOMATION_STANDARD.md`.
