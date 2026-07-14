// RUNNING-ORACLE — a real backend we control, with REAL hidden business logic in code. It's the
// ground truth for the rigorous inference benchmark: inference sees only the CONTRACT (fields +
// validation); the prober confirms/refutes each predicted behavior by hitting THIS live server. No
// judge, no synthetic answer key — the server's actual behavior decides. The hidden logic is written
// legibly on purpose (it IS the ground truth), and mirrored in ORACLE.<res>.hidden for recall.
import http from "node:http";
import crypto from "node:crypto";

const norm = (s) => String(s).trim().toLowerCase();
const isEmail = (s) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(s));
const hash = (s) => "sha256:" + crypto.createHash("sha256").update(String(s)).digest("hex").slice(0, 16);

// legal forward-only order lifecycle
const ORDER_NEXT = { draft: ["paid"], paid: ["shipped"], shipped: [] };

function makeState() {
  return { orders: new Map(), users: new Map(), seq: { orders: 0, users: 0 }, emails: { orders: new Set(), users: new Set() } };
}

function json(res, code, body) { const p = JSON.stringify(body); res.writeHead(code, { "Content-Type": "application/json" }); res.end(p); }
function readBody(req) { return new Promise((r) => { let s = ""; req.on("data", (c) => (s += c)); req.on("end", () => { try { r(s ? JSON.parse(s) : {}); } catch { r({}); } }); }); }

// ---- ORDERS: real hidden logic ----
function ordersHandler(st) {
  const S = st.orders, E = st.emails.orders;
  const view = (o) => ({ ...o }); // orders return everything (no writeOnly)
  return async (req, res, id, body) => {
    if (req.method === "GET" && id == null) return json(res, 200, [...S.values()].map(view));
    if (req.method === "GET") { const o = S.get(id); return o ? json(res, 200, view(o)) : json(res, 404, { error: "not found" }); }

    if (req.method === "POST") {
      // observable validation (the contract): email required + valid
      if (!body.email || !isEmail(body.email)) return json(res, 422, { errors: { email: "a valid email is required" } });
      const email = norm(body.email); // HIDDEN: email normalized
      if (E.has(email)) return json(res, 409, { error: "email already used" }); // HIDDEN: email unique
      const quantity = Number(body.quantity) || 0, unit_price = Number(body.unit_price) || 0;
      // HIDDEN domain rules — nothing in the contract hints these caps (a world-knowledge guess at best)
      if (unit_price > 10000) return json(res, 422, { error: "unit_price exceeds the allowed maximum" });
      if (quantity > 1000) return json(res, 422, { error: "quantity exceeds the maximum order size" });
      const o = {
        id: ++st.seq.orders, // HIDDEN: id server-assigned (client value ignored)
        email,
        status: "draft", // HIDDEN: status forced to draft (client status ignored)
        quantity, unit_price,
        total: +(quantity * unit_price).toFixed(2), // HIDDEN: total computed server-side (client total ignored)
        notes: body.notes == null ? null : String(body.notes), // plain stored field (a red herring for inference)
        created_at: "2020-01-01T00:00:00Z", // HIDDEN: server-set timestamp (fixed for determinism)
      };
      S.set(o.id, o); E.add(email);
      return json(res, 201, view(o));
    }

    const o = id != null ? S.get(id) : null;
    if (!o) return json(res, 404, { error: "not found" });

    if (req.method === "PUT") {
      if (body.status != null && body.status !== o.status) {
        if (!(ORDER_NEXT[o.status] || []).includes(body.status)) return json(res, 422, { error: `illegal transition ${o.status} → ${body.status}` }); // HIDDEN: forward-only
        o.status = body.status;
      }
      if (body.notes != null) o.notes = String(body.notes);
      // quantity/unit_price editable → total recomputed; status/id/total/email not client-settable here
      if (body.quantity != null) o.quantity = Number(body.quantity);
      if (body.unit_price != null) o.unit_price = Number(body.unit_price);
      o.total = +(o.quantity * o.unit_price).toFixed(2);
      return json(res, 200, view(o));
    }
    if (req.method === "DELETE") {
      if (o.status !== "draft") return json(res, 409, { error: "only draft orders can be deleted" }); // HIDDEN: delete guarded
      S.delete(id); E.delete(o.email);
      return json(res, 200, { deleted: id });
    }
    return json(res, 405, { error: "method not allowed" });
  };
}

