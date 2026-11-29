# Deployment — HillStreet Identity

Public endpoint: the Worker's `*.workers.dev` subdomain immediately; the canonical identity domain (pending decision — `auth.hillstreet.site` proposed vs `identity.hillstreet.space` originally planned) once a custom domain/route is attached. Entirely Cloudflare-hosted: no Docker, no Railway, no Zeabur.

## 1. Platform mapping

| Platform | Responsibility |
| --- | --- |
| GitHub (`hillstreet-ph/hillstreet-identity`) | Source, CI (typecheck/build/`wrangler deploy --dry-run` bundle smoke), releases |
| Cloudflare Workers | Auth runtime (free tier, `nodejs_compat` for scrypt) |
| Cloudflare D1 (`hillstreet-identity-db`) | Identity database — authoritative for users, sessions, OAuth state (KV is never authoritative for security-critical state) |
| Cloudflare Workers Assets | Login / Account & Security UI from `./public` |
| Cloudflare Turnstile / Access / WAF | Bot protection, private admin protection, application firewall (optional add-ons) |
| Resend (free tier) | Transactional email (verification, reset, OTP codes) — required because Cloudflare's own Workers email sending only delivers to verified addresses |
| Sentry (free tier) | Error and security-event monitoring (`SENTRY_DSN`, `@sentry/cloudflare`, errors only) |
| Databricks | Analytics mirror only — sanitized operational events only (never passwords, recovery codes, OAuth secrets or tokens). Mirror into the `hillstreet` catalog as volume files once live |

## 2. Configuration

* Non-secret vars: `wrangler.jsonc` `[vars]` — `BETTER_AUTH_URL`, `TRUSTED_ORIGINS`, `REQUIRE_EMAIL_VERIFICATION`, `REQUIRE_MFA`.
* Secrets: `wrangler secret put <NAME>` — `BETTER_AUTH_SECRET` (required), `RESEND_API_KEY`, `EMAIL_FROM`, `GOOGLE_CLIENT_ID/SECRET`, `GITHUB_CLIENT_ID/SECRET`, `SENTRY_DSN`, optional `MCP_RESOURCE` + `MCP_LOGIN_PAGE` + `MCP_CONSENT_PAGE`, optional `RP_ID`.
* Local dev: copy `.env.example` to `.dev.vars` (wrangler reads it automatically; never commit it).

Rules: secrets only in Cloudflare or the local `.dev.vars` — never in the repo, chat, or workspace files (org standard).

## 3. First deploy (Cloudflare Workers + D1)

1. `npm install`.
2. `npx wrangler d1 create hillstreet-identity-db` — paste the printed `database_id` into `wrangler.jsonc` (replacing `REPLACE_WITH_D1_DATABASE_ID`).
3. `npm run db:generate` — the Better Auth CLI (Node entry `src/auth-cli.ts`) appends the plugin tables to `src/db/schema.ts`, and drizzle-kit writes SQL migrations into `./drizzle`. Review them — never apply blind. Plugin tables include organization, twoFactor, passkey, apiKey, oauth tables, and the 2FA trust-device records.
4. `npm run db:migrate:local` then `npm run dev` — verify locally at `http://localhost:8787`.
5. `npm run db:migrate:remote` then `npm run deploy`.
6. Attach the canonical domain once decided (Workers custom domain/route), add it to the WAF allow-list per the cloudflare-waf-allowlist skill, and optionally Turnstile + Access.
7. Verify (below), then register client applications (see `CLIENT-APPS.md`).

## 4. Verification checklist (run after every deploy)

* `GET /health` → `{"status":"ok","service":"hillstreet-identity"}`
* `GET /.well-known/openid-configuration` → issuer = the canonical domain (OAuth Provider plugin discovery)
* Email sign-up → verification email → sign-in round-trip (needs `RESEND_API_KEY`)
* Password registration + password verification (exercises the scrypt path — see §5)
* Enable 2FA (TOTP), add a passkey, list/revoke a session (Account & Security UI flows)
* Client-app OAuth round-trip: authorize → code → token → JWKS validation
* Cloudflare dashboard → Workers observability: confirm CPU per auth request stays within the free 10 ms allowance

## 5. scrypt / free-tier CPU acceptance (production gate)

Better Auth hashes passwords with scrypt (Node crypto, enabled here via `nodejs_compat`). Workers Free allows **10 ms CPU per invocation**, and `wrangler dev` is not a faithful CPU-limit measurement — validate in the real runtime before accepting production users: sign-up (hash), sign-in (verify), password reset, and concurrent auth requests, watched in Workers observability, plus D1 reads/writes per auth flow vs the daily 5M reads / 100k writes free quotas.

If the limit is exceeded: **do not weaken the hashing parameters** — the fallback ladder is (a) reduce non-essential CPU work in the request path, (b) Workers Paid for this single service, (c) revert to the previous Zeabur/Postgres scaffold (git history).

## 6. Rollback

`wrangler deployments list` / `wrangler rollbacks` redeploy a previous Worker version. Database changes are additive (Better Auth migration discipline: generate → review → apply); never run destructive SQL without a verified backup — export D1 with `wrangler d1 export` (optionally into R2 per the encrypted-backup policy).

## 7. Known gaps (carried from the approved architecture)

* **Mandatory MFA after social login is NOT automatic** — Better Auth does not enforce the 2FA challenge after Google/GitHub login. Org-wide MFA requires the server-side session hook (see README §6); deliberately deferred to avoid lockouts before recovery codes are distributed.
* **Supabase user migration blocked** — the Supabase org is paused on unpaid invoices. Once restored, export `auth.users` and import via the admin API (forced reset or email-matched social linking).
* **Canonical domain not yet decided** — all OAuth app registration, DNS and passkey configuration is blocked on choosing `auth.hillstreet.site` vs `identity.hillstreet.space`.
* **CI typecheck is the compile gate** — Node is unavailable on Databricks compute, so the scaffold is validated by the repo's `ci` workflow (typecheck + build + wrangler dry-run bundle smoke), not locally. Check the Actions tab after the first push; the workflow file itself must be committed once via the GitHub web editor (connector cannot push `.github/workflows/*`).
