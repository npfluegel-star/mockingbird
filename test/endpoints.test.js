// isAppEndpoint must distinguish a site's OWN API from third-party ad/analytics/transport
// traffic — otherwise a clone (which never fires ad beacons) is floored on the behavioral
// layer and the brief's API contract is polluted. Filtering is by PATH pattern and by known
// ad/analytics HOST (captured alongside the path).

import { test } from "node:test";
import assert from "node:assert/strict";
import { isAppEndpoint, isDataEndpoint } from "../cloner/lib/infer.js";

test("keeps a site's own REST endpoints", () => {
  assert.equal(isAppEndpoint("/api/contacts"), true);
  assert.equal(isAppEndpoint("/api/articles?limit=3"), true);
  assert.equal(isAppEndpoint("/notes/api/users"), true);
});

test("drops Google ad / tracking PATHS (the notes/automationexercise pollution)", () => {
  assert.equal(isAppEndpoint("/el/AGSKWxUbJpNiLSN9A3pB_M-2RxCodCJ"), false);
  assert.equal(isAppEndpoint("/getconfig/sodar"), false);
  assert.equal(isAppEndpoint("/pagead/ping"), false);
  assert.equal(isAppEndpoint("/pagead/gen_204?id=x"), false);
  assert.equal(isAppEndpoint("/socket.io/?EIO=4&transport=polling"), false);
  assert.equal(isAppEndpoint("/dbm/vast"), false);
  assert.equal(isAppEndpoint("/ads/viewable/x/GTND427YCVSIV27WF6B4"), false); // Carbon/BuySellAds
  assert.equal(isAppEndpoint("/$rpc/google.internal.waa.v1.Waa/GenerateIT"), false); // reCAPTCHA/WAA
  assert.equal(isAppEndpoint("/recaptcha/api2/reload"), false);
  // a legit path that merely CONTAINS "ads" as a substring is kept
  assert.equal(isAppEndpoint("/downloads/file.bin"), true);
  assert.equal(isAppEndpoint("/api/threads"), true);
});

test("drops requests to known ad/analytics HOSTS regardless of path", () => {
  assert.equal(isAppEndpoint("/", "doubleclick.net"), false);
  assert.equal(isAppEndpoint("/x", "td.doubleclick.net"), false);
  assert.equal(isAppEndpoint("/pcs/activeview", "googlesyndication.com"), false);
  assert.equal(isAppEndpoint("/ccm/collect", "www.google-analytics.com"), false);
  assert.equal(isAppEndpoint("/gtm.js", "www.googletagmanager.com"), false);
  // first-party host with a normal path is kept
  assert.equal(isAppEndpoint("/api/things", "myapp.example.com"), true);
});

test("isDataEndpoint drops framework navigation/RSC prefetches, keeps real data calls", () => {
  // Next.js RSC route-prefetch: ?_rsc= + text/x-component, no body — a page navigation, not API
  assert.equal(isDataEndpoint({ url: "/blocks/area-charts?_rsc=9pzfn", contentType: "text/x-component", responseBody: null }), false);
  assert.equal(isDataEndpoint({ url: "/", contentType: "text/x-component", responseBody: null }), false);
  // plain document fetches are navigations, not data
  assert.equal(isDataEndpoint({ url: "/examples/x.html", contentType: "text/html", responseBody: null }), false);
  // a real JSON API call is kept
  assert.equal(isDataEndpoint({ url: "/api/contacts", contentType: "application/json", responseBody: { contacts: [] } }), true);
  // a 422 with a JSON error body is kept
  assert.equal(isDataEndpoint({ url: "/api/contacts", contentType: "application/json", responseBody: { errors: {} } }), true);
});

test("drops first-party infra a static clone never fires (session/ad/heartbeat)", () => {
  // surfaced by MDN: these are same-origin (first-party host) so the host filter can't catch them,
  // but a static IP-clean clone never runs the JS that fires a session check or ad request.
  assert.equal(isAppEndpoint("/api/v1/whoami", "developer.mozilla.org"), false);
  assert.equal(isAppEndpoint("/pong/get", "developer.mozilla.org"), false);
  assert.equal(isAppEndpoint("/heartbeat"), false);
  assert.equal(isAppEndpoint("/csp-report"), false);
  // but genuine content APIs that merely live under similar paths are kept
  assert.equal(isAppEndpoint("/api/v1/articles"), true);
  assert.equal(isAppEndpoint("/api/pongshop/items"), true); // "pong" only as a substring, not a segment
});

test("still drops assets and the original analytics patterns", () => {
  assert.equal(isAppEndpoint("/assets/app.js"), false);
  assert.equal(isAppEndpoint("/main.css"), false);
  assert.equal(isAppEndpoint("/g/collect?v=2"), false);
  assert.equal(isAppEndpoint("/cdn-cgi/rum"), false);
});
