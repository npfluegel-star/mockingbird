// STRESS ORACLES — targets the discovery engine was NOT tuned against, each stressing an untested
// dimension. Permanent fixtures for regression: they guard both the engine's STRENGTH (no false-confirm
// on a convention-violator; cyclic lifecycles; hidden rate constants) and the FIXES for its blind spots
// (string-length caps, multi-tier piecewise, string-concat computeds, honest content-gap reporting).
import http from "node:http";
const J = (res, c, b) => { res.writeHead(c, { "Content-Type": "application/json" }); res.end(JSON.stringify(b)); };
const RB = (req) => new Promise((r) => { let s = ""; req.on("data", (c) => (s += c)).on("end", () => { try { r(s ? JSON.parse(s) : {}); } catch { r({}); } }); });
const rev = (s) => String(s).split("").reverse().join("");
const round2 = (x) => Math.round(x * 100) / 100;

// 1. ARTICLES — string maxLength cap (title>20) + a NON-T transform (reverse slug) + string-derived computed (wordcount)
export function createArticlesOracle() {
  const S = new Map(); let n = 0;
  return http.createServer(async (rq, rs) => {
    const u = new URL(rq.url, "http://x"); if (!u.pathname.startsWith("/articles")) return J(rs, 404, { error: "nf" });
    const id = u.pathname.slice(9).replace(/^\//, "");
    if (rq.method === "GET" && !id) return J(rs, 200, [...S.values()]);
    if (rq.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, { error: "nf" }); }
    if (rq.method === "POST") {
      const b = await RB(rq); if (!b.title) return J(rs, 422, { errors: { title: "required" } });
      if (String(b.title).length > 20) return J(rs, 422, { errors: { title: "max 20 chars" } }); // STRING CAP
      const o = { id: ++n, title: String(b.title), body: b.body || "", author: b.author || "anon", slug: rev(b.title), wordcount: String(b.body || "").split(/\s+/).filter(Boolean).length };
      S.set(o.id, o); return J(rs, 201, o);
    }
    return J(rs, 405, {});
  });
}
export const ARTICLES = { path: "/articles", sample: { title: "Hi", body: "one two three", author: "me" }, fields: [
  { name: "title", type: "string", required: true }, { name: "body", type: "string" }, { name: "author", type: "string" }, { name: "slug", type: "string" }, { name: "wordcount", type: "number" }] };

// 2. PEOPLE — multi-field STRING CONCAT computed (fullName) + a hidden numeric rate (pay = 0.9*rate*hours)
export function createPeopleOracle() {
  const S = new Map(); let n = 0;
  return http.createServer(async (rq, rs) => {
    const u = new URL(rq.url, "http://x"); if (!u.pathname.startsWith("/people")) return J(rs, 404, { error: "nf" });
    const id = u.pathname.slice(7).replace(/^\//, "");
    if (rq.method === "GET" && !id) return J(rs, 200, [...S.values()]);
    if (rq.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, {}); }
    if (rq.method === "POST") { const b = await RB(rq); const rate = +b.hourly_rate || 0, hrs = +b.hours || 0; const o = { id: ++n, first: b.first || "A", last: b.last || "B", hourly_rate: rate, hours: hrs, fullName: (b.first || "A") + " " + (b.last || "B"), pay: round2(rate * hrs * 0.9) }; S.set(o.id, o); return J(rs, 201, o); }
    return J(rs, 405, {});
  });
}
export const PEOPLE = { path: "/people", sample: { first: "Ann", last: "Lee", hourly_rate: 20, hours: 3 }, fields: [
  { name: "first", type: "string" }, { name: "last", type: "string" }, { name: "hourly_rate", type: "number" }, { name: "hours", type: "number" }, { name: "fullName", type: "string" }, { name: "pay", type: "number" }] };

// 3. SESSIONS — CONVENTION-VIOLATOR: RETURNS password, email NOT unique, token client-settable. The
// engine must invent NOTHING (no false not-returned/uniqueness). Guards the divergence-driven claim.
export function createSessionsOracle() {
  const S = new Map(); let n = 0;
  return http.createServer(async (rq, rs) => {
    const u = new URL(rq.url, "http://x"); if (!u.pathname.startsWith("/sessions")) return J(rs, 404, { error: "nf" });
    const id = u.pathname.slice(9).replace(/^\//, "");
    if (rq.method === "GET" && !id) return J(rs, 200, [...S.values()]);
    if (rq.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, {}); }
    if (rq.method === "POST") { const b = await RB(rq); const o = { id: ++n, email: b.email || "x@y.z", password: b.password || "pw", token: b.token || "t" }; S.set(o.id, o); return J(rs, 201, o); } // NO uniqueness, password RETURNED
    return J(rs, 405, {});
  });
}
export const SESSIONS = { path: "/sessions", sample: { email: "a@b.c", password: "secret", token: "tk" }, fields: [
  { name: "email", type: "email" }, { name: "password", type: "string" }, { name: "token", type: "string" }] };

// 4. TASKS — CYCLIC lifecycle open→doing→done→open (the reopen back-edge)
const NEXTc = { open: ["doing"], doing: ["done"], done: ["open"] };
export function createTasksOracle() {
  const S = new Map(); let n = 0;
  return http.createServer(async (rq, rs) => {
    const u = new URL(rq.url, "http://x"); if (!u.pathname.startsWith("/tasks")) return J(rs, 404, { error: "nf" });
    const id = u.pathname.slice(6).replace(/^\//, "");
    if (rq.method === "GET" && !id) return J(rs, 200, [...S.values()]);
    if (rq.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, {}); }
    if (rq.method === "POST") { const b = await RB(rq); const o = { id: ++n, title: b.title || "t", status: "open" }; S.set(o.id, o); return J(rs, 201, o); }
    const o = S.get(+id); if (!o) return J(rs, 404, {});
    if (rq.method === "PUT") { const b = await RB(rq); if (b.status && b.status !== o.status) { if (!(NEXTc[o.status] || []).includes(b.status)) return J(rs, 422, { error: `illegal ${o.status}→${b.status}` }); o.status = b.status; } return J(rs, 200, o); }
    return J(rs, 405, {});
  });
}
export const TASKS = { path: "/tasks", sample: { title: "t" }, fields: [{ name: "title", type: "string" }, { name: "status", type: "string", enum: ["open", "doing", "done"] }] };

