/**
 * HillStreet Identity — Cloudflare Worker entry (Hono).
 *
 * Auth endpoints under /api/auth/*, health at /health. The Account &
 * Security UI (public/index.html and future static assets) is served by
 * Workers Assets directly from ./public — configured in wrangler.jsonc —
 * so only dynamic routes reach this Worker.
 */
import { Hono } from "hono";
import { cors } from "hono/cors";
import * as Sentry from "@sentry/cloudflare";

import { getAuth, type Env } from "./auth.js";

const app = new Hono<{ Bindings: Env }>();

// Report unhandled route errors to Sentry. Without SENTRY_DSN the Sentry SDK
// is disabled and captureException is a no-op — the service runs as before.
app.onError((err, c) => {
  Sentry.captureException(err);
  return c.json({ error: err instanceof Error ? err.message : "Internal Server Error" }, 500);
});

// CORS for client applications (same list as Better Auth trustedOrigins).
// Origins come from the request env, so the middleware is applied per request.
app.use("*", async (c, next) => {
  const origins = (c.env.TRUSTED_ORIGINS ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
  if (origins.length > 0) {
    return cors({ origin: origins, credentials: true })(c, next);
  }
  await next();
});

// Better Auth handler — serves every /api/auth/* route (sign-in, sign-up, OAuth
// provider, 2FA, passkeys, sessions, admin, organizations, API keys, …).
app.all("/api/auth/{*path}", (c) => getAuth(c.env).handler(c.req.raw));

app.get("/health", (c) =>
  c.json({
    service: "hillstreet-identity",
    status: "ok",
    time: new Date().toISOString(),
  }),
);

// Sentry.withSentry wraps the Worker export: errors are reported when
// SENTRY_DSN is set (errors only — tracesSampleRate 0 keeps it within the
// free tier); without it the wrapper is a pass-through.
export default Sentry.withSentry(
  (env: { SENTRY_DSN?: string }) => ({
    dsn: env.SENTRY_DSN,
    tracesSampleRate: 0,
  }),
  {
    fetch: app.fetch,
  },
);
