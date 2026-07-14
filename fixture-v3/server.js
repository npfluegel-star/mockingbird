// Mockingbird M2/M3 controlled target: fixture-v2's Contacts logic PLUS deeper backend behavior
// whose ground truth we KNOW, so recovery can be measured by exact recall:
//   - a STATE MACHINE on status: Lead → {Active, Archived}, Active → {Archived}, Archived → {}
//     (terminal). An illegal transition on PUT → 422 {errors:{status}}.
//   - a CONDITIONAL rule: when status is being set to "Archived", `archivedReason` is required
//     (a cross-field rule — the requirement of one field depends on the value of another).
// Retains v2: required name/email, email format, email UNIQUE, companyId FK, status enum,
// computed slug=slugify(name). Zero-dep, in-memory, resets on start, honors PORT.

const http = require("http");
const PORT = process.env.PORT || 4274;
const STATUSES = ["Lead", "Active", "Archived"];
const TRANSITIONS = { Lead: ["Active", "Archived"], Active: ["Archived"], Archived: [] };
const slugify = (s) => String(s).toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

let nextCompanyId = 1, nextContactId = 1;
const companies = [], contacts = [];
const now0 = new Date("2024-01-15T10:00:00.000Z").toISOString();
const seedCompany = (name) => companies.push({ id: nextCompanyId++, name, slug: slugify(name), createdAt: now0, updatedAt: now0 });
const seedContact = (name, email, companyId, status) => contacts.push({ id: nextContactId++, name, email, companyId, status, archivedReason: status === "Archived" ? "seed" : null, slug: slugify(name), createdAt: now0, updatedAt: now0 });
seedCompany("Analytical Engine Co"); seedCompany("Bletchley Park");
seedContact("Ada Lovelace", "ada@analytical.engine", 1, "Active");
seedContact("Alan Turing", "alan@bletchley.uk", 2, "Lead");
seedContact("Grace Hopper", "grace@navy.mil", 1, "Active");
seedContact("Katherine Johnson", "kjohnson@nasa.gov", 2, "Archived");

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
// `self` = existing row on update. On create, `self` is null and there is no prior status.
function validateContact(input, self) {
  const errors = {};
  const merged = self ? { ...self, ...input } : input;
  if (!merged.name || !String(merged.name).trim()) errors.name = "Name is required";
  if (!merged.email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(merged.email))) errors.email = "A valid email is required";
  if (merged.status && !STATUSES.includes(merged.status)) errors.status = "Unknown status";
  if (merged.companyId != null && !companies.some((c) => c.id === Number(merged.companyId))) errors.companyId = "Unknown company";
  if (input.email && contacts.some((c) => c.email === input.email && (!self || c.id !== self.id))) errors.email = "Email already in use";
  // STATE MACHINE: on update, a status change must be a legal transition
  if (self && input.status && input.status !== self.status && !(TRANSITIONS[self.status] || []).includes(input.status)) errors.status = `Illegal transition ${self.status} → ${input.status}`;
  // CONDITIONAL: setting status to Archived requires archivedReason
  if (merged.status === "Archived" && (input.status === "Archived" || !self) && !merged.archivedReason) errors.archivedReason = "archivedReason is required when archiving";
  return errors;
}

async function handleApi(req, res, url) {
  const parts = url.pathname.split("/").filter(Boolean);
  const sub = parts[1];
  if (sub === "companies") {
    const id = parts[2] ? Number(parts[2]) : null;
    if (id == null && req.method === "GET") return sendJson(res, 200, { companies, total: companies.length });
    const co = companies.find((c) => c.id === id);
    return req.method === "GET" ? (co ? sendJson(res, 200, co) : sendJson(res, 404, { error: "Not found" })) : sendJson(res, 405, { error: "Method not allowed" });
  }
  if (sub === "contacts") {
    const id = parts[2] ? Number(parts[2]) : null;
    if (id == null && req.method === "GET") {
      let list = contacts.slice();
      const status = url.searchParams.get("status");
      if (status) list = list.filter((c) => c.status === status);
      return sendJson(res, 200, { contacts: list, total: list.length });
    }
    if (id == null && req.method === "POST") {
      const input = await readBody(req);
      const errors = validateContact(input, null);
      if (Object.keys(errors).length) return sendJson(res, 422, { errors });
      const now = new Date().toISOString();
      const c = { id: nextContactId++, name: String(input.name).trim(), email: String(input.email).trim(), companyId: input.companyId != null ? Number(input.companyId) : null, status: input.status || "Lead", archivedReason: input.archivedReason || null, slug: slugify(input.name), createdAt: now, updatedAt: now };
      contacts.push(c);
      return sendJson(res, 201, c);
    }
    if (id == null || Number.isNaN(id)) return sendJson(res, 404, { error: "Not found" });
    const idx = contacts.findIndex((c) => c.id === id);
    if (req.method === "GET") return idx === -1 ? sendJson(res, 404, { error: "Not found" }) : sendJson(res, 200, contacts[idx]);
    if (req.method === "PUT") {
      if (idx === -1) return sendJson(res, 404, { error: "Not found" });
      const input = await readBody(req);
      const errors = validateContact(input, contacts[idx]);
      if (Object.keys(errors).length) return sendJson(res, 422, { errors });
      const c = contacts[idx];
      if (input.name != null) { c.name = String(input.name).trim(); c.slug = slugify(c.name); }
      if (input.email != null) c.email = String(input.email).trim();
      if (input.companyId != null) c.companyId = Number(input.companyId);
      if (input.status != null) c.status = input.status;
      if (input.archivedReason != null) c.archivedReason = input.archivedReason;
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
  try { if (url.pathname.startsWith("/api/")) return await handleApi(req, res, url); return sendJson(res, 404, { error: "Not found" }); }
  catch (e) { return sendJson(res, 400, { error: e.message || "Bad request" }); }
});
server.listen(PORT, () => console.log(`Mockingbird fixture-v3 (state machine + conditional) on http://localhost:${PORT}`));
