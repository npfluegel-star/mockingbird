// Mockingbird v1 fixture target: a tiny Contacts CRUD app.
// Zero-dependency Node stdlib server. JSON REST API + static SPA.
// This is the clean-room oracle Mockingbird observes and clones.

const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 4173;
const PUBLIC_DIR = path.join(__dirname, "public");

// ---- in-memory data store (reset on restart) -------------------------------

let nextId = 1;
const contacts = [];

function seed(name, email, company, status, notes) {
  const now = new Date("2024-01-15T10:00:00.000Z").toISOString();
  contacts.push({
    id: nextId++,
    name,
    email,
    company,
    status, // "Lead" | "Active" | "Archived"
    notes,
    createdAt: now,
    updatedAt: now,
  });
}
seed("Ada Lovelace", "ada@analytical.engine", "Analytical Engine Co", "Active", "First programmer. Owes a demo.");
seed("Alan Turing", "alan@bletchley.uk", "Bletchley Park", "Lead", "Intro'd via the cipher group.");
seed("Grace Hopper", "grace@navy.mil", "US Navy", "Active", "Compiler pioneer. Loves a nanosecond.");
seed("Katherine Johnson", "kjohnson@nasa.gov", "NASA", "Archived", "Trajectory legend. Re-engage Q3.");

const STATUSES = ["Lead", "Active", "Archived"];

// ---- helpers ----------------------------------------------------------------

function sendJson(res, code, body) {
  const payload = JSON.stringify(body);
  res.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
    "Cache-Control": "no-store",
  });
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (c) => {
      raw += c;
      if (raw.length > 1e6) reject(new Error("payload too large"));
    });
    req.on("end", () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (e) {
        reject(new Error("invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

function validate(input) {
  const errors = {};
  if (!input.name || !String(input.name).trim()) errors.name = "Name is required";
  if (!input.email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(input.email)))
    errors.email = "A valid email is required";
  if (input.status && !STATUSES.includes(input.status)) errors.status = "Unknown status";
  return errors;
}

// ---- API routing ------------------------------------------------------------

async function handleApi(req, res, url) {
  const parts = url.pathname.split("/").filter(Boolean); // ["api","contacts",":id"]
  const id = parts[2] ? Number(parts[2]) : null;

  // GET /api/contacts  (optional ?status= & ?q= filters)
  if (parts.length === 2 && req.method === "GET") {
    let list = contacts.slice();
    const status = url.searchParams.get("status");
    const q = (url.searchParams.get("q") || "").toLowerCase();
    if (status) list = list.filter((c) => c.status === status);
    if (q) list = list.filter((c) => (c.name + c.email + c.company).toLowerCase().includes(q));
    return sendJson(res, 200, { contacts: list, total: list.length });
  }

  // POST /api/contacts
  if (parts.length === 2 && req.method === "POST") {
    const input = await readBody(req);
    const errors = validate(input);
    if (Object.keys(errors).length) return sendJson(res, 422, { errors });
    const now = new Date().toISOString();
    const c = {
      id: nextId++,
      name: String(input.name).trim(),
      email: String(input.email).trim(),
      company: input.company ? String(input.company).trim() : "",
      status: input.status || "Lead",
      notes: input.notes ? String(input.notes) : "",
      createdAt: now,
      updatedAt: now,
    };
    contacts.push(c);
    return sendJson(res, 201, c);
  }

  if (id == null || Number.isNaN(id)) return sendJson(res, 404, { error: "Not found" });
  const idx = contacts.findIndex((c) => c.id === id);

  // GET /api/contacts/:id
  if (parts.length === 3 && req.method === "GET") {
    if (idx === -1) return sendJson(res, 404, { error: "Not found" });
    return sendJson(res, 200, contacts[idx]);
  }

  // PUT /api/contacts/:id
  if (parts.length === 3 && req.method === "PUT") {
    if (idx === -1) return sendJson(res, 404, { error: "Not found" });
    const input = await readBody(req);
    const errors = validate({ ...contacts[idx], ...input });
    if (Object.keys(errors).length) return sendJson(res, 422, { errors });
    const c = contacts[idx];
    if (input.name != null) c.name = String(input.name).trim();
    if (input.email != null) c.email = String(input.email).trim();
    if (input.company != null) c.company = String(input.company).trim();
    if (input.status != null) c.status = input.status;
    if (input.notes != null) c.notes = String(input.notes);
    c.updatedAt = new Date().toISOString();
    return sendJson(res, 200, c);
  }

  // DELETE /api/contacts/:id
  if (parts.length === 3 && req.method === "DELETE") {
    if (idx === -1) return sendJson(res, 404, { error: "Not found" });
    const [removed] = contacts.splice(idx, 1);
    return sendJson(res, 200, { deleted: removed.id });
  }

  return sendJson(res, 405, { error: "Method not allowed" });
}

// ---- static file serving ----------------------------------------------------

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
};

function serveStatic(req, res, url) {
  let rel = url.pathname === "/" ? "/index.html" : url.pathname;
  const filePath = path.join(PUBLIC_DIR, path.normalize(rel));
  if (!filePath.startsWith(PUBLIC_DIR)) return sendJson(res, 403, { error: "Forbidden" });
  fs.readFile(filePath, (err, data) => {
    if (err) {
      // SPA fallback: unknown non-file routes return index.html
      if (!path.extname(filePath)) {
        return fs.readFile(path.join(PUBLIC_DIR, "index.html"), (e2, html) => {
          if (e2) return sendJson(res, 404, { error: "Not found" });
          res.writeHead(200, { "Content-Type": MIME[".html"] });
          res.end(html);
        });
      }
      return sendJson(res, 404, { error: "Not found" });
    }
    res.writeHead(200, { "Content-Type": MIME[path.extname(filePath)] || "application/octet-stream" });
    res.end(data);
  });
}

// ---- server -----------------------------------------------------------------

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  try {
    if (url.pathname.startsWith("/api/")) return await handleApi(req, res, url);
    return serveStatic(req, res, url);
  } catch (e) {
    return sendJson(res, 400, { error: e.message || "Bad request" });
  }
});

server.listen(PORT, () => {
  console.log(`Mockingbird fixture (Contacts) running at http://localhost:${PORT}`);
});
