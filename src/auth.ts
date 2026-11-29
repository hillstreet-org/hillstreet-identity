/**
 * HillStreet Identity — Better Auth configuration (Cloudflare Workers + D1).
 *
 * All configuration is binding/environment-driven (see .env.example and
 * wrangler.jsonc). No secrets in source. Central identity provider for every
 * HillStreet application (open-connect, open-tgate, open-system, open-box,
 * and future clients) via the OAuth Provider plugin (OAuth 2.1 / OpenID
 * Connect).
 *
 * In Workers, vars and secrets arrive on the request `env` object (not
 * process.env), so the Better Auth instance is built per `env` and cached
 * (getAuth). The Node CLI path (npm run db:generate) uses src/auth-cli.ts.
 */
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";

import {
  admin,
  deviceAuthorization,
  emailOTP,
  jwt,
  lastLoginMethod,
  multiSession,
  organization,
  twoFactor,
} from "better-auth/plugins";
import { apiKey } from "@better-auth/api-key";
import { mcp } from "@better-auth/mcp";
import { oauthProvider } from "@better-auth/oauth-provider";
import { passkey } from "@better-auth/passkey";

import * as schema from "./db/schema.js";

// ---------------------------------------------------------------- environment

/** Worker bindings: D1 database `DB` plus vars/secrets (see wrangler.jsonc). */
export interface Env {
  DB: D1Database;
  BETTER_AUTH_URL: string;
  BETTER_AUTH_SECRET?: string;
  RP_ID?: string;
  TRUSTED_ORIGINS?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  REQUIRE_EMAIL_VERIFICATION?: string;
  REQUIRE_MFA?: string;
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
  MCP_RESOURCE?: string;
  MCP_LOGIN_PAGE?: string;
  MCP_CONSENT_PAGE?: string;
  SENTRY_DSN?: string;
}

/** Read a string var/secret from a Worker env (or a Node env record). */
const e = (env: Record<string, unknown>, name: string, fallback = ""): string => {
  const value = env[name];
  return typeof value === "string" ? value : fallback;
};
const bool = (env: Record<string, unknown>, name: string): boolean =>
  e(env, name).toLowerCase() === "true";

// ------------------------------------------------------------------- email
// Transactional email via the Resend HTTP API (free tier) — Cloudflare's own
// email sending only delivers to verified addresses, so public verification
// and password-reset mail must go through Resend. Without RESEND_API_KEY,
// emails are logged instead of sent — sign-up and password reset still work
// locally, but nothing is deliverable in production.
export async function sendEmail(
  env: Record<string, unknown>,
  to: string,
  subject: string,
  text: string,
): Promise<void> {
  const secret = e(env, "RESEND_API_KEY");
  if (!secret) {
    console.log(`[email:log-only] to=${to} subject=${subject}\n${text}`);
    return;
  }
  const from = e(env, "EMAIL_FROM", "HillStreet Identity <onboarding@resend.dev>");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secret}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ from, to: [to], subject, text }),
  });
  if (!response.ok) {
    throw new Error(`Email delivery failed: ${response.status}`);
  }
}

// ------------------------------------------------------------------ provider
// MCP_RESOURCE switches the OAuth provider into MCP-authorization mode
// (RFC 8707 resource binding, RFC 9728 metadata). The MCP plugin cannot be
// combined with a separate oauthProvider() — it replaces it when configured.

// ----------------------------------------------------------- Better Auth