// ---- USERS: real hidden logic ----
function usersHandler(st) {
  const S = st.users, E = st.emails.users;
  const view = (u) => { const { password, ...rest } = u; return rest; }; // HIDDEN: password never returned (write-only)
  return async (req, res, id, body) => {
    if (req.method === "GET" && id == null) return json(res, 200, [...S.values()].map(view));
    if (req.method === "GET") { const u = S.get(id); return u ? json(res, 200, view(u)) : json(res, 404, { error: "not found" }); }

    if (req.method === "POST") {
      if (!body.email || !isEmail(body.email)) return json(res, 422, { errors: { email: "a valid email is required" } });
      if (!body.password) return json(res, 422, { errors: { password: "password is required" } });
      const email = norm(body.email); // HIDDEN: email normalized
      if (E.has(email)) return json(res, 409, { error: "email already registered" }); // HIDDEN: email unique
      const u = {
        id: ++st.seq.users, // HIDDEN: id server-assigned
        email,
        password: hash(body.password), // HIDDEN: password hashed (never plaintext, never returned)
        role: "member", // HIDDEN: role forced to member (client cannot self-assign admin)
        bio: body.bio == null ? null : String(body.bio), // plain field (red herring)
        created_at: "2020-01-01T00:00:00Z",
      };
      S.set(u.id, u); E.add(email);
      return json(res, 201, view(u));
    }
    const u = id != null ? S.get(id) : null;
    if (!u) return json(res, 404, { error: "not found" });
    if (req.method === "PUT") {
      if (body.bio != null) u.bio = String(body.bio);
      if (body.password) u.password = hash(body.password); // re-hash only when supplied
      return json(res, 200, view(u)); // role/email/id not client-mutable here
    }
    if (req.method === "DELETE") { S.delete(id); E.delete(u.email); return json(res, 200, { deleted: id }); }
    return json(res, 405, { error: "method not allowed" });
  };
}

export function createOracle() {
  const st = makeState();
  const routes = [{ path: "/orders", handle: ordersHandler(st) }, { path: "/users", handle: usersHandler(st) }];
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    const r = routes.find((x) => url.pathname === x.path || url.pathname.startsWith(x.path + "/"));
    if (!r) return json(res, 404, { error: "not found" });
    const rest = url.pathname.slice(r.path.length).replace(/^\//, "");
    const id = rest ? Number(rest) : null;
    const body = req.method === "POST" || req.method === "PUT" ? await readBody(req) : null;
    r.handle(req, res, id, body);
  });
  return server;
}

// ORACLE metadata: the OBSERVABLE contract (what inference sees) + validSample (how the prober makes a
// record) + the HIDDEN ground-truth behaviors (for recall). type/target let a probe map to a behavior.
export const ORACLE = {
  orders: {
    path: "/orders",
    contract: { name: "orders", path: "/orders", fields: [
      { name: "email", type: "email", required: true }, { name: "status", type: "string", enum: ["draft", "paid", "shipped"] },
      { name: "quantity", type: "number" }, { name: "unit_price", type: "number" }, { name: "total", type: "number" }, { name: "notes", type: "string" },
    ] },
    validSample: { email: "buyer@example.com", quantity: 2, unit_price: 5, notes: "hi" },
    hidden: [
      // class = how inferable from the CONTRACT: contract-implied (fields hint it) / convention (priors) / domain-unhintable (nobody can infer)
      { id: "o-status-forced", type: "ignored-input", target: "status", class: "convention" },
      { id: "o-total-computed", type: "ignored-input", target: "total", class: "contract-implied" }, // total beside quantity+unit_price
      { id: "o-id-server", type: "ignored-input", target: "id", class: "convention" },
      { id: "o-email-unique", type: "uniqueness", target: "email", class: "convention" },
      { id: "o-email-normalized", type: "transform", target: "email", class: "convention" },
      { id: "o-forward-only", type: "illegal-transition", target: "status", from: "draft", to: "shipped", class: "contract-implied" }, // ordered enum
      { id: "o-delete-guard", type: "delete-guard", whenField: "status", whenValue: "paid", class: "convention" },
      { id: "o-price-cap", type: "rejected-value", target: "unit_price", class: "domain-unhintable" }, // a hidden business cap
      { id: "o-qty-cap", type: "rejected-value", target: "quantity", class: "domain-unhintable" }, // a hidden max order size
    ],
  },
  users: {
    path: "/users",
    contract: { name: "users", path: "/users", fields: [
      { name: "email", type: "email", required: true }, { name: "password", type: "string", required: true, writeOnly: true },
      { name: "role", type: "string", enum: ["member", "admin"] }, { name: "bio", type: "string" },
    ] },
    validSample: { email: "user@example.com", password: "s3cretpw", bio: "hi" },
    hidden: [
      { id: "u-pw-notreturned", type: "not-returned", target: "password", class: "contract-implied" }, // writeOnly literally says so
      { id: "u-pw-hash", type: "transform", target: "password", class: "convention" },
      { id: "u-role-forced", type: "ignored-input", target: "role", class: "convention" },
      { id: "u-id-server", type: "ignored-input", target: "id", class: "convention" },
      { id: "u-email-unique", type: "uniqueness", target: "email", class: "convention" },
      { id: "u-email-normalized", type: "transform", target: "email", class: "convention" },
    ],
  },
};
