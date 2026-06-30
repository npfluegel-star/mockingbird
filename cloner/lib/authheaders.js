// Turn a Playwright storageState (cookies + localStorage, as login.js saves) into HTTP request
// headers so the raw-HTTP probe runner can carry an authenticated session. Two auth carriers:
//   - session COOKIES → a `Cookie: name=value; …` header (filtered to the target host).
//   - a bearer TOKEN in localStorage (key matching token/jwt/auth/access; raw or JSON-wrapped)
//     → `Authorization: Bearer <token>`.
// Read-only transform; the credentials never leave this process beyond the probe requests.

function hostMatches(domain, host) {
  if (!domain || !host) return true;
  const d = domain.replace(/^\./, "").toLowerCase();
  const h = host.toLowerCase();
  return h === d || h.endsWith("." + d);
}

const TOKEN_KEY = /token|jwt|auth|access|session/i;
function extractToken(value) {
  if (typeof value !== "string" || !value) return null;
  try {
    const j = JSON.parse(value);
    return j.token || j.accessToken || j.access_token || j.jwt || j.authToken || (typeof j === "string" ? j : null);
  } catch {
    return value; // a raw token string
  }
}

export function authHeadersFromStorageState(storageState, targetURL) {
  const headers = {};
  const ss = storageState || {};
  let host = null;
  try {
    host = targetURL ? new URL(targetURL).hostname : null;
  } catch {}

  const cookies = (ss.cookies || []).filter((c) => hostMatches(c.domain, host));
  if (cookies.length) headers.Cookie = cookies.map((c) => `${c.name}=${c.value}`).join("; ");

  for (const origin of ss.origins || []) {
    for (const item of origin.localStorage || []) {
      if (headers.Authorization) break;
      if (TOKEN_KEY.test(item.name)) {
        const tok = extractToken(item.value);
        if (tok) headers.Authorization = `Bearer ${tok}`;
      }
    }
  }
  return headers;
}
