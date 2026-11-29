import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";

const headers = {
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
};

const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (character) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character],
);

function page(title, content, status = 200) {
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} · HillStreet Identity</title><main><h1>${title}</h1>${content}<p id="status" role="status"></p></main><script src="/identity.js" defer></script></html>`,
    { status, headers: { ...headers, "content-type": "text/html; charset=utf-8" } },
  );
}

export function signIn(providers) {
  const google = providers.google ? '<button name="provider" value="google">Continue with Google</button>' : "";
  const github = providers.github ? '<button name="provider" value="github">Continue with GitHub</button>' : "";
  if (!google && !github) return page("Sign-in unavailable", "<p>No identity provider is configured.</p>", 503);
  return page("Sign in", `<form method="post" data-action="sign-in/social">${google}${github}</form><p><a href="/security">Account security</a></p>`);
}

export async function accountSecurity(request, auth) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) {
    return page("Account security", '<p><a href="/sign-in">Sign in</a> before managing passkeys.</p>', 401);
  }
  return page("Account security", '<h2>Passkeys</h2><button id="add-passkey" type="button">Add a passkey</button>');
}

export async function consent(request, auth) {
  const parameters = new URL(request.url).searchParams;
  const signedNames = new Set(["sig", "ba_param", ...parameters.getAll("ba_param")]);
  const signed = new URLSearchParams([...parameters].filter(([name]) => signedNames.has(name)));
  const { secret } = await auth.$context;
  if (!await verifyOAuthQueryParams(signed.toString(), secret)) {
    return page("Invalid authorization request", "<p>Restart sign-in from the application.</p>", 400);
  }

  const client = await auth.api.getOAuthClientPublic({
    query: { client_id: signed.get("client_id") },
    headers: request.headers,
  }).catch(() => null);
  if (!client) return page("Authorization unavailable", "<p>Restart sign-in from the application.</p>", 403);

  const destination = new URL(signed.get("redirect_uri"));
  const scopes = (signed.get("scope") ?? "").split(/\s+/).filter(Boolean);
  return page("Authorize access", `<p>Application: ${escapeHtml(client.client_name || signed.get("client_id"))}</p>
<p>Return to: ${escapeHtml(destination.host || destination.href)}</p>
<ul>${scopes.map((scope) => `<li>${escapeHtml(scope)}</li>`).join("")}</ul>
<form method="post" data-action="oauth2/consent"><button name="accept" value="true">Allow</button><button name="accept" value="false">Deny</button></form>`);
}

export function screenScript() {
  return new Response(`
const form = document.querySelector("form[data-action]");
form?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = event.submitter;
  if (!button) return;
  const status = document.getElementById("status");
  const buttons = [...form.querySelectorAll("button")];
  buttons.forEach((item) => { item.disabled = true; });
  status.textContent = "Continuing…";
  try {
    const params = new URLSearchParams(location.search);
    const signed = new Set(["sig", "ba_param", ...params.getAll("ba_param")]);
    const oauthQuery = new URLSearchParams([...params].filter(([name]) => signed.has(name)));
    const body = button.name === "accept" ? { accept: button.value === "true" } : { provider: button.value, callbackURL: location.origin };
    if (oauthQuery.has("sig")) body.oauth_query = oauthQuery.toString();
    const response = await fetch("/api/auth/" + form.dataset.action, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const result = await response.json();
    if (!response.ok || !result.redirect || typeof result.url !== "string") throw new Error();
    const destination = new URL(result.url, location.origin);
    if (!["https:", "http:"].includes(destination.protocol)) throw new Error();
    location.assign(destination.href);
  } catch {
    status.textContent = "Could not continue. Restart from the application and try again.";
    buttons.forEach((item) => { item.disabled = false; });
  }
});

const addPasskey = document.getElementById("add-passkey");
addPasskey?.addEventListener("click", async () => {
  const status = document.getElementById("status");
  addPasskey.disabled = true;
  try {
    if (!window.PublicKeyCredential?.parseCreationOptionsFromJSON) {
      status.textContent = "Use an updated browser to add a passkey.";
      return;
    }
    const options = await fetch("/api/auth/passkey/generate-register-options");
    if (!options.ok) {
      status.textContent = "Sign in again before adding a passkey.";
      return;
    }
    const publicKey = PublicKeyCredential.parseCreationOptionsFromJSON(await options.json());
    const credential = await navigator.credentials.create({ publicKey });
    if (!credential?.toJSON) throw new Error("Passkey response unavailable");
    const result = await fetch("/api/auth/passkey/verify-registration", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ response: credential.toJSON() }),
    });
    if (!result.ok) throw new Error("Passkey registration failed");
    status.textContent = "Passkey added.";
  } catch {
    status.textContent = "Could not add the passkey. Try again.";
  } finally {
    addPasskey.disabled = false;
  }
});
`, { headers: { ...headers, "content-type": "text/javascript; charset=utf-8" } });
}
