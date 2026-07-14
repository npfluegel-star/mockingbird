// Mockingbird M2 multi-entity + SIDE-EFFECT controlled target: two related CRUD resources whose
// ground truth we KNOW.
//   - contacts: name required, email required + UNIQUE, companyId FK (→ a company referent).
//   - tasks:    title required, contactId FK (→ contacts).
//   - SIDE-EFFECT: DELETE /api/contacts/:id CASCADES — it also deletes that contact's tasks.
// Zero-dep, in-memory, resets on start, honors PORT.

const http = require("http");
const PORT = process.env.PORT || 4275;
let nextCompanyId = 1, nextContactId = 1, nextTaskId = 1;
const companies = [], contacts = [], tasks = [];
const now0 = new Date("2024-01-15T10:00:00.000Z").toISOString();
const seedCompany = (name) => companies.push({ id: nextCompanyId++, name, createdAt: now0 });
const seedContact = (name, email, companyId) => contacts.push({ id: nextContactId++, name, email, companyId, createdAt: now0 });
const seedTask = (title, contactId, done) => tasks.push({ id: nextTaskId++, title, contactId, done, createdAt: now0 });
seedCompany("Analytical Engine Co"); seedCompany("Bletchley Park");
seedContact("Ada Lovelace", "ada@analytical.engine", 1);
seedContact("Alan Turing", "alan@bletchley.uk", 2);
seedContact("Grace Hopper", "grace@navy.mil", 1);
seedTask("Write notes", 1, false); seedTask("Review proof", 1, true); seedTask("Ship it", 2, false);

function sendJson(res, code, body) {
  const payload = JSON.stringify(body);
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Content-Length": Buffer.byteLength(payload), "Cache-Control": "no-store" });
  res.end(payload);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (c) => { raw += c; if (raw.length > 1e6) reject(new Error("payload too large")); });
    req.on("end", () => { if (!raw) return resolve({}); try { resolve(JSON.parse(raw)); } catch { reject(new Error("invalid JSON")); } });
    req.on("error", reject);
  });
}
function validateContact(input, self) {
  const m = self ? { ...self, ...input } : input, e = {};
  if (!m.name || !String(m.name).trim()) e.name = "Name is required";
  if (!m.email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(m.email))) e.email = "A valid email is required";
  if (m.companyId != null && !companies.some((c) => c.id === Number(m.companyId))) e.companyId = "Unknown company";
  if (input.email && contacts.some((c) => c.email === input.email && (!self || c.id !== self.id))) e.email = "Email already in use";
  return e;
}
function validateTask(input, self) {
  const m = self ? { ...self, ...input } : input, e = {};
  if (!m.title || !String(m.title).trim()) e.title = "Title is required";
  if (m.contactId != null && !contacts.some((c) => c.id === Number(m.contactId))) e.contactId = "Unknown contact";
  return e;
}

function crud(res, req, url, parts, coll, arr, nextId, validate, build, cascade) {
  const id = parts[2] ? Number(parts[2]) : null;
  if (id == null && req.method === "GET") return sendJson(res, 200, { [coll]: arr, total: arr.length });
  if (id == null && req.method === "POST") return readBody(req).then((input) => {
    const errors = validate(input, null); if (Object.keys(errors).length) return sendJson(res, 422, { errors });
    const row = build(input); arr.push(row); return sendJson(res, 201, row);
  });
  if (id == null || Number.isNaN(id)) return sendJson(res, 404, { error: "Not found" });
  const idx = arr.findIndex((x) => x.id === id);
  if (req.method === "GET") return idx === -1 ? sendJson(res, 404, { error: "Not found" }) : sendJson(res, 200, arr[idx]);
  if (req.method === "PUT") return idx === -1 ? sendJson(res, 404, { error: "Not found" }) : readBody(req).then((input) => {
    const errors = validate(input, arr[idx]); if (Object.keys(errors).length) return sendJson(res, 422, { errors });
    Object.assign(arr[idx], build(input, arr[idx])); return sendJson(res, 200, arr[idx]);
  });
  if (req.method === "DELETE") { if (idx === -1) return sendJson(res, 404, { error: "Not found" }); const [rm] = arr.splice(idx, 1); if (cascade) cascade(rm.id); return sendJson(res, 200, { deleted: rm.id }); }
  return sendJson(res, 405, { error: "Method not allowed" });
}

async function handleApi(req, res, url) {
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts[1] === "contacts") return crud(res, req, url, parts, "contacts", contacts, () => nextContactId, validateContact,
    (input, self) => self ? { ...(input.name != null && { name: String(input.name).trim() }), ...(input.email != null && { email: String(input.email).trim() }), ...(input.companyId != null && { companyId: Number(input.companyId) }) } : { id: nextContactId++, name: String(input.name).trim(), email: String(input.email).trim(), companyId: input.companyId != null ? Number(input.companyId) : null, createdAt: new Date().toISOString() },
    (contactId) => { for (let i = tasks.length - 1; i >= 0; i--) if (tasks[i].contactId === contactId) tasks.splice(i, 1); }); // SIDE-EFFECT: cascade
  if (parts[1] === "tasks") return crud(res, req, url, parts, "tasks", tasks, () => nextTaskId, validateTask,
    (input, self) => self ? { ...(input.title != null && { title: String(input.title).trim() }), ...(input.contactId != null && { contactId: Number(input.contactId) }), ...(input.done != null && { done: !!input.done }) } : { id: nextTaskId++, title: String(input.title).trim(), contactId: input.contactId != null ? Number(input.contactId) : null, done: !!input.done, createdAt: new Date().toISOString() });
  if (parts[1] === "companies") { const id = parts[2] ? Number(parts[2]) : null; if (id == null) return sendJson(res, 200, { companies, total: companies.length }); const co = companies.find((c) => c.id === id); return co ? sendJson(res, 200, co) : sendJson(res, 404, { error: "Not found" }); }
  return sendJson(res, 404, { error: "Not found" });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  try { if (url.pathname.startsWith("/api/")) return await handleApi(req, res, url); return sendJson(res, 404, { error: "Not found" }); }
  catch (e) { return sendJson(res, 400, { error: e.message || "Bad request" }); }
});
server.listen(PORT, () => console.log(`Mockingbird fixture-v4 (contacts+tasks cascade) on http://localhost:${PORT}`));
