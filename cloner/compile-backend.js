#!/usr/bin/env node
// DETERMINISTIC backend compiler — the backend analog of cloner/stitch.js. Reads a recovered
// ORACLE (clonespec.json + api-suite.json) and emits a self-contained, PERSISTENT, rule-enforcing
// backend under clone-api/: {rules.json, schema.sql, backend-runtime.js, transforms.js, server.js,
// package.json, TIER3.md}. No agent — the oracle is already declarative, so compiling it is
// mechanical (validate → mutate → derive → side-effect enforced at runtime by backend-runtime.js).
//
//   node cloner/compile-backend.js --spec <clonespecDir> [--out clone-api]
//
// Grade the result unchanged with:  node checker/api-check.js --spec <clonespecDir> \
//   --target-cmd "node <out>/server.js"    (MOCKINGBIRD_DB unset → fresh in-memory per run)

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildSchemaSql } from "./lib/schema.js";
import { summarizeRun } from "./lib/apicoverage.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LIB = path.join(__dirname, "lib");
const OUTPUT_FIELD = /^(id|deleted|created|updated|modified|removed)$|_id$|(created|updated|modified)_?at$/i;

const readJson = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const arrOf = (b) => (Array.isArray(b) ? b : b && typeof b === "object" ? Object.values(b).find(Array.isArray) || [] : []);
const singular = (s) => s.replace(/ies$/, "y").replace(/s$/, "");
const collectionOf = (p) => p.replace(/\/:?\w*id$/i, "").replace(/\/$/, ""); // /api/contacts/:id -> /api/contacts
const tableOf = (p) => collectionOf(p).split("/").filter(Boolean).pop();

// infer a field's recovered type from an observed sample value + name
function typeOf(name, val) {
  if (typeof val === "number") return "number";
  if (typeof val === "boolean") return "boolean";
  if (val && typeof val === "object") return "json";
  return "string";
}

// IP-clean placeholder of a nested value: keeps STRUCTURE (keys, nesting, array-ness, scalar TYPES)
// but replaces every leaf VALUE with a generic placeholder — so the clone reproduces the response
// SHAPE without ever storing the site's actual content.
function placeholderize(v) {
  if (Array.isArray(v)) return v.length ? [placeholderize(v[0])] : [];
  if (v && typeof v === "object") { const o = {}; for (const k of Object.keys(v)) o[k] = placeholderize(v[k]); return o; }
  if (typeof v === "number") return 0;
  if (typeof v === "boolean") return false;
  if (v === null) return null;
  if (/^\d{4}-\d\d-\d\dT/.test(v)) return "2024-01-15T10:00:00.000Z"; // preserve ISO-datetime refinement in nested/error shapes
  return "text";
}

// classify each field of the observed ROW SHAPE into a declarative field rule
function buildFields(rowShape, discovered, invariants) {
  const req = new Set(discovered.required || []);
  const enums = discovered.enums || {};
  const uniq = new Set(discovered.unique || []);
  const fks = new Set(discovered.foreignKeys || []);
  const transitions = discovered.transitions || {};
  // client-recovered constraint kinds (deep mode): explicit format + regex pattern + length + range
  const formats = discovered.formats || {};
  const patterns = discovered.patterns || {};
  const lengths = discovered.lengths || {};
  const ranges = discovered.ranges || {};
  const writeOnly = new Set(discovered.writeOnly || []); // validated on write, not returned on read
  const examples = discovered.examples || {}; // published example values → realistic seed data
  const serverFields = new Set(discovered.serverFields || []); // readOnly: server-set, not an input
  const computedByField = {};
  for (const inv of invariants || []) if (inv.kind === "computed-field" && inv.field) computedByField[inv.field] = { from: inv.from, transform: inv.transform };

  return Object.entries(rowShape).map(([name, sample]) => {
    const f = { name, type: typeOf(name, sample) };
    if (f.type === "json") f.sample = placeholderize(sample); // nested object/array → stored as JSON, reproduced on read
    if (sample === null) f.nullable = true; // observed null in real data → seed null (else seed a typed value so the shape matches)
    if (typeof sample === "string" && /^\d{4}-\d\d-\d\dT/.test(sample)) f.iso = "datetime"; // ISO datetime by VALUE (created/edited/timestamp/…) so renderType tags it string<iso-datetime>
    if (name === "id") { f.server = "pk"; return f; }
    // created/updated timestamps — but ONLY when the observed value is a STRING (ISO datetime).
    // Some APIs (tvmaze) return `updated` as a UNIX INT — keep those numeric, not datetime strings.
    if (/^created(_?at)?$/i.test(name) && typeof sample === "string") { f.server = "createdAt"; return f; }
    if (/^updated(_?at)?$/i.test(name) && typeof sample === "string") { f.server = "updatedAt"; return f; }
    if (computedByField[name]) { f.computed = computedByField[name]; return f; }
    if (serverFields.has(name) || OUTPUT_FIELD.test(name)) { f.server = "other"; return f; } // readOnly/server-set — kept as column, seeded, returned, but not an input
    if (req.has(name)) f.required = true;
    if (enums[name]) f.enum = enums[name];
    if (uniq.has(name)) f.unique = true;
    if (fks.has(name) || /(^|_)id$|[a-z]Id$/.test(name)) f.foreignKey = { resource: pluralOfFk(name), field: "id" };
    if (/email/i.test(name)) f.format = "email";
    if (transitions[name] && transitions[name].allowed) f.transitions = transitions[name].allowed; // state machine
    // deep-mode client-recovered constraints (explicit recovery overrides name heuristics)
    if (formats[name]) f.format = formats[name];
    if (patterns[name]) f.pattern = patterns[name];
    if (lengths[name] && lengths[name].minLength != null) f.minLength = lengths[name].minLength;
    if (lengths[name] && lengths[name].maxLength != null) f.maxLength = lengths[name].maxLength;
    if (ranges[name] && ranges[name].min != null) f.min = ranges[name].min;
    if (ranges[name] && ranges[name].max != null) f.max = ranges[name].max;
    if (writeOnly.has(name)) f.writeOnly = true; // stored + validated, excluded from read responses
    if (examples[name] !== undefined) f.example = examples[name]; // realistic seed value
    return f;
  });
}
const pluralOfFk = (name) => { const base = name.replace(/Id$|_id$/i, ""); return (base.endsWith("s") ? base : base + (base.endsWith("y") ? "" : "s")).toLowerCase(); };