// 5. PRODUCTS — 3-TIER piecewise discount (qty<10→0, <50→0.1, else 0.2) + total that chains off it
export function createProductsOracle() {
  const S = new Map(); let n = 0;
  return http.createServer(async (rq, rs) => {
    const u = new URL(rq.url, "http://x"); if (!u.pathname.startsWith("/products")) return J(rs, 404, { error: "nf" });
    const id = u.pathname.slice(9).replace(/^\//, "");
    if (rq.method === "GET" && !id) return J(rs, 200, [...S.values()]);
    if (rq.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, {}); }
    if (rq.method === "POST") { const b = await RB(rq); const qty = b.qty != null ? Number(b.qty) : 1, price = b.price != null ? Number(b.price) : 1; const disc = qty < 10 ? 0 : qty < 50 ? 0.1 : 0.2; const o = { id: ++n, qty, price, discount: disc, total: round2(qty * price * (1 - disc)) }; S.set(o.id, o); return J(rs, 201, o); }
    return J(rs, 405, {});
  });
}
export const PRODUCTS = { path: "/products", sample: { qty: 5, price: 10 }, fields: [
  { name: "qty", type: "number" }, { name: "price", type: "number" }, { name: "discount", type: "number" }, { name: "total", type: "number" }] };

// ─── stress2: validation/relational dimensions the engine wasn't tested on ───
const shr = (q) => new Promise((r) => { let s = ""; q.on("data", (c) => (s += c)).on("end", () => { try { r(s ? JSON.parse(s) : {}); } catch { r({}); } }); });
function crud(path, post) { const S = new Map(); let n = 0; const extra = { post, seen: new Set() };
  const srv = http.createServer(async (q, rs) => { const u = new URL(q.url, "http://x"); if (!u.pathname.startsWith(path)) return J(rs, 404, { e: 1 }); const id = u.pathname.slice(path.length).replace(/^\//, "");
    if (q.method === "GET" && !id) return J(rs, 200, [...S.values()]); if (q.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, { e: 1 }); }
    if (q.method === "POST") { const b = await shr(q); const r = extra.post(b, extra.seen); if (r.err) return J(rs, r.code || 422, { errors: r.err }); const o = { id: ++n, ...r }; S.set(o.id, o); return J(rs, 201, o); }
    return J(rs, 405, {}); });
  return srv; }

// 6. ACCOUNTS — COMPOUND uniqueness (email+tenant), MIN-LENGTH password (≥8), CASE-INSENSITIVE email
export function createAccountsOracle() {
  return crud("/accounts", (b, seen) => {
    if (!b.password || String(b.password).length < 8) return { err: { password: "min 8 chars" } };
    const key = `${String(b.email || "").toLowerCase()}|${b.tenant || ""}`;
    if (seen.has(key)) return { err: { email: "email+tenant already used" }, code: 409 };
    seen.add(key); return { email: String(b.email || "a@b.c").toLowerCase(), tenant: b.tenant || "t", password: "***" };
  });
}
export const ACCOUNTS = { path: "/accounts", sample: { email: "a@b.co", tenant: "acme", password: "longenough" }, fields: [
  { name: "email", type: "email" }, { name: "tenant", type: "string" }, { name: "password", type: "string" }] };

// 7. SHIPMENTS — ENUM-conditional fee (method→fee), CROSS-FIELD (deliverBy must be after shipDate)
export function createShipmentsOracle() {
  return crud("/shipments", (b) => {
    const method = ["standard", "express"].includes(b.method) ? b.method : "standard";
    if (b.shipDate && b.deliverBy && String(b.deliverBy) <= String(b.shipDate)) return { err: { deliverBy: "must be after shipDate" } };
    return { method, shipDate: b.shipDate || "2024-01-01", deliverBy: b.deliverBy || "2024-01-09", fee: method === "express" ? 15 : 5 };
  });
}
export const SHIPMENTS = { path: "/shipments", sample: { method: "standard", shipDate: "2024-01-01", deliverBy: "2024-01-09" }, fields: [
  { name: "method", type: "string", enum: ["standard", "express"] }, { name: "shipDate", type: "string" }, { name: "deliverBy", type: "string" }, { name: "fee", type: "number" }] };

// 8. COUPONS — PATTERN (code /^[A-Z]{4}-\d{4}$/), NUMERIC STEP (discount multiple of 5)
export function createCouponsOracle() {
  return crud("/coupons", (b) => {
    if (b.code && !/^[A-Z]{4}-\d{4}$/.test(b.code)) return { err: { code: "format XXXX-9999" } };
    if (b.discount != null && Number(b.discount) % 5 !== 0) return { err: { discount: "multiple of 5" } };
    return { code: b.code || "AAAA-0000", discount: Number(b.discount) || 0 };
  });
}
export const COUPONS = { path: "/coupons", sample: { code: "ABCD-1234", discount: 10 }, fields: [
  { name: "code", type: "string" }, { name: "discount", type: "number" }] };

// ─── stress3: the COLLECTION dimension — pagination/sort/filter (the pagination FALSE-GREEN) ───

