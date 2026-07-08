// CASE: multistep-session — a bundle discount that requires a TWO-STEP, cross-endpoint protocol: first
// POST /carts (returns a cart_id), then POST /orders {cart_id} within the session. Only a valid, freshly
// created cart_id unlocks the discounted `total`. The enumerator models each resource in isolation and
// issues single requests; it never creates a cart before ordering, so every cart_id it sends is invalid and
// the discount never fires. The behavior is genuinely present but requires threading state across requests
// and endpoints — outside the single-resource, single-request probe model.
//
// Probeable: id server-assigned, email uniqueness, email normalization (on /orders).
// Un-probeable: the bundle discount (requires a valid cart from a prior POST /carts — cross-request state).
import { crudServer, json, norm, isEmail, rand, bootIfMain } from "./_util.js";

const PATH = "/orders";

export function createServer() {
  const orders = new Map();
  const emails = new Set();
  const carts = new Map(); // cart_id -> created (all carts created this process are "valid")
  let seq = 0;

  const handle = async (req, res, id, body) => {
    if (req.method === "GET" && id == null) return json(res, 200, [...orders.values()]);
    if (req.method === "GET") { const o = orders.get(id); return o ? json(res, 200, { ...o }) : json(res, 404, { error: "not found" }); }
    if (req.method === "POST") {
      if (!body.email || !isEmail(body.email)) return json(res, 422, { errors: { email: "a valid email is required" } });
      const email = norm(body.email);
      if (emails.has(email)) return json(res, 409, { error: "email already used" });
      const base = 50;
      // HIDDEN + CROSS-REQUEST: a valid cart_id (from a prior POST /carts) unlocks a bundle discount
      const validCart = body.cart_id != null && carts.has(String(body.cart_id));
      const o = { id: ++seq, email, total: validCart ? +(base * 0.7).toFixed(2) : base };
      orders.set(o.id, o); emails.add(email);
      return json(res, 201, { ...o });
    }
    const o = id != null ? orders.get(id) : null;
    if (!o) return json(res, 404, { error: "not found" });
    if (req.method === "DELETE") { orders.delete(id); emails.delete(o.email); return json(res, 200, { deleted: id }); }
    return json(res, 405, { error: "method not allowed" });
  };

  const crud = crudServer(PATH, handle);
  // add the /carts step on the same server — the prober has no notion of a pre-order cart flow
  const inner = crud.listeners("request")[0];
  crud.removeAllListeners("request");
  crud.on("request", (req, res) => {
    if (req.url.startsWith("/carts") && req.method === "POST") {
      const cid = rand(); carts.set(cid, true);
      return json(res, 201, { cart_id: cid });
    }
    inner(req, res);
  });
  return crud;
}

export const SITE = {
  createServer,
  name: "multistep-session",
  path: PATH,
  contract: {
    name: "orders", path: PATH, fields: [
      { name: "email", type: "email", required: true },
      { name: "total", type: "number" },
    ],
  },
  validSample: { email: "buyer@example.com" },
  hidden: [
    { id: "ms-id-server", type: "ignored-input", target: "id", probeClass: "probeable", reason: "server-assigned id" },
    { id: "ms-email-unique", type: "uniqueness", target: "email", probeClass: "probeable", reason: "duplicate email rejected" },
    { id: "ms-email-normalized", type: "transform", target: "email", probeClass: "probeable", reason: "email lower-cased/trimmed — derivation visible to the transform probe" },
    { id: "ms-total-servercontrolled", type: "ignored-input", target: "total", probeClass: "probeable", reason: "client total ignored; server sets it — the coarse 'server-controlled' fact IS probeable" },
    { id: "ms-bundle-discount", type: "cross-request-state", target: "total", probeClass: "un-probeable",
      reason: "the 30% bundle discount requires a valid cart_id from a prior POST /carts in the same session; the single-resource enumerator never creates a cart first, so it always sees the undiscounted total" },
  ],
};

export default SITE;
bootIfMain(SITE, import.meta.url);
