// EJECT CODEGEN — turn a recovered rules.json into a REAL, editable, zero-dep backend project (not the
// generic interpreter): per-resource route handlers with the validation written out as plain code +
// TODO business-logic hooks, a schema migration, JSDoc models, and passing tests. So a re-platform
// starts at 20%, not 0% — the dev owns and edits the source.
import { buildSchemaSql } from "./schema.js";
import { inferLogicHeuristic, genLogicMd } from "./infer-logic.js";

const accepted = (r) => (r.fields || []).filter((f) => !f.server && !f.computed && !f.aggregate);
const j = (s) => JSON.stringify(s);
const cap = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1);
const jsType = (f) => (String(f.type || "").startsWith("number") ? "number" : f.type === "boolean" ? "boolean" : "string");

// per-field validation, transcribed from backend-runtime's validate() into readable inline checks.
// Each check is an independent, presence-guarded statement (no cross-field `else` chaining): a missing
// required field fails `required`, and the `present` guard skips format/enum/length checks on empties.
function validateLines(r) {
  const L = [];
  for (const f of accepted(r)) {
    const k = j(f.name);
    const present = `v[${k}] != null && String(v[${k}]).trim() !== ""`;
    L.push(`  // ${f.name}${f.required ? " (required)" : ""}${f.enum ? " enum" : ""}${f.format ? " " + f.format : ""}`);
    if (f.required) L.push(`  if (!(${present})) errors[${k}] = ${j(f.name + " is required")};`);
    if (f.enum) L.push(`  if (${present} && !${j(f.enum)}.includes(v[${k}])) errors[${k}] = ${j("invalid " + f.name)};`);
    if (f.format === "email") L.push(`  if (${present} && !/^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/.test(String(v[${k}]))) errors[${k}] = ${j("a valid " + f.name + " is required")};`);
    if (f.format === "url") L.push(`  if (${present} && !/^https?:\\/\\//.test(String(v[${k}]))) errors[${k}] = ${j("a valid " + f.name + " is required")};`);
    if (f.pattern) L.push(`  if (${present} && !(new RegExp(${j(f.pattern)})).test(String(v[${k}]))) errors[${k}] = ${j("invalid " + f.name + " format")};`);
    if (f.minLength != null) L.push(`  if (${present} && String(v[${k}]).length < ${f.minLength}) errors[${k}] = ${j(f.name + " is too short")};`);
    if (f.maxLength != null) L.push(`  if (${present} && String(v[${k}]).length > ${f.maxLength}) errors[${k}] = ${j(f.name + " is too long")};`);
    if (f.min != null) L.push(`  if (${present} && Number(v[${k}]) < ${Number(f.min)}) errors[${k}] = ${j(f.name + " is below the minimum")};`);
    if (f.max != null) L.push(`  if (${present} && Number(v[${k}]) > ${Number(f.max)}) errors[${k}] = ${j(f.name + " is above the maximum")};`);
  }
  return L.join("\n");
}

function genValidate(r) {
  return `// Validation for ${r.name} — recovered rules, written out so you can read and edit them.
export function validate(input, existing) {
  const errors = {};
  const v = existing ? { ...existing, ...input } : input;
${validateLines(r) || "  // (no field rules recovered)"}
  return errors;
}
`;
}