// 10. FEED — a collection with REAL query semantics: ?limit (cap), ?offset (skip), ?sort=<field> (asc),
// ?category=<v> (filter). Single-record CRUD looks fully reproduced, but the list/query dimension is only
// visible to collection probing — without it the clone silently returns ALL rows for ?limit=2 (false green).
export function createFeedOracle() {
  const S = new Map(); let n = 0;
  return http.createServer(async (rq, rs) => {
    const u = new URL(rq.url, "http://x"); if (!u.pathname.startsWith("/feed")) return J(rs, 404, { error: "nf" });
    const id = u.pathname.slice(5).replace(/^\//, "");
    if (rq.method === "GET" && !id) {
      let list = [...S.values()];
      const cat = u.searchParams.get("category"); if (cat != null) list = list.filter((r) => String(r.category) === cat);
      const sort = u.searchParams.get("sort"); if (sort && list[0] && sort in list[0]) list = [...list].sort((a, b) => (typeof a[sort] === "number" ? a[sort] - b[sort] : String(a[sort]) > String(b[sort]) ? 1 : String(a[sort]) < String(b[sort]) ? -1 : 0));
      const off = u.searchParams.get("offset"); if (off != null) list = list.slice(Number(off) || 0);
      const lim = u.searchParams.get("limit"); if (lim != null) list = list.slice(0, Math.max(0, Number(lim)));
      return J(rs, 200, list);
    }
    if (rq.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, {}); }
    if (rq.method === "POST") { const b = await RB(rq); const o = { id: ++n, title: b.title || "t", category: ["news", "sports", "tech"].includes(b.category) ? b.category : "news", score: Number(b.score) || 0 }; S.set(o.id, o); return J(rs, 201, o); }
    return J(rs, 405, {});
  });
}
export const FEED = { path: "/feed", sample: { title: "hello", category: "news", score: 5 }, fields: [
  { name: "title", type: "string" }, { name: "category", type: "string", enum: ["news", "sports", "tech"] }, { name: "score", type: "number" }] };

// 11. PROFILES2 — a FIELD-REFERENCING default (displayName ← username when omitted; copies another field,
// not a constant) + a LOSSY-normalization transform (phone = strip non-digits). Both invisible to
// always-send single-record probing: the default needs an omit probe, the transform a digits-only fitter.
export function createProfiles2Oracle() {
  const S = new Map(); let n = 0;
  return http.createServer(async (rq, rs) => {
    const u = new URL(rq.url, "http://x"); if (!u.pathname.startsWith("/profiles2")) return J(rs, 404, { error: "nf" });
    const id = u.pathname.slice(10).replace(/^\//, "");
    if (rq.method === "GET" && !id) return J(rs, 200, [...S.values()]);
    if (rq.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, {}); }
    if (rq.method === "POST") { const b = await RB(rq); const username = String(b.username || `u${n}`); const o = { id: ++n, username, displayName: b.displayName != null ? String(b.displayName) : username, phone: String(b.phone ?? "").replace(/\D/g, "") }; S.set(o.id, o); return J(rs, 201, o); }
    return J(rs, 405, {});
  });
}
export const PROFILES2 = { path: "/profiles2", sample: { username: "alice", displayName: "Alice A", phone: "555-1234" }, fields: [
  { name: "username", type: "string", required: true }, { name: "displayName", type: "string" }, { name: "phone", type: "string" }] }; // phone OPTIONAL: transform(digitsOnly) + default-when-absent both recovered now

// 12. POSTS — a BOOLEAN enum-conditional computed: published = (status == "live"). The value-conditional
// grammar must fit a per-case constant of a NON-numeric type (the old fitter was numeric-only).
export function createPostsOracle() {
  const S = new Map(); let n = 0;
  return http.createServer(async (rq, rs) => {
    const u = new URL(rq.url, "http://x"); if (!u.pathname.startsWith("/posts")) return J(rs, 404, { error: "nf" });
    const id = u.pathname.slice(6).replace(/^\//, "");
    if (rq.method === "GET" && !id) return J(rs, 200, [...S.values()]);
    if (rq.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, {}); }
    if (rq.method === "POST") { const b = await RB(rq); const status = ["draft", "live", "archived"].includes(b.status) ? b.status : "draft"; const o = { id: ++n, title: String(b.title || "t"), status, published: status === "live" }; S.set(o.id, o); return J(rs, 201, o); }
    return J(rs, 405, {});
  });
}
export const POSTS = { path: "/posts", sample: { title: "hello", status: "draft" }, fields: [
  { name: "title", type: "string" }, { name: "status", type: "string", enum: ["draft", "live", "archived"] }, { name: "published", type: "boolean" }] };

// 13. INVENTORY — a GLOBAL (store-level) cap: only 3 records may exist, ever. Every create past 3 is
// rejected regardless of body. Trips mid-discovery and would otherwise be a mystery residual; the engine
// must NAME it (global-limit max=3) and a clone must enforce it. Other rules here are honestly under-probed.
export function createInventoryOracle() {
  const S = new Map(); let n = 0;
  return http.createServer(async (rq, rs) => {
    const u = new URL(rq.url, "http://x"); if (!u.pathname.startsWith("/inventory")) return J(rs, 404, { error: "nf" });
    const id = u.pathname.slice(10).replace(/^\//, "");
    if (rq.method === "GET" && !id) return J(rs, 200, [...S.values()]);
    if (rq.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, {}); }
    if (rq.method === "POST") { if (S.size >= 3) return J(rs, 422, { error: "inventory full (max 3)" }); const b = await RB(rq); const o = { id: ++n, name: String(b.name || "x"), qty: Number(b.qty) || 0 }; S.set(o.id, o); return J(rs, 201, o); }
    return J(rs, 405, {});
  });
}
export const INVENTORY = { path: "/inventory", sample: { name: "widget", qty: 1 }, fields: [
  { name: "name", type: "string" }, { name: "qty", type: "number" }] };

// ─── stress4: the deeper COLLECTION dimension — envelope shape, default order/page-size, non-enum queries ───

// 14. CATALOG — list wrapped in a NON-standard envelope {items:[…], total} (not data/record) + limit/offset.
export function createCatalogOracle() { const S = new Map(); let n = 0; return http.createServer(async (q, rs) => {
  const u = new URL(q.url, "http://x"); if (!u.pathname.startsWith("/catalog")) return J(rs, 404, { error: "nf" });
  const id = u.pathname.slice(8).replace(/^\//, "");
  if (q.method === "GET" && !id) { let l = [...S.values()]; const o = u.searchParams.get("offset"); if (o != null) l = l.slice(Number(o) || 0); const lm = u.searchParams.get("limit"); if (lm != null) l = l.slice(0, Math.max(0, Number(lm))); return J(rs, 200, { items: l, total: S.size }); }
  if (q.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, {}); }
  if (q.method === "POST") { const b = await RB(q); const o = { id: ++n, name: String(b.name || "x"), price: Number(b.price) || 0 }; S.set(o.id, o); return J(rs, 201, o); }
  return J(rs, 405, {}); }); }
