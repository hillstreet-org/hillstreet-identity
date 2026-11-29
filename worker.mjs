import { betterAuth } from "better-auth";
import { jwt } from "better-auth/plugins";
import { passkey } from "@better-auth/passkey";
import {
  oauthProvider,
  oauthProviderAuthServerMetadata,
  oauthProviderOpenIdConfigMetadata,
} from "@better-auth/oauth-provider";
import { D1Dialect } from "kysely-d1";
import { accountSecurity, consent, screenScript, signIn } from "./screens.mjs";

export const mcpResource = "https://open-connect.site/mcp";

export function identityOptions(env) {
  const origin = new URL(env.BETTER_AUTH_URL);
  if (origin.protocol !== "https:" || origin.href !== origin.origin + "/") {
    throw new Error("BETTER_AUTH_URL must be an HTTPS origin");
  }
  if (!env.DB || (env.BETTER_AUTH_SECRET?.length ?? 0) < 32) {
    throw new Error("Identity database and signing secret are required");
  }

  const socialProviders = {};
  for (const provider of ["google", "github"]) {
    const clientId = env[provider.toUpperCase() + "_CLIENT_ID"];
    const clientSecret = env[provider.toUpperCase() + "_CLIENT_SECRET"];
    if (Boolean(clientId) !== Boolean(clientSecret)) throw new Error("Incomplete OAuth provider configuration");
    if (clientId) socialProviders[provider] = { clientId, clientSecret };
  }

  return {
    socialProviders,
    appName: "HillStreet Identity",
    baseURL: origin.origin,
    secret: env.BETTER_AUTH_SECRET,
    database: { dialect: new D1Dialect({ database: env.DB }), type: "sqlite" },
    trustedOrigins: [origin.origin],
    user: { modelName: "identityUser" },
    session: { modelName: "identitySession" },
    account: { modelName: "identityAccount" },
    verification: { modelName: "identityVerification" },
    disabledPaths: ["/token"],
    plugins: [
      jwt({ disableSettingJwtHeader: true }),
      passkey({
        rpID: origin.hostname,
        origin: origin.origin,
        rpName: "HillStreet Identity",
        authenticatorSelection: { userVerification: "required" },
        registration: { requireSession: true },
        schema: { passkey: { modelName: "identityPasskey" } },
      }),
      oauthProvider({
        loginPage: "/sign-in",
        consentPage: "/consent",
        resources: [mcpResource],
        scopes: ["openid", "profile", "email", "offline_access", "mcp:connect"],
        allowDynamicClientRegistration: false,
        clientPrivileges: async ({ user }) => Boolean(env.IDENTITY_ADMIN_USER_ID && user.id === env.IDENTITY_ADMIN_USER_ID),
      }),
    ],
  };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.origin !== env.BETTER_AUTH_URL) {
      return new Response("Misdirected request", { status: 421 });
    }

    const options = identityOptions(env);
    const auth = betterAuth(options);
    switch (url.pathname) {
      case "/health":
        if (request.method !== "GET") break;
        await env.DB.prepare("SELECT id FROM identityUser LIMIT 1").bind().all();
        return Response.json({ service: "hillstreet-identity", status: "ok" });
      case "/":
      case "/sign-in":
        if (request.method !== "GET") break;
        return signIn(options.socialProviders);
      case "/security":
        if (request.method !== "GET") break;
        return accountSecurity(request, auth);
      case "/consent":
        if (request.method !== "GET") break;
        return consent(request, auth);
      case "/identity.js":
        if (request.method !== "GET") break;
        return screenScript();
      case "/.well-known/oauth-authorization-server":
      case "/.well-known/oauth-authorization-server/api/auth":
        if (request.method !== "GET") break;
        return oauthProviderAuthServerMetadata(auth)(request);
      case "/api/auth/.well-known/openid-configuration":
        if (request.method !== "GET") break;
        return oauthProviderOpenIdConfigMetadata(auth)(request);
      default:
        if (url.pathname.startsWith("/api/auth/")) return auth.handler(request);
    }
    return new Response("Not found", { status: 404 });
  },
};