// order resources so a table is created AFTER every sibling table it FK-references (parents first)
function toposort(resources) {
  const byName = new Map(resources.map((r) => [r.name, r]));
  const seen = new Set(), out = [];
  const visit = (r) => {
    if (seen.has(r.name)) return; seen.add(r.name);
    for (const f of r.fields) if (f.foreignKey) { const t = byName.get(f.foreignKey.resource); if (t && t !== r) visit(t); }
    out.push(r);
  };
  for (const r of resources) visit(r);
  return out;
}

function compile(specDir) {
  return compileSpec(readJson(path.join(specDir, "clonespec.json")), readJson(path.join(specDir, "api-suite.json")));
}

// Pure compiler: (clonespec, suite objects) → rules.json object. File-reading lives in compile().
// Lets deep mode / tests compile in-memory without touching disk.
export function compileSpec(clonespec, suite) {
  const steps = suite.steps || [];
  const discovered = suite.discovered || {};
  const byResource = discovered.byResource || {};
  const invariants = suite.invariants || [];
  const seedCols = clonespec.seedState?.collections || [];

  // group contract endpoints by collection; build ONE resource per collection that has a create
  const byCol = new Map();
  for (const ep of clonespec.apiContract || []) { const c = collectionOf(ep.path); (byCol.get(c) || byCol.set(c, []).get(c)).push(ep); }

  const resources = [];
  for (const [col] of byCol) {
    const listStep = steps.find((s) => s.name === `${col}:list` && s.response && s.response.body);
    const listBody = listStep && listStep.response.body;
    const table = tableOf(col);
    // accept any 2xx create (real APIs return 200 OR 201) — recover the row shape from it
    const createStep = steps.find((s) => s.name === `${col}:create-valid` && s.response && s.response.status >= 200 && s.response.status < 300 && s.response.body && typeof s.response.body === "object");
    // READ-ONLY REFERENCE MODE: no create step (third-party writes gated) → recover the row shape
    // from the observed list's first element so the clone can still reproduce the READ surface.
    let rowShape, createStatus, readOnly = false;
    if (createStep) { rowShape = createStep.response.body; createStatus = createStep.response.status; }
    else {
      // recover the row shape from the observed list's first element (read-only reference mode).
      // NOTE: real APIs return HETEROGENEOUS rows (absent optional fields, at every nesting level),
      // so a differently-sorted list can expose a different first-element shape. Faithfully
      // reproducing that per-row/nested presence variance would require copying the actual data —
      // which we deliberately don't (IP-clean). Documented limitation; see docs/scope.md.
      const first = arrOf(listBody)[0];
      if (!first || typeof first !== "object") continue; // nothing observable → not a resource
      rowShape = first; createStatus = 201; readOnly = true;
    }
    // list may be a BARE ARRAY (no wrapper) or an object envelope — recover its exact shape: the
    // array key (wrapper), whether there's a total/count, and any OTHER sibling metadata (e.g.
    // rickandmorty's { info: {...}, results: [] }) reproduced as an IP-clean placeholder.
    const listWrapper = Array.isArray(listBody) ? null : listBody && typeof listBody === "object" ? Object.keys(listBody).find((k) => Array.isArray(listBody[k])) || table : table;
    let listMeta = {}, countKey = null;
    if (listBody && !Array.isArray(listBody) && typeof listBody === "object") {
      for (const [k, v] of Object.entries(listBody)) {
        if (Array.isArray(v)) continue; // the rows themselves
        if (!countKey && /^(total|count)$/i.test(k) && typeof v === "number") { countKey = k; continue; } // reproduce the REAL count-key name (total vs count)
        listMeta[k] = placeholderize(v);
      }
    }
    // recover the NOT-FOUND response (status + body shape) from the missing-id probe — real APIs
    // vary: { error }, { detail }, a bare string, 404 vs 400. Reproduce what THIS API returned.
    const missStep = steps.find((s) => s.name === `${col}:missing-id` && s.response && s.response.body !== undefined);
    const notFound = missStep ? { status: missStep.response.status, body: placeholderize(missStep.response.body) } : undefined;
    // pagination link fields in the envelope (next/previous) are DYNAMIC — their string-vs-null
    // depends on the page. Mark them so the interpreter recomputes per request.
    const pageLinks = {};
    for (const k of Object.keys(listMeta)) { if (/^(next|next_?page)$/i.test(k)) pageLinks[k] = "next"; else if (/^(prev|previous|prev_?page)$/i.test(k)) pageLinks[k] = "prev"; }
    const d = byResource[col] || discovered; // per-resource rules (falls back to flat for single-entity)
    const seedCol = seedCols.find((c) => col.endsWith(c.path)) || seedCols.find((c) => c.path === col) || {};
    const errEp = (clonespec.validation?.endpoints || []).find((e) => collectionOf(e.path) === col) || (clonespec.validation?.endpoints || [])[0] || {};
    const fields = buildFields(rowShape, d, invariants);
    // nullability cross-check: the observed LIST rows are a better signal than a create-valid probe
    // (which may fill an OPTIONAL/conditional field, e.g. archivedReason). A field null in the list
    // seeds null — matching the golden's list shape.
    const listRow0 = arrOf(listBody)[0];
    if (listRow0 && typeof listRow0 === "object") for (const f of fields) if (!f.server && !f.computed && listRow0[f.name] === null) f.nullable = true;
    resources.push({
      name: table, path: col, primaryKey: "id", listWrapper, createStatus, readOnly,
      listMeta: Object.keys(listMeta).length ? listMeta : undefined, countKey,
      notFound, pageLinks: Object.keys(pageLinks).length ? pageLinks : undefined,
      fields,
      invariants: invariants.map((i) => i.kind),
      conditionals: d.conditionals || [],
      query: (discovered.query && discovered.query[col]) || {}, // pagination/sort semantics

      seed: { total: seedCol.total || 0, nextId: seedCol.nextId || (seedCol.total || 0) + 1, ids: seedCol.idsObserved || [], distributions: seedCol.fieldDistributions || {} },
      errorShape: { envelope: "errors", status: errEp.status || 422 },
    });
  }

  // resolve FKs: point at a sibling RESOURCE table when one exists; else synthesize a referent
  const referents = [];
  for (const r of resources) for (const f of r.fields) {
    if (!f.foreignKey) continue;
    // match a FK target to a sibling resource by SINGULAR root (categoryId → category → categories)
    const sing = (s) => singular(String(s).toLowerCase());
    const fkRoot = sing(f.foreignKey.resource);
    const target = resources.find((rr) => sing(rr.name) === fkRoot);
    if (target) f.foreignKey.resource = target.name;
    else if (!referents.some((x) => x.name === f.foreignKey.resource)) referents.push({ name: f.foreignKey.resource, primaryKey: "id", ids: [1, 2, 3] });
  }

  // attach cross-resource side-effects (cascades) to the PARENT resource
  for (const se of discovered.sideEffects || []) {
    const parent = resources.find((r) => r.path === se.parent);
    const childTable = (resources.find((r) => r.path === se.child) || {}).name;
    if (parent && childTable) (parent.sideEffects ||= []).push({ on: se.on, child: childTable, via: se.via });
  }

  // AGGREGATE rollups: mark the parent field as DERIVED (not a stored column; computed on read)
  for (const ag of discovered.aggregates || []) {
    const parent = resources.find((r) => r.path === ag.resource);
    const childTable = (resources.find((r) => r.path === ag.child) || {}).name;
    if (!parent || !childTable) continue;
    const f = parent.fields.find((x) => x.name === ag.field);
    if (f) { f.aggregate = { fn: ag.fn, child: childTable, via: ag.via }; f.server = "aggregate"; }
  }

  // RBAC: compile the recovered permission matrix + a token→role map (from the probe's identities)
  // into an enforceable authz spec keyed by TABLE name.
  let roles = {};
  if (discovered.rbac && discovered.rbac.matrix) {
    const tokenMap = {};
    for (const [role, headers] of Object.entries(discovered.rbac.identities || {})) {
      const auth = headers && (headers.Authorization || headers.authorization);
      const m = auth && /Bearer\s+(.+)/.exec(auth); if (m) tokenMap[m[1].trim()] = role;
    }
    const matrix = {};
    for (const [role, byRes] of Object.entries(discovered.rbac.matrix)) {
      matrix[role] = {};
      for (const [resPath, ops] of Object.entries(byRes)) matrix[role][tableOf(resPath)] = Object.entries(ops).filter(([, ok]) => ok).map(([op]) => op);
    }
    roles = { tokenMap, matrix, default: "anon" };
  }

  return { version: "1", generatedBy: "compile-backend", resources: toposort(resources), referents, roles };
}