export const CATALOG = { path: "/catalog", sample: { name: "widget", price: 5 }, fields: [{ name: "name", type: "string" }, { name: "price", type: "number" }] };

// 15. LEADERBOARD — list ALWAYS ordered DESCENDING by score (a default ordering behavior); ?order=asc flips.
export function createLeaderboardOracle() { const S = new Map(); let n = 0; return http.createServer(async (q, rs) => {
  const u = new URL(q.url, "http://x"); if (!u.pathname.startsWith("/leaderboard")) return J(rs, 404, { error: "nf" });
  const id = u.pathname.slice(12).replace(/^\//, "");
  if (q.method === "GET" && !id) { let l = [...S.values()].sort((a, b) => b.score - a.score); if (u.searchParams.get("order") === "asc") l.reverse(); return J(rs, 200, l); }
  if (q.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, {}); }
  if (q.method === "POST") { const b = await RB(q); const o = { id: ++n, player: String(b.player || "p"), score: Number(b.score) || 0 }; S.set(o.id, o); return J(rs, 201, o); }
  return J(rs, 405, {}); }); }
export const LEADERBOARD = { path: "/leaderboard", sample: { player: "ann", score: 10 }, fields: [{ name: "player", type: "string" }, { name: "score", type: "number" }] };

// 16. DIRECTORY — filter by a NON-enum free-text field: ?team=eng (filter probing was enum-only).
export function createDirectoryOracle() { const S = new Map(); let n = 0; return http.createServer(async (q, rs) => {
  const u = new URL(q.url, "http://x"); if (!u.pathname.startsWith("/directory")) return J(rs, 404, { error: "nf" });
  const id = u.pathname.slice(10).replace(/^\//, "");
  if (q.method === "GET" && !id) { let l = [...S.values()]; const t = u.searchParams.get("team"); if (t != null) l = l.filter((r) => r.team === t); return J(rs, 200, l); }
  if (q.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, {}); }
  if (q.method === "POST") { const b = await RB(q); const o = { id: ++n, name: String(b.name || "x"), team: String(b.team || "eng") }; S.set(o.id, o); return J(rs, 201, o); }
  return J(rs, 405, {}); }); }
export const DIRECTORY = { path: "/directory", sample: { name: "Jo", team: "eng" }, fields: [{ name: "name", type: "string" }, { name: "team", type: "string" }] };

// 17. TIMELINE — a DEFAULT page size: GET list returns at most 3 even without a ?limit; ?limit can override.
export function createTimelineOracle() { const S = new Map(); let n = 0; return http.createServer(async (q, rs) => {
  const u = new URL(q.url, "http://x"); if (!u.pathname.startsWith("/timeline")) return J(rs, 404, { error: "nf" });
  const id = u.pathname.slice(9).replace(/^\//, "");
  if (q.method === "GET" && !id) { let l = [...S.values()]; const lm = u.searchParams.get("limit"); l = l.slice(0, lm != null ? Math.max(0, Number(lm)) : 3); return J(rs, 200, l); } // DEFAULT cap 3
  if (q.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, {}); }
  if (q.method === "POST") { const b = await RB(q); const o = { id: ++n, text: String(b.text || "t") }; S.set(o.id, o); return J(rs, 201, o); }
  return J(rs, 405, {}); }); }
export const TIMELINE = { path: "/timeline", sample: { text: "hi" }, fields: [{ name: "text", type: "string" }] };

// 18. NOTES — free-text SEARCH: ?q=substring matches the title (a contains-match query dimension).
export function createNotesOracle() { const S = new Map(); let n = 0; return http.createServer(async (q, rs) => {
  const u = new URL(q.url, "http://x"); if (!u.pathname.startsWith("/notes")) return J(rs, 404, { error: "nf" });
  const id = u.pathname.slice(6).replace(/^\//, "");
  if (q.method === "GET" && !id) { let l = [...S.values()]; const s = u.searchParams.get("q"); if (s != null) l = l.filter((r) => String(r.title).includes(s)); return J(rs, 200, l); }
  if (q.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, {}); }
  if (q.method === "POST") { const b = await RB(q); const o = { id: ++n, title: String(b.title || "t") }; S.set(o.id, o); return J(rs, 201, o); }
  return J(rs, 405, {}); }); }
export const NOTES = { path: "/notes", sample: { title: "hello" }, fields: [{ name: "title", type: "string" }] };

// 19. MEMBERSHIPS — STRING-valued enum-conditional: badge = tier ∈ {gold:VIP, silver:Plus, bronze:Basic}
// (positive control — the any-type enum-conditional must fit string cases, not just booleans).
export function createMembershipsOracle() { const S = new Map(); let n = 0; const B = { gold: "VIP", silver: "Plus", bronze: "Basic" };
  return http.createServer(async (q, rs) => {
  const u = new URL(q.url, "http://x"); if (!u.pathname.startsWith("/memberships")) return J(rs, 404, { error: "nf" });
  const id = u.pathname.slice(12).replace(/^\//, "");
  if (q.method === "GET" && !id) return J(rs, 200, [...S.values()]);
  if (q.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, {}); }
  if (q.method === "POST") { const b = await RB(q); const tier = ["gold", "silver", "bronze"].includes(b.tier) ? b.tier : "bronze"; const o = { id: ++n, name: String(b.name || "x"), tier, badge: B[tier] }; S.set(o.id, o); return J(rs, 201, o); }
  return J(rs, 405, {}); }); }
export const MEMBERSHIPS = { path: "/memberships", sample: { name: "Jo", tier: "bronze" }, fields: [{ name: "name", type: "string" }, { name: "tier", type: "string", enum: ["gold", "silver", "bronze"] }, { name: "badge", type: "string" }] };

// ─── stress5: PUT/update semantics, list/detail projection, numeric precision ───

