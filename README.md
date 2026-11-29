# HillStreet Identity OAuth foundation

This Cloudflare Worker module adapts the existing HillStreet Better Auth provider design to D1. It pins Better Auth and its OAuth provider to 1.7.29 and declares the Open Connect MCP resource. Dynamic client registration is disabled. Client management requires a signed-in user whose Better Auth ID matches the optional `IDENTITY_ADMIN_USER_ID` binding.

Run `npm ci` and `npm test` with Node 24. The tests apply the version-matched schema to disposable SQLite through the D1 adapter and verify authorization-server metadata, OIDC metadata, canonical-host enforcement, signed consent, PKCE exchange, and authorization-code replay rejection. Runtime bindings are `DB`, `BETTER_AUTH_URL` (a canonical HTTPS origin without a trailing slash), and `BETTER_AUTH_SECRET` (an independently generated secret).

## Release gates

- Apply `migrations/0001_better_auth_oauth.sql` once to the identity D1 database. It adds separate core tables alongside the legacy schema. Before release, validate code redemption and refresh-token replay under concurrency on D1.
- Set paired `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` and `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` bindings for the central sign-in page. Register the exact identity callbacks under `/api/auth/callback/`. Validate social login end to end and complete email OTP, passkeys, and passwordless factor enrollment.
- Register separate reviewed clients for HillStreet, Open Connect, Master Kanor Case, and Open Teleset. Use exact callbacks and S256 PKCE. Register the MCP client separately, with the MCP resource audience.
- Integrate authorization and callback flows in each application. Preserve existing account identifiers through an explicit issuer-and-subject mapping and retain each application's own authorization.
- Configure the Open Connect resource server to validate issuer, audience, expiration, and scopes before resolving the local identity and permissions. Verify anonymous requests receive the MCP bearer challenge and authorized sessions can initialize and list tools. Any Cloudflare Access exception must follow application-level authorization testing.
- Keep the live identity and app deployments on their existing bindings until the staged flows pass. This source package does not contain provider credentials, client registrations,.

The Worker entry point is `worker.mjs`. The earlier TypeScript and Drizzle scaffold is retained for reference in `docs/SCAFFOLD.md`. Its plugins and schema have yet to be integrated into the deployed Worker entry point.

Passkey support uses the identity hostname as its WebAuthn relying party and requires an existing identity session for enrollment. Migration `0002_identity_passkeys.sql` adds the credential store alongside the legacy passkey table. Before exposing the passkey endpoints, add enrollment and sign-in controls and verify the complete WebAuthn ceremony and OAuth continuation.
