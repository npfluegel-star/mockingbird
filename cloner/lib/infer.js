// Deterministic inference helpers for M1: recover types, API shapes, and a
// class->computed-style stylesheet from the raw capture artifacts. No LLM guessing —
// everything here is a mechanical aggregation of what was actually observed.

// ---- type / shape inference -------------------------------------------------

export function inferType(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) {
    const inner = value.length ? inferType(value[0]) : "unknown";
    return { kind: "array", of: inner };
  }
  if (typeof value === "object") {
    const shape = {};
    for (const [k, v] of Object.entries(value)) shape[k] = inferType(v);
    return { kind: "object", fields: shape };
  }
  if (typeof value === "string") {
    // recognize a few common semantic string types
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(value)) return "string<iso-datetime>";
    if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) return "string<email>";
    return "string";
  }
  return typeof value; // number | boolean
}

// Merge two inferred type descriptors, widening when they disagree.
export function mergeTypes(a, b) {
  if (a === undefined) return b;
  if (b === undefined) return a;
  if (JSON.stringify(a) === JSON.stringify(b)) return a;
  // null + T  =>  T (nullable)
  if (a === "null") return { nullable: true, type: b };
  if (b === "null") return { nullable: true, type: a };
  if (typeof a === "object" && typeof b === "object" && a.kind === "object" && b.kind === "object") {
    const fields = { ...a.fields };
    for (const [k, t] of Object.entries(b.fields)) fields[k] = mergeTypes(fields[k], t);
    return { kind: "object", fields };
  }
  return { oneOf: [a, b] };
}

// Normalize a request path: strip query, replace id segments with :id — numeric ids AND string ids
// (UUIDs, long hex/base36 slugs) so real APIs keyed by UUID (e.g. /breweries/<uuid>) group correctly.
const idSeg = (seg) =>
  /^\d+$/.test(seg) || // numeric
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(seg) || // uuid
  /^[0-9a-f]{16,}$/i.test(seg); // long hex id
export function normalizePath(rawPath) {
  const [p, q] = rawPath.split("?");
  const norm = p
    .split("/")
    .map((seg) => (idSeg(seg) ? ":id" : seg))
    .join("/");
  const query = q ? [...new URLSearchParams(q).keys()] : [];
  return { path: norm, query };
}

// Known third-party ad / analytics / tag-manager HOSTS — a clone never reproduces their
// traffic, so it must not count toward the API contract or the behavioral grade. Matched as
// a suffix so subdomains (td.doubleclick.net, www.google-analytics.com) are covered.
const AD_HOSTS = [
  "doubleclick.net", "googlesyndication.com", "googleadservices.com", "google-analytics.com",
  "googletagmanager.com", "googletagservices.com", "adservice.google.com", "g.doubleclick.net",
  "scorecardresearch.com", "facebook.com", "facebook.net", "hotjar.com", "segment.io",
  "segment.com", "mixpanel.com", "amplitude.com", "sentry.io", "fullstory.com", "clarity.ms",
  "buysellads.com", "carbonads.net", "carbonads.com", "adzerk.net", "media.net",
];

// Registrable domain (eTLD+1, approximated as the last two labels) of a host. Good enough to
// tell webscraper.io from app.termly.io / www.youtube-nocookie.com / *.cloudfront.net; the
// rare multi-label public suffix (co.uk) is not worth a full public-suffix list here.
function registrableDomain(host) {
  const h = String(host || "").toLowerCase().replace(/:\d+$/, "");
  const labels = h.split(".").filter(Boolean);
  return labels.length <= 2 ? h : labels.slice(-2).join(".");
}

// Is `host` first-party to the captured page (same registrable domain as `primaryHost`)? An
// IP-clean clone served from localhost reproduces only the site's OWN (same-site) calls — every
// cross-origin call (consent CMPs like Termly, YouTube/embed telemetry, CDN config blobs, ad +
// analytics infra) is third-party the clone never fires, so it must not count toward the
// behavioral grade. When either host is unknown (older captures omit host) we can't decide
// first-party-ness, so we don't filter on this axis (the path/AD_HOSTS heuristics still apply).
export function isFirstParty(host, primaryHost) {
  if (!host || !primaryHost) return true;
  return registrableDomain(host) === registrableDomain(primaryHost);
}