// 20. ACCOUNTS2 — `plan` is settable on POST but IMMUTABLE on PUT (update silently keeps the original).
export function createAccounts2Oracle() { const S = new Map(); let n = 0; return http.createServer(async (q, rs) => {
  const u = new URL(q.url, "http://x"); if (!u.pathname.startsWith("/accounts2")) return J(rs, 404, { error: "nf" });
  const id = u.pathname.slice(10).replace(/^\//, "");
  if (q.method === "GET" && !id) return J(rs, 200, [...S.values()]);
  if (q.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, {}); }
  if (q.method === "POST") { const b = await RB(q); const o = { id: ++n, name: String(b.name || "x"), plan: String(b.plan || "free") }; S.set(o.id, o); return J(rs, 201, o); }
  const o = S.get(+id); if (!o) return J(rs, 404, {});
  if (q.method === "PUT") { const b = await RB(q); Object.assign(o, b, { id: o.id, plan: o.plan }); return J(rs, 200, o); } // plan IMMUTABLE
  return J(rs, 405, {}); }); }
export const ACCOUNTS2 = { path: "/accounts2", sample: { name: "Jo", plan: "free" }, fields: [{ name: "name", type: "string" }, { name: "plan", type: "string" }] };

// 21. INVOICES — a computed `total = qty*price` RE-DERIVED on update (PUT changes an input → total recomputes).
export function createInvoicesOracle() { const S = new Map(); let n = 0; const calc = (o) => { o.total = (Number(o.qty) || 0) * (Number(o.price) || 0); return o; };
  return http.createServer(async (q, rs) => {
  const u = new URL(q.url, "http://x"); if (!u.pathname.startsWith("/invoices")) return J(rs, 404, { error: "nf" });
  const id = u.pathname.slice(9).replace(/^\//, "");
  if (q.method === "GET" && !id) return J(rs, 200, [...S.values()]);
  if (q.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, {}); }
  if (q.method === "POST") { const b = await RB(q); const o = calc({ id: ++n, qty: Number(b.qty) || 0, price: Number(b.price) || 0 }); S.set(o.id, o); return J(rs, 201, o); }
  const o = S.get(+id); if (!o) return J(rs, 404, {});
  if (q.method === "PUT") { const b = await RB(q); if (b.qty != null) o.qty = Number(b.qty); if (b.price != null) o.price = Number(b.price); calc(o); return J(rs, 200, o); } // total RE-DERIVED
  return J(rs, 405, {}); }); }
export const INVOICES = { path: "/invoices", sample: { qty: 2, price: 10 }, fields: [{ name: "qty", type: "number" }, { name: "price", type: "number" }, { name: "total", type: "number" }] };

// 22. ITEMS — the list VIEW projects fewer fields than the detail view (GET /items → {id,name}; item → full).
export function createItemsOracle() { const S = new Map(); let n = 0; return http.createServer(async (q, rs) => {
  const u = new URL(q.url, "http://x"); if (!u.pathname.startsWith("/items")) return J(rs, 404, { error: "nf" });
  const id = u.pathname.slice(6).replace(/^\//, "");
  if (q.method === "GET" && !id) return J(rs, 200, [...S.values()].map((o) => ({ id: o.id, name: o.name }))); // PROJECTION
  if (q.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, {}); }
  if (q.method === "POST") { const b = await RB(q); const o = { id: ++n, name: String(b.name || "x"), description: String(b.description || ""), price: Number(b.price) || 0 }; S.set(o.id, o); return J(rs, 201, o); }
  return J(rs, 405, {}); }); }
export const ITEMS = { path: "/items", sample: { name: "widget", description: "a thing", price: 5 }, fields: [{ name: "name", type: "string" }, { name: "description", type: "string" }, { name: "price", type: "number" }] };

// 23. PARCELS — `weight` stored ROUNDED to 2 decimals (a store-side quantization, invisible unless a
// high-PRECISION value is sent — the generator otherwise sends only integers / the 2dp sample).
export function createParcelsOracle() { const S = new Map(); let n = 0; return http.createServer(async (q, rs) => {
  const u = new URL(q.url, "http://x"); if (!u.pathname.startsWith("/parcels")) return J(rs, 404, { error: "nf" });
  const id = u.pathname.slice(8).replace(/^\//, "");
  if (q.method === "GET" && !id) return J(rs, 200, [...S.values()]);
  if (q.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, {}); }
  if (q.method === "POST") { const b = await RB(q); const o = { id: ++n, label: String(b.label || "x"), weight: Math.round((Number(b.weight) || 0) * 100) / 100 }; S.set(o.id, o); return J(rs, 201, o); }
  return J(rs, 405, {}); }); }
export const PARCELS = { path: "/parcels", sample: { label: "box", weight: 1.5 }, fields: [{ name: "label", type: "string" }, { name: "weight", type: "number" }] }; // weight OPTIONAL: transform(round2) + default-when-absent both recovered now

// ─── stress6: DELETE semantics, envelope metadata, frozen-on-update, create-response projection ───

// 24. CARTS — SOFT delete: DELETE marks deleted=true, the record persists (GET /:id still 200); list hides it.
export function createCartsOracle() { const S = new Map(); let n = 0; return http.createServer(async (q, rs) => {
  const u = new URL(q.url, "http://x"); if (!u.pathname.startsWith("/carts")) return J(rs, 404, { error: "nf" });
  const id = u.pathname.slice(6).replace(/^\//, "");
  if (q.method === "GET" && !id) return J(rs, 200, [...S.values()].filter((o) => !o.deleted));
  if (q.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, {}); }
  if (q.method === "POST") { const b = await RB(q); const o = { id: ++n, name: String(b.name || "x") }; S.set(o.id, o); return J(rs, 201, o); }
  const o = S.get(+id); if (!o) return J(rs, 404, {});
  if (q.method === "DELETE") { o.deleted = true; return J(rs, 200, { deleted: id }); } // SOFT — record persists
  return J(rs, 405, {}); }); }
export const CARTS = { path: "/carts", sample: { name: "c" }, fields: [{ name: "name", type: "string" }] };

