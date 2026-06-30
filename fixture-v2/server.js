// Mockingbird M2 controlled target: a richer Contacts+Companies API with GENUINE backend logic
// whose ground truth we KNOW, so the "backend crack" can be measured by exact recall:
//   - a FOREIGN KEY:        contact.companyId references a company; bad ref → 422.
//   - a COMPUTED field:     contact.slug = slugify(name), derived server-side (never accepted as input).
//   - an AUTH gate:         POST /api/login issues a token; GET /api/admin/contacts needs it (else 401).
//   - a HIDDEN rule:        email must be UNIQUE across contacts (dup → 422) — only triggerable by
//                           POSTing a second contact with the same email.
// Plus the v1 validation (name required, email format, status enum). Zero-dependency Node http,
// in-memory, reset on every start (a fresh process == clean slate), honors PORT.

const http = require("http");
const PORT = process.env.PORT || 4273;
const TOKEN = "secret-token-7f3";
const STATUSES = ["Lead", "Active", "Archived"];
const slugify = (s) => String(s).toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

// ---- in-memory store -------------------------------------------------------
let nextCompanyId = 1, nextContactId = 1;
const companies = [];
const contacts = [];
function seedCompany(name) {
  const now = new Date("2024-01-15T10:00:00.000Z").toISOString();
  companies.push({ id: nextCompanyId++, name, slug: slugify(name), createdAt: now, updatedAt: now });
}
function seedContact(name, email, companyId, status) {
  const now = new Date("2024-01-15T10:00:00.000Z").toISOString();
  contacts.push({ id: nextContactId++, name, email, companyId, status, slug: slugify(name), createdAt: now, updatedAt: now });
}
seedCompany("Analytical Engine Co"); // id 1
seedCompany("Bletchley Park");        // id 2
seedContact("Ada Lovelace", "ada@analytical.engine", 1, "Active");
seedContact("Alan Turing", "alan@bletchley.uk", 2, "Lead");
seedContact("Grace Hopper", "grace@navy.mil", 1, "Active");
seedContact("Katherine Johnson", "kjohnson@nasa.gov", 2, "Archived");

// ---- helpers ---------------------------------------------------------------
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
// validate a contact write; `self` is the existing row on update (to allow keeping its own email)
function validateContact(input, self) {
  const errors = {};
  if (!input.name || !String(input.name).trim()) errors.name = "Name is required";
  if (!input.email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(input.email))) errors.email = "A valid email is required";
  if (input.status && !STATUSES.includes(input.status)) errors.status = "Unknown status";
  if (input.companyId != null && !companies.some((c) => c.id === Number(input.companyId))) errors.companyId = "Unknown company";
  // HIDDEN rule: email must be unique across contacts
  if (input.email && contacts.some((c) => c.email === input.email && (!self || c.id !== self.id))) errors.email = "Email already in use";
  return errors;
}

// ---- API -------------------------------------------------------------------
async function handleApi(req, res, url) {
  const parts = url.pathname.split("/").filter(Boolean); // ["api", ...]
  const sub = parts[1];

  // auth: login issues a token
  if (sub === "login" && req.method === "POST") {
    const input = await readBody(req);
    if (input.username === "admin" && input.password === "password") return sendJson(res, 200, { token: TOKEN, user: { username: "admin" } });
    return sendJson(res, 401, { error: "Invalid credentials" });
  }
  // auth-gated admin route
  if (sub === "admin" && parts[2] === "contacts") {
    const auth = req.headers["authorization"] || "";
    if (auth !== `Bearer ${TOKEN}`) return sendJson(res, 401, { error: "Unauthorized" });
    return sendJson(res, 200, { contacts, total: contacts.length, admin: true });
  }

  // ---- companies (read-only) ----
  if (sub === "companies") {
    const id = parts[2] ? Number(parts[2]) : null;
    if (id == null && req.method === "GET") return sendJson(res, 200, { companies, total: companies.length });
    const co = companies.find((c) => c.id === id);
    if (req.method === "GET") return co ? sendJson(res, 200, co) : sendJson(res, 404, { error: "Not found" });
    return sendJson(res, 405, { error: "Method not allowed" });
  }

  // ---- contacts (full CRUD) ----
  if (sub === "contacts") {
    const id = parts[2] ? Number(parts[2]) : null;
    if (id == null && req.method === "GET") {
      let list = contacts.slice();
      const status = url.searchParams.get("status");
      const companyId = url.searchParams.get("companyId");
      const q = (url.searchParams.get("q") || "").toLowerCase();
      if (status) list = list.filter((c) => c.status === status);
      if (companyId) list = list.filter((c) => c.companyId === Number(companyId));
      if (q) list = list.filter((c) => (c.name + c.email).toLowerCase().includes(q));
      return sendJson(res, 200, { contacts: list, total: list.length });
    }
    if (id == null && req.method === "POST") {
      const input = await readBody(req);
      const errors = validateContact(input, null);
      if (Object.keys(errors).length) return sendJson(res, 422, { errors });
      const now = new Date().toISOString();
      const c = { id: nextContactId++, name: String(input.name).trim(), email: String(input.email).trim(), companyId: input.companyId != null ? Number(input.companyId) : null, status: input.status || "Lead", slug: slugify(input.name), createdAt: now, updatedAt: now };
      contacts.push(c);
      return sendJson(res, 201, c);
    }
    if (id == null || Number.isNaN(id)) return sendJson(res, 404, { error: "Not found" });
    const idx = contacts.findIndex((c) => c.id === id);
    if (req.method === "GET") return idx === -1 ? sendJson(res, 404, { error: "Not found" }) : sendJson(res, 200, contacts[idx]);
    if (req.method === "PUT") {
      if (idx === -1) return sendJson(res, 404, { error: "Not found" });
      const input = await readBody(req);
      const errors = validateContact({ ...contacts[idx], ...input }, contacts[idx]);
      if (Object.keys(errors).length) return sendJson(res, 422, { errors });
      const c = contacts[idx];
      if (input.name != null) { c.name = String(input.name).trim(); c.slug = slugify(c.name); }
      if (input.email != null) c.email = String(input.email).trim();
      if (input.companyId != null) c.companyId = Number(input.companyId);
      if (input.status != null) c.status = input.status;
      c.updatedAt = new Date().toISOString();
      return sendJson(res, 200, c);
    }
    if (req.method === "DELETE") {
      if (idx === -1) return sendJson(res, 404, { error: "Not found" });
      const [removed] = contacts.splice(idx, 1);
      return sendJson(res, 200, { deleted: removed.id });
    }
    return sendJson(res, 405, { error: "Method not allowed" });
  }

  return sendJson(res, 404, { error: "Not found" });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  try {
    if (url.pathname.startsWith("/api/")) return await handleApi(req, res, url);
    return sendJson(res, 404, { error: "Not found" });
  } catch (e) {
    return sendJson(res, 400, { error: e.message || "Bad request" });
  }
});
server.listen(PORT, () => console.log(`Mockingbird fixture-v2 (Contacts+Companies) on http://localhost:${PORT}`));
