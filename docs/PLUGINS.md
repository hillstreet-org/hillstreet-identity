# Better Auth plugin inventory — HillStreet Identity

Reference: https://better-auth.com/docs/plugins

| Plugin | Import (src/auth.ts) | Purpose | Status |
| --- | --- | --- | --- |
| OAuth Provider | `oauthProvider` from `@better-auth/oauth-provider` | Central identity provider + SSO (OAuth 2.1 / OIDC) for all client apps | enabled — replaced by `mcp()` when `MCP_RESOURCE` env is set |
| Two Factor | `twoFactor` | TOTP, OTP, backup/recovery codes, trusted devices | enabled |
| Passkey | `passkey` | WebAuthn / FIDO2 passwordless (Face ID, Touch ID, Windows Hello, security keys) | enabled |
| Admin | `admin` | Central user administration, ban, impersonation, roles | enabled |
| Organization | `organization` | Organizations, teams, invitations, permissions | enabled |
| Multi Session | `multiSession` | Multiple concurrent device sessions + revocation | enabled |
| JWT | `jwt` | Signed identity/service tokens (bearer) | enabled |
| API Key | `apiKey` | Application and non-interactive access keys | enabled |
| Email OTP | `emailOTP` | Email-based verification + passwordless codes | enabled |
| Generic OAuth | `genericOAuth` | Additional external identity providers at runtime | on-demand — add to the plugins array when a provider beyond Google/GitHub is needed |
| Last Login Method | `lastLoginMethod` from `better-auth/plugins` | Remember previous authentication method | enabled (export verified) |
| Device Authorization | `deviceAuthorization` from `better-auth/plugins` | CLI/device authentication flow | enabled (export verified) |
| MCP | `mcp` from `@better-auth/mcp` | OAuth authorization for MCP clients (RFC 8707 resource binding, RFC 9728 metadata) | enabled via `MCP_RESOURCE` env — cannot coexist with `oauthProvider()`; it replaces it. Pair with `@better-auth/cimd` for dynamic client registration |

All 13 architecture plugins are enabled in `src/auth.ts`, with export names and import paths verified directly against the better-auth v1.7.29 source (github.com/better-auth/better-auth — `packages/*` and `src/plugins/index.ts`). Authorization is mandatory-eligibility, never score-based. The Better Auth CLI is published as npm package **`auth`** (bin `better-auth`/`auth`, formerly `@better-auth/cli`); `npm run db:generate` invokes it (via the Node-only entry `src/auth-cli.ts`).

## Known behavior notes

- Better Auth does NOT auto-challenge 2FA after social (Google/GitHub) login — org-wide MFA needs a server-side session hook (README §6).
- Passkeys are domain-bound to the identity domain (RP_ID); cross-domain sharing is impossible by WebAuthn design.
- Trusted-device trust is part of the twoFactor plugin, not separate.
- Licensing: every package used is MIT at v1.7.29 — $0 self-hosted. Better Auth *premium* features (e.g. SAML/OIDC enterprise SSO) require a license; nothing in this architecture uses them.