// 25. RESULTS — a RICH pagination envelope {items, total, page, hasMore}; only `total` equals the length.
export function createResultsOracle() { const S = new Map(); let n = 0; return http.createServer(async (q, rs) => {
  const u = new URL(q.url, "http://x"); if (!u.pathname.startsWith("/results")) return J(rs, 404, { error: "nf" });
  const id = u.pathname.slice(8).replace(/^\//, "");
  if (q.method === "GET" && !id) { let l = [...S.values()]; const total = l.length; const lim = u.searchParams.get("limit"); if (lim != null) l = l.slice(0, Math.max(0, Number(lim))); return J(rs, 200, { items: l, total, page: 1, hasMore: l.length < total }); }
  if (q.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, {}); }
  if (q.method === "POST") { const b = await RB(q); const o = { id: ++n, name: String(b.name || "x") }; S.set(o.id, o); return J(rs, 201, o); }
  return J(rs, 405, {}); }); }
export const RESULTS = { path: "/results", sample: { name: "r" }, fields: [{ name: "name", type: "string" }] };

// 26. SNAPSHOTS — total=qty*price computed on CREATE but FROZEN on update (PUT qty does NOT recompute total).
export function createSnapshotsOracle() { const S = new Map(); let n = 0; return http.createServer(async (q, rs) => {
  const u = new URL(q.url, "http://x"); if (!u.pathname.startsWith("/snapshots")) return J(rs, 404, { error: "nf" });
  const id = u.pathname.slice(10).replace(/^\//, "");
  if (q.method === "GET" && !id) return J(rs, 200, [...S.values()]);
  if (q.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, {}); }
  if (q.method === "POST") { const b = await RB(q); const qty = Number(b.qty) || 0, price = Number(b.price) || 0; const o = { id: ++n, qty, price, total: qty * price }; S.set(o.id, o); return J(rs, 201, o); }
  const o = S.get(+id); if (!o) return J(rs, 404, {});
  if (q.method === "PUT") { const b = await RB(q); if (b.qty != null) o.qty = Number(b.qty); if (b.price != null) o.price = Number(b.price); return J(rs, 200, o); } // total FROZEN
  return J(rs, 405, {}); }); }
export const SNAPSHOTS = { path: "/snapshots", sample: { qty: 2, price: 10 }, fields: [{ name: "qty", type: "number" }, { name: "price", type: "number" }, { name: "total", type: "number" }] };

// 27. RECEIPTS — the CREATE response projects a subset {id,status}; the detail GET returns the full record.
export function createReceiptsOracle() { const S = new Map(); let n = 0; return http.createServer(async (q, rs) => {
  const u = new URL(q.url, "http://x"); if (!u.pathname.startsWith("/receipts")) return J(rs, 404, { error: "nf" });
  const id = u.pathname.slice(9).replace(/^\//, "");
  if (q.method === "GET" && !id) return J(rs, 200, [...S.values()]);
  if (q.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, {}); }
  if (q.method === "POST") { const b = await RB(q); const o = { id: ++n, name: String(b.name || "x"), amount: Number(b.amount) || 0, status: "new" }; S.set(o.id, o); return J(rs, 201, { id: o.id, status: o.status }); } // CREATE returns a SUBSET
  return J(rs, 405, {}); }); }
export const RECEIPTS = { path: "/receipts", sample: { name: "r", amount: 5 }, fields: [{ name: "name", type: "string" }, { name: "amount", type: "number" }, { name: "status", type: "string" }] };

// ─── stress7: envelope count-value semantics, conditional field presence ───

// 28. CATALOG2 — enveloped {items, total} where `total` is the FULL store count even under a ?category
// filter (a distinct semantic from the filtered-match count; the value is stripped from the array diff).
export function createCatalog2Oracle() { const S = new Map(); let n = 0; return http.createServer(async (q, rs) => {
  const u = new URL(q.url, "http://x"); if (!u.pathname.startsWith("/catalog2")) return J(rs, 404, { error: "nf" });
  const id = u.pathname.slice(9).replace(/^\//, "");
  if (q.method === "GET" && !id) { let l = [...S.values()]; const cat = u.searchParams.get("category"); if (cat != null) l = l.filter((r) => r.category === cat); return J(rs, 200, { items: l, total: S.size }); } // total = FULL count
  if (q.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, {}); }
  if (q.method === "POST") { const b = await RB(q); const o = { id: ++n, name: String(b.name || "x"), category: ["a", "b"].includes(b.category) ? b.category : "a" }; S.set(o.id, o); return J(rs, 201, o); }
  return J(rs, 405, {}); }); }
export const CATALOG2 = { path: "/catalog2", sample: { name: "w", category: "a" }, fields: [{ name: "name", type: "string" }, { name: "category", type: "string", enum: ["a", "b"] }] };

// 29. PRODUCTS2 — CONDITIONAL field presence + a boolean input: salePrice = round2(price*0.8) is returned
// ONLY when onSale=true (booleans must be varied to observe the branch at all).
export function createProducts2Oracle() { const S = new Map(); let n = 0; return http.createServer(async (q, rs) => {
  const u = new URL(q.url, "http://x"); if (!u.pathname.startsWith("/products2")) return J(rs, 404, { error: "nf" });
  const id = u.pathname.slice(10).replace(/^\//, "");
  if (q.method === "GET" && !id) return J(rs, 200, [...S.values()]);
  if (q.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, {}); }
  if (q.method === "POST") { const b = await RB(q); const price = Number(b.price) || 0, onSale = b.onSale === true; const o = { id: ++n, name: String(b.name || "x"), price, onSale }; if (onSale) o.salePrice = Math.round(price * 0.8 * 100) / 100; S.set(o.id, o); return J(rs, 201, o); }
  return J(rs, 405, {}); }); }
export const PRODUCTS2 = { path: "/products2", sample: { name: "p", price: 10, onSale: false }, fields: [{ name: "name", type: "string" }, { name: "price", type: "number" }, { name: "onSale", type: "boolean" }, { name: "salePrice", type: "number" }] };

// ─── stress8: out-of-body metadata (header total), zero-as-sentinel (probe-vocabulary) ───

// 30. FEED2 — the list total lives in an X-Total-Count HEADER; the body is a bare array.
export function createFeed2Oracle() { const S = new Map(); let n = 0; return http.createServer(async (q, rs) => {
  const u = new URL(q.url, "http://x"); if (!u.pathname.startsWith("/feed2")) return J(rs, 404, { error: "nf" });
  const id = u.pathname.slice(6).replace(/^\//, "");
  if (q.method === "GET" && !id) { res(rs, 200, [...S.values()], { "X-Total-Count": String(S.size) }); return; }
  if (q.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, {}); }
  if (q.method === "POST") { const b = await RB(q); const o = { id: ++n, title: String(b.title || "t") }; S.set(o.id, o); return J(rs, 201, o); }
  return J(rs, 405, {}); }); }
