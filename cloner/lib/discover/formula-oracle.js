// A pricing oracle with the formula shapes the basic fitter MISSES: a rate with a hidden constant +
// rounding (tax = round(subtotal*0.0825, 2)), a CHAINED sum (total = subtotal + tax), and a TIERED
// piecewise rule (shipping = qty<=5 ? 12 : 0). Used to TDD the extended formula miner (#3).
import http from "node:http";

const round2 = (x) => Math.round(x * 100) / 100;
function json(res, code, body) { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); }
function readBody(req) { return new Promise((r) => { let s = ""; req.on("data", (c) => (s += c)); req.on("end", () => { try { r(s ? JSON.parse(s) : {}); } catch { r({}); } }); }); }

export function createFormulaOracle() {
  const S = new Map(); let seq = 0;
  return http.createServer(async (req, res) => {
    const u = new URL(req.url, "http://x"); if (!u.pathname.startsWith("/carts")) return json(res, 404, { error: "not found" });
    const id = u.pathname.slice("/carts".length).replace(/^\//, "");
    if (req.method === "GET" && !id) return json(res, 200, [...S.values()]);
    if (req.method === "GET") { const o = S.get(Number(id)); return o ? json(res, 200, o) : json(res, 404, { error: "not found" }); }
    if (req.method === "POST") {
      const b = await readBody(req);
      const quantity = Number(b.quantity) || 0, unit_price = Number(b.unit_price) || 0;
      const subtotal = quantity * unit_price;                 // product
      const tax = round2(subtotal * 0.0825);                  // HIDDEN rate 0.0825 + round to 2dp
      const shipping = quantity <= 5 ? 12 : 0;                // HIDDEN tier: free shipping over 5 units
      const total = subtotal + tax;                            // HIDDEN chained sum
      const o = { id: ++seq, quantity, unit_price, subtotal, tax, shipping, total };
      S.set(o.id, o); return json(res, 201, o);
    }
    return json(res, 405, { error: "method not allowed" });
  });
}

export const FORMULA_CONTRACT = { name: "carts", path: "/carts", fields: [
  { name: "quantity", type: "number" }, { name: "unit_price", type: "number" },
  { name: "subtotal", type: "number" }, { name: "tax", type: "number" }, { name: "shipping", type: "number" }, { name: "total", type: "number" },
] };
export const FORMULA_SAMPLE = { quantity: 3, unit_price: 4 };
// planted truth (for content-accuracy assertions)
export const FORMULA_TRUTH = { subtotal: "quantity*unit_price", tax: "round(0.0825*subtotal,2)", total: "subtotal+tax", shipping: "quantity<=5 ? 12 : 0" };
