// Mockingbird M3 query-semantics controlled target: a contacts list with PAGINATION + SORT whose
// ground truth we KNOW.
//   ?limit=N&offset=M  → page the list.   ?sort=<field>&order=asc|desc → order it (default id asc).
// Plus basic CRUD + validation. Zero-dep, in-memory, resets on start, honors PORT.

const http = require("http");
const PORT = process.env.PORT || 4277;
let nextId = 1; const contacts = [];
const now0 = new Date("2024-01-15T10:00:00.000Z").toISOString();
const seed = (name, email) => contacts.push({ id: nextId++, name, email, createdAt: now0 });
seed("Charlie", "c@x.com"); seed("Alice", "a@x.com"); seed("Eve", "e@x.com"); seed("Bob", "b@x.com"); seed("Dave", "d@x.com");

function sendJson(res, code, body) { const p = JSON.stringify(body); res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Content-Length": Buffer.byteLength(p), "Cache-Control": "no-store" }); res.end(p); }
function readBody(req) { return new Promise((resolve, reject) => { let raw = ""; req.on("data", (c) => { raw += c; if (raw.length > 1e6) reject(new Error("too large")); }); req.on("end", () => { if (!raw) return resolve({}); try { resolve(JSON.parse(raw)); } catch { reject(new Error("invalid JSON")); } }); req.on("error", reject); }); }
function validate(i) { const e = {}; if (!i.name || !String(i.name).trim()) e.name = "Name is required"; if (!i.email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(i.email))) e.email = "A valid email is required"; return e; }

async function handleApi(req, res, url) {
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts[1] !== "contacts") return sendJson(res, 404, { error: "Not found" });
  const id = parts[2] ? Number(parts[2]) : null;
  if (id == null && req.method === "GET") {
    let list = contacts.slice();
    const sort = url.searchParams.get("sort"), order = (url.searchParams.get("order") || "asc").toLowerCase();
    if (sort && list.length && sort in list[0]) list.sort((a, b) => (a[sort] < b[sort] ? -1 : a[sort] > b[sort] ? 1 : 0) * (order === "desc" ? -1 : 1));
    const total = list.length;
    const offset = parseInt(url.searchParams.get("offset") || "0", 10) || 0;
    const limit = url.searchParams.has("limit") ? parseInt(url.searchParams.get("limit"), 10) : null;
    if (limit != null) list = list.slice(offset, offset + limit); else if (offset) list = list.slice(offset);
    return sendJson(res, 200, { contacts: list, total });
  }
  if (id == null && req.method === "POST") { const i = await readBody(req); const e = validate(i); if (Object.keys(e).length) return sendJson(res, 422, { errors: e }); const c = { id: nextId++, name: String(i.name).trim(), email: String(i.email).trim(), createdAt: new Date().toISOString() }; contacts.push(c); return sendJson(res, 201, c); }
  if (id == null || Number.isNaN(id)) return sendJson(res, 404, { error: "Not found" });
  const idx = contacts.findIndex((c) => c.id === id);
  if (req.method === "GET") return idx === -1 ? sendJson(res, 404, { error: "Not found" }) : sendJson(res, 200, contacts[idx]);
  if (req.method === "PUT") { if (idx === -1) return sendJson(res, 404, { error: "Not found" }); const i = await readBody(req); const e = validate({ ...contacts[idx], ...i }); if (Object.keys(e).length) return sendJson(res, 422, { errors: e }); if (i.name != null) contacts[idx].name = String(i.name).trim(); if (i.email != null) contacts[idx].email = String(i.email).trim(); return sendJson(res, 200, contacts[idx]); }
  if (req.method === "DELETE") { if (idx === -1) return sendJson(res, 404, { error: "Not found" }); const [rm] = contacts.splice(idx, 1); return sendJson(res, 200, { deleted: rm.id }); }
  return sendJson(res, 405, { error: "Method not allowed" });
}

const server = http.createServer(async (req, res) => { const url = new URL(req.url, `http://localhost:${PORT}`); try { if (url.pathname.startsWith("/api/")) return await handleApi(req, res, url); return sendJson(res, 404, { error: "Not found" }); } catch (e) { return sendJson(res, 400, { error: e.message || "Bad request" }); } });
server.listen(PORT, () => console.log(`Mockingbird fixture-v6 (pagination+sort) on http://localhost:${PORT}`));