function genRoute(r) {
  const acc = accepted(r).map((f) => f.name);
  // recovered BEHAVIOR (from owned-instance probing) — written out as editable code, not just data:
  const transitions = {}; for (const f of r.fields || []) if (f.transitions) transitions[f.name] = f.transitions;
  const sideEffects = (r.sideEffects || []).filter((se) => se.on === "delete").map((se) => ({ child: se.child, via: se.via }));
  const computed = (r.fields || []).filter((f) => f.computed).map((f) => ({ name: f.name, from: f.computed.from, transform: f.computed.transform }));
  const aggregates = (r.fields || []).filter((f) => f.aggregate).map((f) => ({ name: f.name, fn: f.aggregate.fn, child: f.aggregate.child, via: f.aggregate.via, col: f.aggregate.col || "*" }));
  const foreignKeys = (r.fields || []).filter((f) => f.foreignKey).map((f) => ({ field: f.name, resource: f.foreignKey.resource, ref: f.foreignKey.field || "id" }));
  const uniqueFields = (r.fields || []).filter((f) => f.unique).map((f) => f.name);
  const hasTransitions = Object.keys(transitions).length > 0;
  const hasFk = foreignKeys.length > 0;
  const hasUnique = uniqueFields.length > 0;
  return `import db from "../db.js";
import { validate } from "../validate/${r.name}.js";
import { json, pick } from "../http-lib.js";
${computed.length ? 'import { TRANSFORMS } from "../transforms.js";\n' : ""}
const TABLE = ${j(r.name)};
const PK = ${j(r.primaryKey || "id")};
const ACCEPTED = ${j(acc)};              // fields a write accepts (server/computed excluded)
const TRANSITIONS = ${j(transitions)};   // recovered STATE MACHINE — legal status changes
const SIDE_EFFECTS = ${j(sideEffects)};  // recovered CASCADE on delete
const COMPUTED = ${j(computed)};         // recovered DERIVED fields
const AGGREGATES = ${j(aggregates)};     // recovered ROLLUPS (computed on read)
const FOREIGN_KEYS = ${j(foreignKeys)};  // recovered RELATIONSHIPS (referential integrity)
const UNIQUE = ${j(uniqueFields)};       // VERIFIED uniqueness constraints (probe-confirmed on the live system)

const q = (sql) => db.prepare(sql);
${hasFk ? `// referential integrity: a FK must point at an existing parent row
function fkErrors(body) { const e = {}; for (const fk of FOREIGN_KEYS) { if (body[fk.field] != null && !q(\`SELECT 1 FROM "\${fk.resource}" WHERE "\${fk.ref}" = ? LIMIT 1\`).get(body[fk.field])) e[fk.field] = \`unknown \${fk.resource}\`; } return e; }` : "const fkErrors = () => ({});"}
${hasUnique ? `// uniqueness: a duplicate value on a unique field is rejected (exclude self on update)
function uniqueErrors(body, exceptId) { const e = {}; for (const u of UNIQUE) { if (body[u] == null) continue; const row = exceptId != null ? q(\`SELECT 1 FROM "\${TABLE}" WHERE "\${u}" = ? AND "\${PK}" != ? LIMIT 1\`).get(body[u], exceptId) : q(\`SELECT 1 FROM "\${TABLE}" WHERE "\${u}" = ? LIMIT 1\`).get(body[u]); if (row) e[u] = \`\${u} already in use\`; } return e; }` : "const uniqueErrors = () => ({});"}
// attach recovered aggregate rollups (e.g. count of a child collection) — computed on read
function project(row) { if (!row) return row; for (const a of AGGREGATES) { const fn = a.fn === "count" ? "count(*)" : \`\${a.fn}(\${a.col})\`; row[a.name] = q(\`SELECT \${fn} AS n FROM "\${a.child}" WHERE "\${a.via}" = ?\`).get(row[PK]).n; } return row; }
${computed.length ? `// derive computed fields from their source via the recovered transform
function derive(row) { for (const c of COMPUTED) { const t = TRANSFORMS[c.transform]; if (row[c.from] != null) row[c.name] = t ? t(row[c.from]) : row[c.from]; } return row; }` : "const derive = (row) => row;"}

// GET ${r.path} · GET ${r.path}/:id · POST · PUT · DELETE
export function handle(req, res, id, body) {
  if (req.method === "GET" && id == null) return json(res, 200, q(\`SELECT * FROM "\${TABLE}"\`).all().map(project));
  if (req.method === "GET") { const row = q(\`SELECT * FROM "\${TABLE}" WHERE "\${PK}" = ?\`).get(id); return row ? json(res, 200, project(row)) : json(res, 404, { error: "Not found" }); }

  if (req.method === "POST") {
    const errors = { ...validate(body, null), ...fkErrors(body), ...uniqueErrors(body) };
    if (Object.keys(errors).length) return json(res, 422, { errors });
    // TODO: business logic before create (external calls, events) — see LOGIC.md
    const row = derive(pick(body, ACCEPTED));
    const keys = Object.keys(row);
    // no supplied columns (a resource with no required fields + empty body) → DEFAULT VALUES, not "() VALUES ()"
    const info = keys.length
      ? q(\`INSERT INTO "\${TABLE}" (\${keys.map((k) => \`"\${k}"\`).join(",")}) VALUES (\${keys.map(() => "?").join(",")})\`).run(...keys.map((k) => row[k]))
      : q(\`INSERT INTO "\${TABLE}" DEFAULT VALUES\`).run();
    return json(res, 201, project(q(\`SELECT * FROM "\${TABLE}" WHERE "\${PK}" = ?\`).get(info.lastInsertRowid)));
  }

  const existing = id != null ? q(\`SELECT * FROM "\${TABLE}" WHERE "\${PK}" = ?\`).get(id) : null;
  if (!existing) return json(res, 404, { error: "Not found" });

  if (req.method === "PUT") {${hasTransitions ? `
    // recovered STATE MACHINE — reject an illegal transition (edit TRANSITIONS to change the workflow)
    for (const [field, graph] of Object.entries(TRANSITIONS)) {
      if (body[field] != null && body[field] !== existing[field] && !(graph[existing[field]] || []).includes(body[field]))
        return json(res, 422, { errors: { [field]: \`illegal transition \${existing[field]} → \${body[field]}\` } });
    }` : ""}
    const errors = { ...validate(body, existing), ...uniqueErrors(body, id) };
    if (Object.keys(errors).length) return json(res, 422, { errors });
    // TODO: business logic on update — see LOGIC.md
    const row = derive(pick(body, ACCEPTED));
    const keys = Object.keys(row);
    if (keys.length) q(\`UPDATE "\${TABLE}" SET \${keys.map((k) => \`"\${k}" = ?\`).join(",")} WHERE "\${PK}" = ?\`).run(...keys.map((k) => row[k]), id);
    return json(res, 200, project(q(\`SELECT * FROM "\${TABLE}" WHERE "\${PK}" = ?\`).get(id)));
  }
  if (req.method === "DELETE") {
    for (const se of SIDE_EFFECTS) q(\`DELETE FROM "\${se.child}" WHERE "\${se.via}" = ?\`).run(id); // recovered cascade
    q(\`DELETE FROM "\${TABLE}" WHERE "\${PK}" = ?\`).run(id);
    return json(res, 200, { deleted: id });
  }
  return json(res, 405, { error: "Method not allowed" });
}
`;
}

const genTransforms = () => `// recovered server-side transforms (used by derived fields). Edit freely.
export const TRANSFORMS = {
  slugify: (s) => String(s).toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""),
  lower: (s) => String(s).toLowerCase(),
  upper: (s) => String(s).toUpperCase(),
  trim: (s) => String(s).trim(),
};
`;

function genServer(resources) {
  const routes = resources.map((r) => `  { path: ${j(r.path)}, handle: (await import("./routes/${r.name}.js")).handle }`).join(",\n");
  return `import http from "node:http";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
export const ROUTES = [
${routes}
];
function readBody(req) { return new Promise((resolve) => { let s = ""; req.on("data", (c) => (s += c)); req.on("end", () => { try { resolve(s ? JSON.parse(s) : {}); } catch { resolve({}); } }); }); }
export function createServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    const p = url.pathname;
    const route = ROUTES.find((r) => p === r.path || p.startsWith(r.path + "/"));
    if (!route) { res.writeHead(404, { "Content-Type": "application/json" }); return res.end('{"error":"Not found"}'); }
    const rest = p.slice(route.path.length).replace(/^\\//, "");
    const id = rest ? Number(rest) : null;
    const body = req.method === "POST" || req.method === "PUT" ? await readBody(req) : null;
    // a handler error (e.g. a SQL error on an odd payload) returns 500 — never crashes the server
    try { route.handle(req, res, id, body); }
    catch (e) { if (!res.headersSent) { res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ error: e.message || "server error" })); } }
  });
}
// run-as-main check, robust to symlinked paths (macOS /tmp → /private/tmp)
const isMain = process.argv[1] && (() => { try { return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]); } catch { return false; } })();
if (isMain) createServer().listen(process.env.PORT || 4000, () => console.log("api on http://localhost:" + (process.env.PORT || 4000)));
`;
}

const genLib = () => `// tiny zero-dep HTTP helpers
export function json(res, code, body) { const p = JSON.stringify(body); res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" }); res.end(p); }
export function pick(obj, keys) { const o = {}; for (const k of keys) if (obj && obj[k] !== undefined) o[k] = typeof obj[k] === "object" ? JSON.stringify(obj[k]) : obj[k]; return o; }
`;

const genDb = () => `import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
const dir = path.dirname(fileURLToPath(import.meta.url));
const db = new DatabaseSync(process.env.DB || ":memory:");
db.exec(fs.readFileSync(path.join(dir, "schema.sql"), "utf8"));
export default db;
`;

function genModels(resources) {
  return resources.map((r) => `/**\n * @typedef {Object} ${cap(r.name)}\n${(r.fields || []).map((f) => ` * @property {${jsType(f)}} ${f.name}${f.required ? "" : " ="}`).join("\n")}\n */`).join("\n\n") + "\n";
}

// a generated test that boots the project in-process and checks CRUD + a real validation rejection
function genTests(resources) {
  if (!resources.length) return "import { test } from \"node:test\";\ntest(\"(no resources recovered)\", () => {});\n";
  const r = resources.find((x) => accepted(x).some((f) => f.required)) || resources[0];
  const reqField = accepted(r).find((f) => f.required);
  const valid = {}; for (const f of accepted(r)) valid[f.name] = f.enum ? f.enum[0] : jsType(f) === "number" ? 1 : f.format === "email" ? "a@b.co" : f.format === "url" ? "https://x.co" : "x";
  return `import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "../server.js";
let s, base;
before(async () => { s = createServer(); await new Promise((r) => s.listen(0, r)); base = "http://localhost:" + s.address().port; });
after(() => s.close());
const post = (p, b) => fetch(base + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });

test("${r.name}: CRUD + recovered validation holds", async () => {
  const list0 = await (await fetch(base + ${j(r.path)})).json();
  assert.ok(Array.isArray(list0), "GET list returns an array");
${reqField ? `  const bad = await post(${j(r.path)}, {});\n  assert.equal(bad.status, 422, "missing required ${reqField.name} → 422");` : ""}
  const ok = await post(${j(r.path)}, ${j(valid)});
  assert.ok(ok.status === 201, "valid create → 201");
});
`;
}

const genPackage = () => JSON.stringify({ type: "module", private: true, scripts: { start: "node server.js", test: "node --test" } }, null, 2) + "\n";
const genReadme = (resources, target) => `# ${target || "Ejected"} backend (scaffold)

Generated by Mockingbird \`eject\` from a recovered contract — an **editable** zero-dep backend to start
a re-platform. It enforces the recovered validation and does CRUD + persistence; the business logic is
yours to fill (look for \`// TODO\`).

- \`node server.js\` — run (http://localhost:4000)
- \`node --test\` — the generated tests
- \`routes/*.js\` — per-resource handlers (edit these)
- \`validate/*.js\` — the recovered rules, written out (edit these)
- \`schema.sql\` — the migration · \`models.js\` — typedefs

## Resources
${resources.map((r) => `- \`${r.path}\` (${r.name}) — ${accepted(r).length} writable fields`).join("\n")}
`;

// returns { "relative/path": "contents", ... } for the whole ejected project
export function ejectProject(rules, { target = "" } = {}) {
  const resources = rules.resources || [];
  const files = {
    "schema.sql": buildSchemaSql(rules),
    "db.js": genDb(),
    "http-lib.js": genLib(),
    "transforms.js": genTransforms(),
    "server.js": genServer(resources),
    "models.js": genModels(resources),
    "package.json": genPackage(),
    "README.md": genReadme(resources, target),
    "LOGIC.md": genLogicMd(inferLogicHeuristic(rules), target), // inferred functional scaffold
    "test/api.test.js": genTests(resources),
  };
  for (const r of resources) { files[`validate/${r.name}.js`] = genValidate(r); files[`routes/${r.name}.js`] = genRoute(r); }
  return files;
}
