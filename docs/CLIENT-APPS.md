# Client app integration — consuming HillStreet Identity

Every HillStreet application (open-connect, open-tgate, open-system, open-box, …) replaces its local auth with this shared service. Client apps keep **application-specific roles and profile data locally**; identity, credentials, 2FA, passkeys and sessions stay central.

## 1. Register the client

Create an OAuth client for the app (admin plugin or provider config): note `client_id`, `client_secret`, and set the app's callback URL (e.g. `https://open-connect.site/auth/callback`).

## 2. Sign-in flow (Authorization Code + PKCE)

1. Redirect the user to `https://<identity-domain>/api/auth/oauth2/authorize?client_id=…&redirect_uri=…&response_type=code&scope=openid email profile&code_challenge=…` (canonical domain pending — `auth.hillstreet.site` proposed).
2. The user authenticates ON THE IDENTITY DOMAIN (password, Google, GitHub, passkey, or email OTP — 2FA challenge applies when enabled).
3. Exchange the returned code server-side in the client app for tokens; validate the ID token against the provider JWKS.
4. Create/match the local user record by verified email or `sub`.

## 3. Session and security settings

- Client apps never store credentials — only provider tokens / local app session.
- Link users to `https://<identity-domain>/` for all security settings (2FA, passkeys, recovery codes, devices/sessions, connected accounts, authorized apps, activity). The same UI is embeddable per app if preferred.
- Revoking an identity session or an authorized app takes effect across ALL client apps by design.

## 4. Non-interactive access

Use `jwt()` bearer tokens or `apiKey()` keys for CLIs, services and integrations. Keep app secrets in Databricks secret scopes (or the client app's own vault), never in source.

## 5. Rules

- Do not attempt passkey registration on client domains (WebAuthn is domain-bound).
- Do not build shadow user stores with passwords — email + `sub` linkage only.
- Add each app origin to `TRUSTED_ORIGINS` on the identity service.