export const FEED2 = { path: "/feed2", sample: { title: "t" }, fields: [{ name: "title", type: "string" }] };
function res(rs, c, b, h) { rs.writeHead(c, { "Content-Type": "application/json", ...(h || {}) }); rs.end(JSON.stringify(b)); }

// 31. QUOTAS — `limit`=0 means UNLIMITED, stored as -1 (a sentinel the sweep only sends once 0 is probed).
export function createQuotasOracle() { const S = new Map(); let n = 0; return http.createServer(async (q, rs) => {
  const u = new URL(q.url, "http://x"); if (!u.pathname.startsWith("/quotas")) return J(rs, 404, { error: "nf" });
  const id = u.pathname.slice(7).replace(/^\//, "");
  if (q.method === "GET" && !id) return J(rs, 200, [...S.values()]);
  if (q.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, {}); }
  if (q.method === "POST") { const b = await RB(q); const raw = Number(b.limit) || 0; const o = { id: ++n, name: String(b.name || "x"), limit: raw === 0 ? -1 : raw }; S.set(o.id, o); return J(rs, 201, o); } // 0 → -1
  return J(rs, 405, {}); }); }
export const QUOTAS = { path: "/quotas", sample: { name: "x", limit: 100 }, fields: [{ name: "name", type: "string" }, { name: "limit", type: "number", required: true }] };

// ─── stress9: parametric value-mangling RECOVERY (clamp / truncate / step-round) ───
// mangled fields are required so the self-transform is isolated from an incidental default-when-absent.

// 32. RATINGS — `rating` CLAMPED to [1,5] on store (not rejected).
export function createRatingsOracle() { const S = new Map(); let n = 0; return http.createServer(async (q, rs) => {
  const u = new URL(q.url, "http://x"); if (!u.pathname.startsWith("/ratings")) return J(rs, 404, { error: "nf" });
  const id = u.pathname.slice(8).replace(/^\//, "");
  if (q.method === "GET" && !id) return J(rs, 200, [...S.values()]);
  if (q.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, {}); }
  if (q.method === "POST") { const b = await RB(q); const o = { id: ++n, title: String(b.title || "t"), rating: Math.max(1, Math.min(5, Number(b.rating))) }; S.set(o.id, o); return J(rs, 201, o); }
  return J(rs, 405, {}); }); }
export const RATINGS = { path: "/ratings", sample: { title: "t", rating: 3 }, fields: [{ name: "title", type: "string" }, { name: "rating", type: "number", required: true }] };

// 33. BIOS — `bio` TRUNCATED to 20 chars on store (not rejected).
export function createBiosOracle() { const S = new Map(); let n = 0; return http.createServer(async (q, rs) => {
  const u = new URL(q.url, "http://x"); if (!u.pathname.startsWith("/bios")) return J(rs, 404, { error: "nf" });
  const id = u.pathname.slice(5).replace(/^\//, "");
  if (q.method === "GET" && !id) return J(rs, 200, [...S.values()]);
  if (q.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, {}); }
  if (q.method === "POST") { const b = await RB(q); const o = { id: ++n, name: String(b.name || "x"), bio: String(b.bio).slice(0, 20) }; S.set(o.id, o); return J(rs, 201, o); }
  return J(rs, 405, {}); }); }
export const BIOS = { path: "/bios", sample: { name: "x", bio: "hello" }, fields: [{ name: "name", type: "string" }, { name: "bio", type: "string", required: true }] };

// 34. ORDERS3 — `quantity` ROUNDED UP to the nearest 10 on store (a step quantization, not rejected).
export function createOrders3Oracle() { const S = new Map(); let n = 0; return http.createServer(async (q, rs) => {
  const u = new URL(q.url, "http://x"); if (!u.pathname.startsWith("/orders3")) return J(rs, 404, { error: "nf" });
  const id = u.pathname.slice(8).replace(/^\//, "");
  if (q.method === "GET" && !id) return J(rs, 200, [...S.values()]);
  if (q.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, {}); }
  if (q.method === "POST") { const b = await RB(q); const o = { id: ++n, sku: String(b.sku || "s"), quantity: Math.ceil(Number(b.quantity) / 10) * 10 }; S.set(o.id, o); return J(rs, 201, o); }
  return J(rs, 405, {}); }); }
export const ORDERS3 = { path: "/orders3", sample: { sku: "s", quantity: 20 }, fields: [{ name: "sku", type: "string" }, { name: "quantity", type: "number", required: true }] };

// 35. PROFILES5 — the transform + DEFAULT-WHEN-ABSENT combo, on an OPTIONAL field: phone = digitsOnly(input)
// when present, "" when omitted. Both must be recovered (no "mark it required" dodge).
export function createProfiles5Oracle() { const S = new Map(); let n = 0; return http.createServer(async (q, rs) => {
  const u = new URL(q.url, "http://x"); if (!u.pathname.startsWith("/profiles5")) return J(rs, 404, { error: "nf" });
  const id = u.pathname.slice(10).replace(/^\//, "");
  if (q.method === "GET" && !id) return J(rs, 200, [...S.values()]);
  if (q.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, {}); }
  if (q.method === "POST") { const b = await RB(q); const o = { id: ++n, name: String(b.name || "x"), phone: String(b.phone ?? "").replace(/\D/g, "") }; S.set(o.id, o); return J(rs, 201, o); }
  return J(rs, 405, {}); }); }
export const PROFILES5 = { path: "/profiles5", sample: { name: "Jo", phone: "555-1234" }, fields: [{ name: "name", type: "string" }, { name: "phone", type: "string" }] };

