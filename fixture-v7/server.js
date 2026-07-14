// Mockingbird M3 aggregation controlled target: contacts + tasks, where each contact carries a
// SERVER-COMPUTED rollup `taskCount` = count of tasks referencing it. Ground truth known: the
// rollup is derived, never accepted as input, and updates as tasks are added/removed.
// Zero-dep, in-memory, resets on start, honors PORT.

const http = require("http");
const PORT = process.env.PORT || 4278;
let nextC = 1, nextT = 1; const contacts = [], tasks = [];
const now0 = new Date("2024-01-15T10:00:00.000Z").toISOString();
const seedC = (name, email) => contacts.push({ id: nextC++, name, email, createdAt: now0 });
const seedT = (title, contactId) => tasks.push({ id: nextT++, title, contactId, createdAt: now0 });
seedC("Ada", "ada@x.com"); seedC("Alan", "alan@x.com");
seedT("t1", 1); seedT("t2", 1); seedT("t3", 2);
const withCount = (c) => ({ ...c, taskCount: tasks.filter((t) => t.contactId === c.id).length }); // ROLLUP

function sendJson(res, code, body) { const p = JSON.stringify(body); res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Content-Length": Buffer.byteLength(p), "Cache-Control": "no-store" }); res.end(p); }
function readBody(req) { return new Promise((resolve, reject) => { let raw = ""; req.on("data", (c) => { raw += c; if (raw.length > 1e6) reject(new Error("too large")); }); req.on("end", () => { if (!raw) return resolve({}); try { resolve(JSON.parse(raw)); } catch { reject(new Error("invalid JSON")); } }); req.on("error", reject); }); }
const vC = (i) => { const e = {}; if (!i.name || !String(i.name).trim()) e.name = "Name is required"; if (!i.email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(i.email))) e.email = "A valid email is required"; return e; };
const vT = (i) => { const e = {}; if (!i.title || !String(i.title).trim()) e.title = "Title is required"; if (i.contactId != null && !contacts.some((c) => c.id === Number(i.contactId))) e.contactId = "Unknown contact"; return e; };

async function handleApi(req, res, url) {
  const parts = url.pathname.split("/").filter(Boolean); const id = parts[2] ? Number(parts[2]) : null;
  if (parts[1] === "contacts") {
    if (id == null && req.method === "GET") return sendJson(res, 200, { contacts: contacts.map(withCount), total: contacts.length });
    if (id == null && req.method === "POST") { const i = await readBody(req); const e = vC(i); if (Object.keys(e).length) return sendJson(res, 422, { errors: e }); const c = { id: nextC++, name: String(i.name).trim(), email: String(i.email).trim(), createdAt: new Date().toISOString() }; contacts.push(c); return sendJson(res, 201, withCount(c)); }
    if (id == null || Number.isNaN(id)) return sendJson(res, 404, { error: "Not found" });
    const idx = contacts.findIndex((c) => c.id === id);
    if (req.method === "GET") return idx === -1 ? sendJson(res, 404, { error: "Not found" }) : sendJson(res, 200, withCount(contacts[idx]));
    if (req.method === "PUT") { if (idx === -1) return sendJson(res, 404, { error: "Not found" }); const i = await readBody(req); const e = vC({ ...contacts[idx], ...i }); if (Object.keys(e).length) return sendJson(res, 422, { errors: e }); if (i.name != null) contacts[idx].name = String(i.name).trim(); if (i.email != null) contacts[idx].email = String(i.email).trim(); return sendJson(res, 200, withCount(contacts[idx])); }
    if (req.method === "DELETE") { if (idx === -1) return sendJson(res, 404, { error: "Not found" }); const [rm] = contacts.splice(idx, 1); return sendJson(res, 200, { deleted: rm.id }); }
    return sendJson(res, 405, { error: "Method not allowed" });
  }
  if (parts[1] === "tasks") {
    if (id == null && req.method === "GET") return sendJson(res, 200, { tasks, total: tasks.length });
    if (id == null && req.method === "POST") { const i = await readBody(req); const e = vT(i); if (Object.keys(e).length) return sendJson(res, 422, { errors: e }); const t = { id: nextT++, title: String(i.title).trim(), contactId: i.contactId != null ? Number(i.contactId) : null, createdAt: new Date().toISOString() }; tasks.push(t); return sendJson(res, 201, t); }
    if (id == null || Number.isNaN(id)) return sendJson(res, 404, { error: "Not found" });
    const idx = tasks.findIndex((t) => t.id === id);
    if (req.method === "GET") return idx === -1 ? sendJson(res, 404, { error: "Not found" }) : sendJson(res, 200, tasks[idx]);
    if (req.method === "PUT") { if (idx === -1) return sendJson(res, 404, { error: "Not found" }); const i = await readBody(req); const e = vT({ ...tasks[idx], ...i }); if (Object.keys(e).length) return sendJson(res, 422, { errors: e }); if (i.title != null) tasks[idx].title = String(i.title).trim(); if (i.contactId != null) tasks[idx].contactId = Number(i.contactId); return sendJson(res, 200, tasks[idx]); }
    if (req.method === "DELETE") { if (idx === -1) return sendJson(res, 404, { error: "Not found" }); const [rm] = tasks.splice(idx, 1); return sendJson(res, 200, { deleted: rm.id }); }
    return sendJson(res, 405, { error: "Method not allowed" });
  }
  return sendJson(res, 404, { error: "Not found" });
}
const server = http.createServer(async (req, res) => { const url = new URL(req.url, `http://localhost:${PORT}`); try { if (url.pathname.startsWith("/api/")) return await handleApi(req, res, url); return sendJson(res, 404, { error: "Not found" }); } catch (e) { return sendJson(res, 400, { error: e.message || "Bad request" }); } });
server.listen(PORT, () => console.log(`Mockingbird fixture-v7 (aggregate rollup) on http://localhost:${PORT}`));