const SERVER_TEMPLATE = `#!/usr/bin/env node
// Compiled backend bootstrap (generated by cloner/compile-backend.js). Self-contained: node:http +
// node:sqlite only. MOCKINGBIRD_DB unset → fresh in-memory DB seeded on boot (grading); set to a
// file path for a persistent deployable (reset via POST /__reset).
import http from "node:http";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createApp } from "./backend-runtime.js";

const here = (f) => new URL(f, import.meta.url);
const schemaSql = fs.readFileSync(here("./schema.sql"), "utf8");
const spec = JSON.parse(fs.readFileSync(here("./rules.json"), "utf8"));
spec.__schemaSql = schemaSql; // enables POST /__reset

const dbPath = process.env.MOCKINGBIRD_DB || ":memory:";
const db = new DatabaseSync(dbPath);
// apply schema+seed if uninitialised (always, for :memory:)
const initialised = dbPath !== ":memory:" && db.prepare("SELECT name FROM sqlite_master WHERE type='table' LIMIT 1").get();
if (!initialised) db.exec(schemaSql);

const PORT = process.env.PORT || 4400;
http.createServer(createApp(db, spec)).listen(PORT, () => console.log("compiled backend on http://localhost:" + PORT));
`;

function main() {
  const argv = process.argv;
  let specDir = path.join(__dirname, "..", "clonespec"), out = path.join(process.cwd(), "clone-api");
  for (let i = 2; i < argv.length; i++) { if (argv[i] === "--spec") specDir = argv[++i]; else if (argv[i] === "--out") out = argv[++i]; }

  const spec = compile(specDir);
  const sql = buildSchemaSql(spec);
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, "rules.json"), JSON.stringify(spec, null, 2));
  fs.writeFileSync(path.join(out, "schema.sql"), sql);
  fs.writeFileSync(path.join(out, "server.js"), SERVER_TEMPLATE);
  fs.writeFileSync(path.join(out, "package.json"), '{"type":"module","private":true}\n');
  // self-contained runtime: copy the interpreter + its zero-dep transform lib
  fs.copyFileSync(path.join(LIB, "backend-runtime.js"), path.join(out, "backend-runtime.js"));
  fs.copyFileSync(path.join(LIB, "transforms.js"), path.join(out, "transforms.js"));

  // honest Tier-3 residue manifest (what the deployable can't confirm)
  try {
    const report = readJson(path.join(specDir, "api-conformance-report.json"));
    const t3 = (report.tier3 || summarizeRun(JSON.parse(fs.readFileSync(path.join(specDir, "api-suite.json"), "utf8")), report).tier3) || [];
    fs.writeFileSync(path.join(out, "TIER3.md"), `# Tier-3 residue (not confirmable from probing)\n\n${(t3.length ? t3 : ["(none recorded)"]).map((t) => "- " + t).join("\n")}\n`);
  } catch { fs.writeFileSync(path.join(out, "TIER3.md"), "# Tier-3 residue\n\n(no conformance report available at compile time)\n"); }

  const r = spec.resources[0];
  if (!r) { console.log(`compiled → ${out}  | 0 writable resources recovered (spec may be YAML-only with deep nesting, GraphQL-query-only, or read-only) — nothing to serve`); return; }
  console.log(`compiled backend → ${out}  | resource ${r.name} (${r.fields.length} fields, ${r.seed.total} seed rows) | referents: ${spec.referents.map((x) => x.name).join(",") || "none"}`);
  console.log(`grade: node checker/api-check.js --spec ${specDir} --target-cmd "node ${path.join(out, "server.js")}"`);
}

main();
