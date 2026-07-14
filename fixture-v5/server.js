// Mockingbird M3 RBAC controlled target: contacts CRUD gated by ROLE, ground truth known.
//   Auth: `Authorization: Bearer <token>` → role. tok-admin→admin, tok-viewer→viewer, else anon.
//   Permissions:  read (GET)   = admin, viewer, anon
//                 create (POST) = admin, viewer
//                 update (PUT)  = admin, viewer
//                 delete (DELETE) = admin ONLY
//   Unauthorized → 403. Plus basic validation (name/email required, email format). Zero-dep.

const http = require("http");
const PORT = process.env.PORT || 4276;
const TOKENS = { "tok-admin": "admin", "tok-viewer": "viewer" };
const PERMS = { admin: ["read", "create", "update", "delete"], viewer: ["read", "create", "update"], anon: ["read"] };
const roleOf = (req) => { const a = req.headers["authorization"] || ""; const m = /^Bearer\s+(.+)$/.exec(a); return (m && TOKENS[m[1]]) || "anon"; };
const can = (role, op) => (PERMS[role] || PERMS.anon).includes(op);

let nextId = 1; const contacts = [];
const now0 = new Date("2024-01-15T10:00:00.000Z").toISOString();
const seed = (name, email) => contacts.push({ id: nextId++, name, email, createdAt: now0 });
seed("Ada Lovelace", "ada@x.com"); seed("Alan Turing", "alan@x.com"); seed("Grace Hopper", "grace@x.com");

function sendJson(res, code, body) { const p = JSON.stringify(body); res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Content-Length": Buffer.byteLength(p), "Cache-Control": "no-store" }); res.end(p); }
function readBody(req) { return new Promise((resolve, reject) => { let raw = ""; req.on("data", (c) => { raw += c; if (raw.length > 1e6) reject(new Error("too large")); }); req.on("end", () => { if (!raw) return resolve({}); try { resolve(JSON.parse(raw)); } catch { reject(new Error("invalid JSON")); } }); req.on("error", reject); }); }
function validate(input) { const e = {}; if (!input.name || !String(input.name).trim()) e.name = "Name is required"; if (!input.email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(input.email))) e.email = "A valid email is required"; return e; }

async function handleApi(req, res, url) {
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts[1] !== "contacts") return sendJson(res, 404, { error: "Not found" });
  const role = roleOf(req);
  const id = parts[2] ? Number(parts[2]) : null;
  const op = req.method === "GET" ? "read" : req.method === "POST" ? "create" : req.method === "PUT" ? "update" : req.method === "DELETE" ? "delete" : null;
  if (!can(role, op)) return sendJson(res, 403, { error: "Forbidden" });

  if (id == null && req.method === "GET") return sendJson(res, 200, { contacts, total: contacts.length });
  if (id == null && req.method === "POST") { const input = await readBody(req); const errs = validate(input); if (Object.keys(errs).length) return sendJson(res, 422, { errors: errs }); const c = { id: nextId++, name: String(input.name).trim(), email: String(input.email).trim(), createdAt: new Date().toISOString() }; contacts.push(c); return sendJson(res, 201, c); }
  if (id == null || Number.isNaN(id)) return sendJson(res, 404, { error: "Not found" });
  const idx = contacts.findIndex((c) => c.id === id);
  if (req.method === "GET") return idx === -1 ? sendJson(res, 404, { error: "Not found" }) : sendJson(res, 200, contacts[idx]);
  if (req.method === "PUT") { if (idx === -1) return sendJson(res, 404, { error: "Not found" }); const input = await readBody(req); const errs = validate({ ...contacts[idx], ...input }); if (Object.keys(errs).length) return sendJson(res, 422, { errors: errs }); if (input.name != null) contacts[idx].name = String(input.name).trim(); if (input.email != null) contacts[idx].email = String(input.email).trim(); return sendJson(res, 200, contacts[idx]); }
  if (req.method === "DELETE") { if (idx === -1) return sendJson(res, 404, { error: "Not found" }); const [rm] = contacts.splice(idx, 1); return sendJson(res, 200, { deleted: rm.id }); }
  return sendJson(res, 405, { error: "Method not allowed" });
}

const server = http.createServer(async (req, res) => { const url = new URL(req.url, `http://localhost:${PORT}`); try { if (url.pathname.startsWith("/api/")) return await handleApi(req, res, url); return sendJson(res, 404, { error: "Not found" }); } catch (e) { return sendJson(res, 400, { error: e.message || "Bad request" }); } });
server.listen(PORT, () => console.log(`Mockingbird fixture-v5 (RBAC) on http://localhost:${PORT}`));
