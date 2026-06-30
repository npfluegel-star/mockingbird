// Turn a Playwright storageState (what login.js saves) into HTTP auth headers so the raw-HTTP
// probe client can carry an authenticated session: session cookies → a Cookie header (filtered
// to the target host), and a bearer token from localStorage → Authorization: Bearer.

import { test } from "node:test";
import assert from "node:assert/strict";
import { authHeadersFromStorageState } from "../cloner/lib/authheaders.js";

test("joins host-matching cookies into a Cookie header", () => {
  const ss = {
    cookies: [
      { name: "sid", value: "abc", domain: "app.example.com" },
      { name: "csrf", value: "xyz", domain: ".example.com" },
      { name: "other", value: "no", domain: "evil.test" },
    ],
    origins: [],
  };
  const h = authHeadersFromStorageState(ss, "https://app.example.com/api");
  assert.match(h.Cookie, /sid=abc/);
  assert.match(h.Cookie, /csrf=xyz/); // parent-domain cookie matches
  assert.ok(!/other=no/.test(h.Cookie), "a different-domain cookie is excluded");
});

test("surfaces a bearer token from localStorage (raw or JSON-wrapped)", () => {
  const raw = authHeadersFromStorageState({ cookies: [], origins: [{ origin: "https://x", localStorage: [{ name: "jwt", value: "TOK123" }] }] });
  assert.equal(raw.Authorization, "Bearer TOK123");
  const wrapped = authHeadersFromStorageState({ cookies: [], origins: [{ origin: "https://x", localStorage: [{ name: "auth", value: JSON.stringify({ token: "WRAPPED" }) }] }] });
  assert.equal(wrapped.Authorization, "Bearer WRAPPED");
  // a non-auth key is ignored
  const none = authHeadersFromStorageState({ cookies: [], origins: [{ origin: "https://x", localStorage: [{ name: "theme", value: "dark" }] }] });
  assert.equal(none.Authorization, undefined);
});

test("empty storage-state yields no headers", () => {
  assert.deepEqual(authHeadersFromStorageState({ cookies: [], origins: [] }), {});
  assert.deepEqual(authHeadersFromStorageState({}), {});
});