export function createAuth(env: Env) {
  const secret = e(env, "BETTER_AUTH_SECRET");
  const baseURL = e(env, "BETTER_AUTH_URL");
  if (!secret) {
    throw new Error(
      "HillStreet Identity requires BETTER_AUTH_SECRET. Set it with: " +
        "wrangler secret put BETTER_AUTH_SECRET (or add it to .dev.vars locally).",
    );
  }

  const db = drizzle(env.DB, { schema });

  const providerPlugin = e(env, "MCP_RESOURCE")
    ? mcp({
        resource: e(env, "MCP_RESOURCE"),
        loginPage: e(env, "MCP_LOGIN_PAGE", "/login"),
        consentPage: e(env, "MCP_CONSENT_PAGE", "/consent"),
      })
    : oauthProvider();

  return betterAuth({
    baseURL,
    secret,
    database: drizzleAdapter(db, { provider: "sqlite" }),

    trustedOrigins: e(env, "TRUSTED_ORIGINS")
      .split(",")
      .map((o) => o.trim())
      .filter(Boolean),

    emailAndPassword: {
      enabled: true,
      requireEmailVerification: bool(env, "REQUIRE_EMAIL_VERIFICATION"),
      minPasswordLength: 10,
      sendResetPassword: async ({ user, url }) => {
        await sendEmail(env, user.email, "Reset your HillStreet Identity password", `Reset: ${url}`);
      },
    },

    socialProviders: {
      ...(e(env, "GOOGLE_CLIENT_ID")
        ? {
            google: {
              clientId: e(env, "GOOGLE_CLIENT_ID"),
              clientSecret: e(env, "GOOGLE_CLIENT_SECRET"),
            },
          }
        : {}),
      ...(e(env, "GITHUB_CLIENT_ID")
        ? {
            github: {
              clientId: e(env, "GITHUB_CLIENT_ID"),
              clientSecret: e(env, "GITHUB_CLIENT_SECRET"),
            },
          }
        : {}),
    },

    // email verification deliverable
    emailVerification: {
      sendOnSignUp: true,
      sendVerificationEmail: async ({ user, url }) => {
        await sendEmail(env, user.email, "Verify your HillStreet Identity", `Confirm: ${url}`);
      },
    },

    plugins: [
      // Central SSO: this service becomes the OAuth 2.1 / OIDC identity provider
      // for all registered client applications.
      providerPlugin,

      // Two-factor: TOTP authenticator apps + OTP + backup (recovery) codes.
      // NOTE: Better Auth does not automatically challenge 2FA after social
      // login — see README "Mandatory MFA policy" for the server-side enforcement
      // hook if org-wide MFA is required.
      twoFactor({
        totpOptions: { issuer: "HillStreet Identity" },
      }),

      // Passkeys: WebAuthn / FIDO2 (Face ID, Touch ID, Windows Hello, Android,
      // security keys, device PIN). Passkeys are domain-bound — they live on the
      // identity domain only; client apps authenticate here, never register keys.
      passkey({
        rpID: e(env, "RP_ID", baseURL ? new URL(baseURL).hostname : "localhost"),
        rpName: "HillStreet Identity",
      }),

      // Central user administration (ban, impersonate, list/create users, roles).
      admin(),

      // Organizations, teams, invitations and permissions for client apps.
      organization(),

      // Multiple concurrent sessions per user (device separation + revocation).
      multiSession(),

      // Remember the previous authentication method (password vs social).
      lastLoginMethod(),

      // CLI / device login flow (device codes, approval, polling).
      deviceAuthorization(),

      // Signed identity and service tokens for API/machine access.
      jwt(),

      // Application and API keys (for non-interactive integrations).
      apiKey(),

      // Email-based one-time codes (passwordless + verification flows).
      emailOTP({
        otpLength: 6,
        expiresIn: 10 * 60,
        sendVerificationOTP: async ({ email, otp }) => {
          await sendEmail(env, email, "Your HillStreet Identity code", `Your verification code is ${otp}`);
        },
      }),

      // Additional external identity providers beyond Google/GitHub: enable the
      // genericOAuth plugin on demand (docs/PLUGINS.md) — it requires a provider
      // config object, so it is not instantiated with no providers configured.
    ],

    advanced: {
      cookiePrefix: "hsid",
    },

    // ------------------------------------------------------- mandatory MFA (draft)
    // Off by default (REQUIRE_MFA=false). When enabled, no session may be created
    // for a user without 2FA — this covers social (Google/GitHub) sign-in too,
    // which Better Auth does not otherwise challenge. WARNING: enabling this
    // locks out every account that has not set up 2FA; distribute recovery
    // codes first. Enable 2FA for all administrators before flipping the flag.
    databaseHooks: {
      session: {
        create: {
          before: async (session) => {
            if (!bool(env, "REQUIRE_MFA")) return;
            const user = await db.query.user.findFirst({
              where: eq(schema.user.id, session.userId),
            });
            if (user && !(user as { twoFactorEnabled?: boolean }).twoFactorEnabled) {
              throw new Error(
                "MFA_REQUIRED: enable two-factor authentication before signing in " +
                  "(Account & Security → Two-factor authentication).",
              );
            }
          },
        },
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;

// One Better Auth instance per Worker env, cached for the isolate's lifetime.
const cache = new WeakMap<Env, Auth>();

export function getAuth(env: Env): Auth {
  let instance = cache.get(env);
  if (!instance) {
    instance = createAuth(env);
    cache.set(env, instance);
  }
  return instance;
}

export type Session = Auth["$Infer"]["Session"];