// Is this a real APP API endpoint, vs static assets / i18n bundles / CDN + analytics + AD
// infra? Shared so the API contract, the per-screen call list, AND the behavioral grader all
// agree — otherwise a site's ad/analytics beacons (which a clone never fires) sink the
// behavioral layer and pollute the brief. `host` is optional (older captures omit it); when
// present it enables host-based ad-network filtering on top of the path heuristics.
export function isAppEndpoint(urlPath, host) {
  if (host) {
    const h = String(host).toLowerCase();
    if (AD_HOSTS.some((ad) => h === ad || h.endsWith("." + ad))) return false;
  }
  const p = (urlPath || "").split("?")[0];
  if (/^\/cdn-cgi\//i.test(p)) return false; // Cloudflare / CDN infrastructure
  if (/\/(assets|i18n|locales?|static)\//i.test(p)) return false; // bundles, translations
  if (/\.(js|mjs|css|png|jpe?g|gif|svg|webp|ico|woff2?|ttf|eot|map|json)$/i.test(p)) return false; // asset/data files
  if (/\/(rum|analytics|telemetry|beacon|collect|pixel|gtag|gtm)(\/|$)/i.test(p)) return false; // analytics
  // FIRST-PARTY infra a static IP-clean clone never fires: session/auth checks (`whoami`), ad
  // services (MDN `pong`), heartbeats, CSP reports. These are same-origin so the host filter can't
  // catch them, and they're not the site's DATA/content surface — counting them floors behavioral
  // (surfaced by MDN: GET /api/v1/whoami + POST /pong/get).
  if (/\/(whoami|pong|heartbeat|csp[-_]?report|session-?check)(\/|$)/i.test(p)) return false;
  // ad / tracking / real-time-transport paths (Google ad event-log `/el/…`, sodar, pagead,
  // doubleclick, gen_204 beacons, socket.io polling) — not a site's own REST surface.
  if (/\/(ads|adservice|pagead|sodar|getconfig|gampad|adview|gen_204|dbm|videoplayback|doubleclick|googlesyndication|googleadservices|socket\.io)(\/|$)/i.test(p)) return false;
  if (/^\/el\/[A-Za-z0-9_-]{16,}/.test(p)) return false; // Google ad event-logging beacons
  if (/google\.internal|recaptcha|\/\$rpc\//i.test(p)) return false; // reCAPTCHA / WAA bot-detection RPCs
  return true;
}

// Is this captured request a real DATA/API call, vs a framework PAGE navigation/prefetch that
// a static clone never fires? Next.js (and other RSC frameworks) prefetch route payloads as
// GET `?_rsc=` / `text/x-component` document responses — counting those floors the behavioral
// layer with calls no clone reproduces. Keep JSON/data responses; drop document/RSC fetches.
export function isDataEndpoint(entry) {
  const ct = (entry && entry.contentType ? String(entry.contentType) : "").toLowerCase();
  if (/x-component|text\/html|text\/plain/.test(ct)) return false; // page/RSC navigation, not data
  if (/[?&]_rsc=/.test(entry && entry.url ? entry.url : "")) return false; // Next.js RSC prefetch
  return true;
}

// ---- API contract recovery --------------------------------------------------

// Build a per-endpoint contract from all captured network entries.
// Keyed by "METHOD path"; merges request/response shapes and records status codes.
export function buildApiContract(allEntries) {
  const byKey = new Map();
  for (const e of allEntries) {
    const { path, query } = normalizePath(e.url);
    const key = `${e.method} ${path}`;
    let ep = byKey.get(key);
    if (!ep) {
      ep = { method: e.method, path, query: new Set(), requestShape: undefined, responses: {} };
      byKey.set(key, ep);
    }
    for (const q of query) ep.query.add(q);
    if (e.requestBody && typeof e.requestBody === "object")
      ep.requestShape = mergeTypes(ep.requestShape, inferType(e.requestBody));
    const sc = String(e.status);
    if (e.responseBody !== null && e.responseBody !== undefined)
      ep.responses[sc] = mergeTypes(ep.responses[sc], inferType(e.responseBody));
    else ep.responses[sc] = ep.responses[sc] || "<<no-json-body>>";
  }
  return [...byKey.values()]
    .map((ep) => ({ ...ep, query: [...ep.query].sort() }))
    .sort((a, b) => (a.path + a.method).localeCompare(b.path + b.method));
}

// Derive named entities from the API contract. An entity is the object shape returned
// by a GET that yields a single resource (or the element shape of a list response).
export function buildDataModel(apiContract) {
  const entities = new Map();
  function recordEntity(name, shape, source) {
    if (!shape || shape.kind !== "object") return;
    const prev = entities.get(name);
    entities.set(name, { name, shape: prev ? mergeTypes(prev.shape, shape) : shape, sources: prev ? [...prev.sources, source] : [source] });
  }
  for (const ep of apiContract) {
    const ok = ep.responses["200"] || ep.responses["201"];
    if (!ok || typeof ok !== "object") continue;
    // entity name from the collection segment, singularized crudely
    const segs = ep.path.split("/").filter((s) => s && s !== ":id" && s !== "api");
    const collection = segs[segs.length - 1] || "Resource";
    const name = singular(collection);
    if (ok.kind === "object" && ok.fields) {
      // list response shaped like { contacts: [...], total } -> pull the array element
      const arrayField = Object.values(ok.fields).find((f) => f && f.kind === "array" && f.of && f.of.kind === "object");
      if (arrayField) recordEntity(name, arrayField.of, `${ep.method} ${ep.path} (list)`);
      else recordEntity(name, ok, `${ep.method} ${ep.path}`);
    }
  }
  return [...entities.values()].map((e) => ({
    name: capitalize(e.name),
    sources: e.sources,
    fields: Object.entries(e.shape.fields).map(([fname, t]) => ({ name: fname, type: renderType(t) })),
  }));
}

function singular(w) {
  return w.endsWith("ies") ? w.slice(0, -3) + "y" : w.endsWith("s") ? w.slice(0, -1) : w;
}
function capitalize(w) {
  return w.charAt(0).toUpperCase() + w.slice(1);
}

// Render a type descriptor as a compact human/agent-readable string.
export function renderType(t) {
  if (t === undefined) return "unknown";
  if (typeof t === "string") return t;
  if (t.kind === "array") return `${renderType(t.of)}[]`;
  // sort keys so the rendered shape is object-key-ORDER-insensitive — key order is not a contract
  // (an error body {status,email} and {email,status} are the same shape), and comparing rendered
  // strings would otherwise flag a spurious divergence.
  if (t.kind === "object") return "{ " + Object.entries(t.fields).sort((a, b) => a[0].localeCompare(b[0])).map(([k, v]) => `${k}: ${renderType(v)}`).join(", ") + " }";
  if (t.nullable) return `${renderType(t.type)} | null`;
  if (t.oneOf) return t.oneOf.map(renderType).join(" | ");
  return "unknown";
}
