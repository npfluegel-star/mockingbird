// Reference-engine guardrails: robots.txt parsing/allow + owned-host classification.

import { test } from "node:test";
import assert from "node:assert/strict";
import { parseRobots } from "../cloner/lib/robots.js";
import { isOwnedHost } from "../cloner/lib/guardrails.js";

test("parseRobots honors Disallow/Allow (longest-match) + Crawl-delay for our UA and *", () => {
  const txt = `User-agent: *\nDisallow: /admin\nDisallow: /private\nAllow: /private/public\nCrawl-delay: 2\n`;
  const r = parseRobots(txt, "MockingbirdRefBot");
  assert.equal(r.allow("/api/posts"), true, "unlisted path allowed");
  assert.equal(r.allow("/admin/users"), false, "disallowed prefix blocked");
  assert.equal(r.allow("/private/secret"), false, "disallowed blocked");
  assert.equal(r.allow("/private/public/x"), true, "longer Allow wins over shorter Disallow");
  assert.equal(r.crawlDelay, 2);
});

test("parseRobots targets a UA-specific group over the wildcard", () => {
  const txt = `User-agent: *\nDisallow: /\n\nUser-agent: MockingbirdRefBot\nDisallow: /nope\n`;
  const r = parseRobots(txt, "MockingbirdRefBot");
  assert.equal(r.allow("/anything"), true, "our specific group (only /nope blocked) wins over the block-all *");
  assert.equal(r.allow("/nope"), false);
});

test("no robots rules → everything allowed", () => {
  const r = parseRobots("", "X");
  assert.equal(r.allow("/whatever"), true);
});

test("isOwnedHost: local/authorized/target = owned; third party = not", () => {
  assert.equal(isOwnedHost("localhost"), true);
  assert.equal(isOwnedHost("127.0.0.1"), true);
  assert.equal(isOwnedHost("myapp.local"), true);
  assert.equal(isOwnedHost("example.com"), false, "third party is NOT owned by default (read-only)");
  assert.equal(isOwnedHost("example.com", { authorized: true }), true);
  assert.equal(isOwnedHost("example.com", { owned: true }), true);
  assert.equal(isOwnedHost("example.com", { targetCmd: true }), true);
});