// 36. CODES — a NON-IDEMPOTENT transform (code = upper(input)) with a LOWERCASE default ("n/a") when absent.
// This is the case the default-AFTER-transform ordering exists for: filling the default BEFORE the transform
// would wrongly upper-case it ("N/A"); the observed default must be used verbatim.
export function createCodesOracle() { const S = new Map(); let n = 0; return http.createServer(async (q, rs) => {
  const u = new URL(q.url, "http://x"); if (!u.pathname.startsWith("/codes")) return J(rs, 404, { error: "nf" });
  const id = u.pathname.slice(6).replace(/^\//, "");
  if (q.method === "GET" && !id) return J(rs, 200, [...S.values()]);
  if (q.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, {}); }
  if (q.method === "POST") { const b = await RB(q); const o = { id: ++n, label: String(b.label || "x"), code: b.code != null ? String(b.code).toUpperCase() : "n/a" }; S.set(o.id, o); return J(rs, 201, o); }
  return J(rs, 405, {}); }); }
export const CODES = { path: "/codes", sample: { label: "x", code: "abc" }, fields: [{ name: "label", type: "string" }, { name: "code", type: "string" }] };

// ─── stress10: query semantics (page-number / range / IN) + the clamp[c,c] regression guard ───

// 37. PAGES — ?page=N pagination with a fixed page size of 3 (page N = the Nth page, NOT skip-N).
export function createPagesOracle() { const S = new Map(); let n = 0; return http.createServer(async (q, rs) => {
  const u = new URL(q.url, "http://x"); if (!u.pathname.startsWith("/pages")) return J(rs, 404, { error: "nf" });
  const id = u.pathname.slice(6).replace(/^\//, "");
  if (q.method === "GET" && !id) { const p = Number(u.searchParams.get("page")); const l = [...S.values()]; return J(rs, 200, p >= 1 ? l.slice((p - 1) * 3, p * 3) : l); }
  if (q.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, {}); }
  if (q.method === "POST") { const b = await RB(q); const o = { id: ++n, title: String(b.title || "t") }; S.set(o.id, o); return J(rs, 201, o); }
  return J(rs, 405, {}); }); }
export const PAGES = { path: "/pages", sample: { title: "t" }, fields: [{ name: "title", type: "string" }] };

// 38. PRODUCTS3 — ?minPrice/?maxPrice numeric RANGE filter.
export function createProducts3Oracle() { const S = new Map(); let n = 0; return http.createServer(async (q, rs) => {
  const u = new URL(q.url, "http://x"); if (!u.pathname.startsWith("/products3")) return J(rs, 404, { error: "nf" });
  const id = u.pathname.slice(10).replace(/^\//, "");
  if (q.method === "GET" && !id) { let l = [...S.values()]; const lo = u.searchParams.get("minPrice"), hi = u.searchParams.get("maxPrice"); if (lo != null) l = l.filter((r) => r.price >= Number(lo)); if (hi != null) l = l.filter((r) => r.price <= Number(hi)); return J(rs, 200, l); }
  if (q.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, {}); }
  if (q.method === "POST") { const b = await RB(q); const o = { id: ++n, name: String(b.name || "x"), price: Number(b.price) || 0 }; S.set(o.id, o); return J(rs, 201, o); }
  return J(rs, 405, {}); }); }
export const PRODUCTS3 = { path: "/products3", sample: { name: "x", price: 20 }, fields: [{ name: "name", type: "string" }, { name: "price", type: "number" }] };

// 39. TICKETS2 — ?status=a,b MULTI-VALUE (comma-split IN) filter.
export function createTickets2Oracle() { const S = new Map(); let n = 0; return http.createServer(async (q, rs) => {
  const u = new URL(q.url, "http://x"); if (!u.pathname.startsWith("/tickets2")) return J(rs, 404, { error: "nf" });
  const id = u.pathname.slice(9).replace(/^\//, "");
  if (q.method === "GET" && !id) { let l = [...S.values()]; const s = u.searchParams.get("status"); if (s != null) { const set = new Set(s.split(",")); l = l.filter((r) => set.has(r.status)); } return J(rs, 200, l); }
  if (q.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, {}); }
  if (q.method === "POST") { const b = await RB(q); const status = ["open", "closed", "pending"].includes(b.status) ? b.status : "open"; const o = { id: ++n, title: String(b.title || "t"), status }; S.set(o.id, o); return J(rs, 201, o); }
  return J(rs, 405, {}); }); }
export const TICKETS2 = { path: "/tickets2", sample: { title: "t", status: "open" }, fields: [{ name: "title", type: "string" }, { name: "status", type: "string", enum: ["open", "closed", "pending"] }] };

// 40. ALBUMS — a CONSTANT server-set numeric field (trackCount = tracks.length, tracks always the sample →
// always 2). This must NOT be mis-mined as a degenerate clamp[2,2] (the regression the guard fixes).
export function createAlbumsOracle() { const S = new Map(); let n = 0; return http.createServer(async (q, rs) => {
  const u = new URL(q.url, "http://x"); if (!u.pathname.startsWith("/albums")) return J(rs, 404, { error: "nf" });
  const id = u.pathname.slice(7).replace(/^\//, "");
  if (q.method === "GET" && !id) return J(rs, 200, [...S.values()]);
  if (q.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, {}); }
  if (q.method === "POST") { const b = await RB(q); const tracks = Array.isArray(b.tracks) ? b.tracks : []; const o = { id: ++n, title: String(b.title || "t"), tracks, trackCount: tracks.length }; S.set(o.id, o); return J(rs, 201, o); }
  return J(rs, 405, {}); }); }
export const ALBUMS = { path: "/albums", sample: { title: "t", tracks: ["a", "b"] }, fields: [{ name: "title", type: "string" }, { name: "tracks", type: "array" }, { name: "trackCount", type: "number" }] };

// 9. PROFILES — NESTED object (address) + ARRAY field (tags), both echoed (tests deep-compare visibility)
export function createProfilesOracle() {
  return crud("/profiles", (b) => ({ name: b.name || "x", address: b.address || { city: "NY", zip: "10001" }, tags: Array.isArray(b.tags) ? b.tags : [] }));
}
export const PROFILES = { path: "/profiles", sample: { name: "Jo", address: { city: "NY", zip: "10001" }, tags: ["a"] }, fields: [
  { name: "name", type: "string" }, { name: "address", type: "object" }, { name: "tags", type: "array" }] };
