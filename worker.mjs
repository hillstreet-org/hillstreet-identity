import { betterAuth } from "better-auth";
import { jwt } from "better-auth/plugins";
import {
  oauthProvider,
  oauthProviderAuthServerMetadata,
  oauthProviderOpenIdConfigMetadata,
} from "@better-auth/oauth-provider";
import { D1Dialect } from "kysely-d1";

export const mcpResource = "https://open-connect.site/mcp";

export function identityOptions(env) {
  const origin = new URL(env.BETTER_AUTH_URL);
  if (origin.protocol !== "https:" || origin.href !== origin.origin + "/") {
    throw new Error("BETTER_AUTH_URL must be an HTTPS origin");
  }
  if (!env.DB || (env.BETTER_AUTH_SECRET?.length ?? 0) < 32) {
    throw new Error("Identity database and signing secret are required");
  }

  return {
    appName: "HillStreet Identity",
    baseURL: origin.origin,
    secret: env.BETTER_AUTH_SECRET,
    database: { dialect: new D1Dialect({ database: env.DB }), type: "sqlite" },
    trustedOrigins: [origin.origin],
    disabledPaths: ["/token"],
    plugins: [
      jwt({ disableSettingJwtHeader: true }),
      oauthProvider({
        loginPage: "/sign-in",
        consentPage: "/consent",
        resources: [mcpResource],
        scopes: ["openid", "profile", "email", "offline_access", "mcp:connect"],
        allowDynamicClientRegistration: false,
        clientPrivileges: async () => false,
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

    const auth = betterAuth(identityOptions(env));
    switch (url.pathname) {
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
