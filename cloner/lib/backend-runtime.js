// The runtime rule-engine interpreter for a compiled backend. `createApp(db, spec)` returns a
// node:http request handler that serves REST over the real SQLite tables, enforcing the recovered
// declarative rules in a fixed 6-phase lifecycle: authz → validate → mutate → derive → side-effect
// → respond. Zero-dep (node:http + node:sqlite only). This exact file is COPIED verbatim into
// clone-api/ by compile-backend.js, so the deployable is self-contained; the test suite imports it
// directly. Deeper behaviors (state transitions, RBAC, aggregates, side-effects) are DATA in the
// spec — the interpreter honors them without code changes.

import { TRANSFORMS } from "./transforms.js";
import crypto from "node:crypto";

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const URL_RE = /^https?:\/\/[^\s.]+\.[^\s]+$/i;
// quote a table/column identifier so reserved words (order, group, …) are legal SQL
const qid = (n) => `"${String(n).replace(/"/g, '""')}"`;

function sendJson(res, code, body) {
  const payload = JSON.stringify(body);
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Content-Length": Buffer.byteLength(payload), "Cache-Control": "no-store" });
  res.end(payload);
}
// item-not-found response, reproducing the API's recovered shape (status + body: { error }, { detail },
// a bare string, …) — falls back to a plain 404 { error } when nothing was recovered.
function sendNotFound(res, resource) {
  const nf = resource && resource.notFound;
  return sendJson(res, (nf && nf.status) || 404, nf && nf.body !== undefined ? nf.body : { error: "Not found" });
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (c) => { raw += c; if (raw.length > 1e6) reject(new Error("payload too large")); });
    req.on("end", () => { if (!raw) return resolve({}); try { resolve(JSON.parse(raw)); } catch { reject(new Error("invalid JSON")); } });
    req.on("error", reject);
  });
}

const accepted = (f) => !f.server && !f.computed; // fields a write endpoint takes from the body
const roleOf = (req, spec) => null; // M1: no RBAC recovered → default allow (M3 fills this)

// project a stored row to its response shape: coerce boolean columns (SQLite 0/1) back to JS
// true/false, and DERIVE aggregate rollup fields (count over a child collection) on read.
export function projectRow(row, res, db) {
  if (!row) return row;
  const out = { ...row };
  for (const f of res.fields) {
    if (f.writeOnly) { delete out[f.name]; continue; } // validated on write, never returned on read
    if (String(f.type || "").toLowerCase() === "boolean" && out[f.name] != null) out[f.name] = !!out[f.name];
    if (String(f.type || "").toLowerCase() === "json" && typeof out[f.name] === "string") { try { out[f.name] = JSON.parse(out[f.name]); } catch { /* leave raw */ } } // nested object/array reproduced on read
    if (f.aggregate && db) {
      const fn = f.aggregate.fn === "count" ? "count(*)" : `${f.aggregate.fn}(${f.aggregate.col || "*"})`;
      out[f.name] = db.prepare(`SELECT ${fn} AS n FROM ${qid(f.aggregate.child)} WHERE ${qid(f.aggregate.via)} = ?`).get(row[res.primaryKey]).n;
    }
  }
  return out;
}

// helpers for client-recovered constraints. min/max compare numerically for number fields, else
// lexically (works for ISO dates from date inputs). A malformed recovered pattern never crashes.
function patternOk(pattern, val) { try { return new RegExp(pattern).test(String(val)); } catch { return true; } }
const isNumField = (f) => String(f.type || "").toLowerCase().startsWith("number");
function aboveMin(f, val) { return isNumField(f) ? Number(val) >= Number(f.min) : String(val) >= String(f.min); }
function belowMax(f, val) { return isNumField(f) ? Number(val) <= Number(f.max) : String(val) <= String(f.max); }

// ---- phase 2: validate (all recovered field rules) ----
export function validate(db, res, input, self) {
  const errors = {};
  const view = self ? { ...self, ...input } : input;
  for (const f of res.fields) {
    if (!accepted(f)) continue;
    const val = view[f.name];
    const present = val !== undefined && val !== null && String(val).trim() !== "";
    if (f.required && !present) { errors[f.name] = `${f.name} is required`; continue; }
    if (!present) continue;
    if (f.enum && !f.enum.includes(val)) errors[f.name] = `invalid ${f.name}`;
    else if (f.transitions && self && val !== self[f.name] && !((f.transitions[self[f.name]] || []).includes(val))) errors[f.name] = `illegal transition ${self[f.name]} → ${val}`; // state machine
    else if (f.format === "email" && !EMAIL_RE.test(String(val))) errors[f.name] = "a valid email is required";
    else if (f.format === "url" && !URL_RE.test(String(val))) errors[f.name] = "a valid url is required";
    // client-recovered constraints (HTML attrs / JS schemas / OpenAPI): pattern, length, range
    else if (f.pattern && !patternOk(f.pattern, val)) errors[f.name] = `invalid ${f.name} format`;
    else if (f.minLength != null && String(val).length < f.minLength) errors[f.name] = `${f.name} is too short`;
    else if (f.maxLength != null && String(val).length > f.maxLength) errors[f.name] = `${f.name} is too long`;
    else if (f.min != null && !aboveMin(f, val)) errors[f.name] = `${f.name} is below the minimum`;
    else if (f.max != null && !belowMax(f, val)) errors[f.name] = `${f.name} is above the maximum`;
    else if (f.foreignKey && !referentExists(db, f.foreignKey, val)) errors[f.name] = `unknown ${f.foreignKey.resource}`;
    else if (f.unique && uniqueTaken(db, res, f.name, val, self)) errors[f.name] = `${f.name} already in use`;
  }
  // cross-field CONDITIONAL rules: `field` required when `whenField` === `equals`
  for (const c of res.conditionals || []) {
    if (String(view[c.whenField]) === String(c.equals)) {
      const yv = view[c.field];
      if (yv === undefined || yv === null || String(yv).trim() === "") errors[c.field] = `${c.field} is required when ${c.whenField} is ${c.equals}`;
    }
  }
  return errors;
}
function referentExists(db, fk, val) {
  const row = db.prepare(`SELECT 1 FROM ${qid(fk.resource)} WHERE ${qid(fk.field || "id")} = ? LIMIT 1`).get(Number(val));
  return !!row;
}
function uniqueTaken(db, res, field, val, self) {
  const sql = self ? `SELECT 1 FROM ${qid(res.name)} WHERE ${qid(field)} = ? AND ${qid(res.primaryKey)} != ? LIMIT 1` : `SELECT 1 FROM ${qid(res.name)} WHERE ${qid(field)} = ? LIMIT 1`;
  const row = self ? db.prepare(sql).get(val, self[res.primaryKey]) : db.prepare(sql).get(val);
  return !!row;
}

// ---- phase 3/4: build the row to persist (accepted input + defaults + derived + timestamps) ----
export function buildRow(res, input, self, now) {
  const row = {};
  for (const f of res.fields) {
    if (f.server === "pk") { if (f.type === "string" && !self) row[f.name] = crypto.randomUUID(); continue; } // string PKs: app-generated (TEXT, no autoincrement)
    if (f.server === "aggregate") continue; // aggregate: derived on read, no column
    if (f.server === "createdAt") { row[f.name] = self ? self[f.name] : now; continue; }
    if (f.server === "updatedAt") { row[f.name] = now; continue; }
    if (f.computed) continue; // derived below
    if (input[f.name] !== undefined) row[f.name] = coerce(f, input[f.name]);
    else if (self) row[f.name] = self[f.name];
    else if (f.default !== undefined) row[f.name] = coerce(f, f.default);
    else if (String(f.type || "").toLowerCase() === "boolean") row[f.name] = 0; // booleans default to false, not null
    else row[f.name] = null;
  }
  // derive computed fields from the resolved source values
  for (const f of res.fields) {
    if (!f.computed) continue;
    const fn = TRANSFORMS[f.computed.transform];
    const src = row[f.computed.from] ?? (self ? self[f.computed.from] : undefined);
    row[f.name] = fn ? fn(src) : null;
  }
  return row;
}
function coerce(f, v) {
  if (v === null) return null;
  const t = String(f.type || "").toLowerCase();
  if (f.server === "pk" || t.startsWith("number")) return Number(v);
  if (t === "boolean") return v ? 1 : 0;
  return typeof v === "object" ? JSON.stringify(v) : String(v);
}

function insert(db, res, row) {
  const keys = Object.keys(row);
  const info = db.prepare(`INSERT INTO ${qid(res.name)} (${keys.map(qid).join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`).run(...keys.map((k) => row[k]));
  // string PKs are app-generated (in `row`); integer PKs come from lastInsertRowid.
  const pkVal = row[res.primaryKey] !== undefined ? row[res.primaryKey] : info.lastInsertRowid;
  return db.prepare(`SELECT * FROM ${qid(res.name)} WHERE ${qid(res.primaryKey)} = ?`).get(pkVal);
}
function update(db, res, id, row) {
  const keys = Object.keys(row);
  db.prepare(`UPDATE ${qid(res.name)} SET ${keys.map((k) => `${qid(k)} = ?`).join(", ")} WHERE ${qid(res.primaryKey)} = ?`).run(...keys.map((k) => row[k]), id);
  return db.prepare(`SELECT * FROM ${qid(res.name)} WHERE ${qid(res.primaryKey)} = ?`).get(id);
}

// ---- list with recovered query semantics: equality filters + `q` search + SORT + PAGINATION.
// Returns { rows: (filtered/sorted/paged), total: (full filtered count) } — total reflects the
// whole result set, not the page (matching the observed `{items, total}` contract). ----
function list(db, res, params) {
  const where = [], args = [];
  for (const f of res.fields) {
    const v = params.get(f.name);
    if (v != null && accepted(f)) { where.push(`${qid(f.name)} = ?`); args.push(sqlTypeIsNum(f) ? Number(v) : v); }
  }
  const q = params.get("q");
  if (q) {
    const textFields = res.fields.filter((f) => accepted(f) && !sqlTypeIsNum(f)).map((f) => f.name);
    if (textFields.length) { where.push(`(${textFields.map((n) => `lower(${qid(n)}) LIKE ?`).join(" OR ")})`); textFields.forEach(() => args.push(`%${String(q).toLowerCase()}%`)); }
  }
  const whereSql = where.length ? " WHERE " + where.join(" AND ") : "";
  const total = db.prepare(`SELECT count(*) AS n FROM ${qid(res.name)}${whereSql}`).get(...args).n;

  const qs = res.query || {};
  let orderSql = "";
  if (qs.sort) {
    const sortField = params.get(qs.sort.param);
    if (sortField && res.fields.some((f) => f.name === sortField)) {
      const dir = String(params.get(qs.sort.orderParam) || "asc").toLowerCase() === "desc" ? "DESC" : "ASC";
      orderSql = ` ORDER BY ${qid(sortField)} ${dir}`;
    }
  }
  let limitSql = "";
  if (qs.paginate) {
    const lim = parseInt(params.get(qs.paginate.limitParam), 10);
    const off = parseInt(params.get(qs.paginate.offsetParam), 10) || 0;
    if (Number.isFinite(lim)) limitSql = ` LIMIT ${lim} OFFSET ${off}`;
    else if (off) limitSql = ` LIMIT -1 OFFSET ${off}`;
  }
  const rows = db.prepare(`SELECT * FROM ${qid(res.name)}${whereSql}${orderSql}${limitSql}`).all(...args);
  return { rows, total };
}
const sqlTypeIsNum = (f) => f.server === "pk" || String(f.type || "").toLowerCase().startsWith("number");

export function createApp(db, spec) {
  const resources = spec.resources || [];
  const find = (pathname) => resources.find((r) => pathname === r.path || pathname.startsWith(r.path + "/"));

  return async function handler(req, res) {
    let url;
    try { url = new URL(req.url, "http://localhost"); } catch { return sendJson(res, 400, { error: "bad url" }); }
    const p = url.pathname;

    // demo-mode reset: drop+re-apply schema (persistent file dbs); harmless on :memory:
    if (p === "/__reset" && req.method === "POST" && spec.__schemaSql) { db.exec(spec.__schemaSql); return sendJson(res, 200, { reset: true }); }

    const resource = find(p);
    if (!resource) return sendJson(res, 404, { error: "Not found" });
    const rest = p.slice(resource.path.length).replace(/^\//, "");
    const id = rest ? Number(rest) : null;
    const errShape = resource.errorShape || { envelope: "errors", status: 422 };
    const wrap = resource.listWrapper || resource.name;

    try {
      // phase 1: authz — enforce the recovered role×resource permission matrix (RBAC). Resolve the
      // caller's role from the Bearer token → recovered token→role map (default role otherwise), and
      // deny (403) any op not permitted for that role on this resource. No matrix → default allow.
      if (spec.roles && spec.roles.matrix) {
        const auth = req.headers["authorization"] || req.headers["Authorization"] || "";
        const m = /Bearer\s+(.+)/.exec(auth);
        const role = (m && spec.roles.tokenMap[m[1].trim()]) || spec.roles.default || "anon";
        const op = req.method === "GET" ? "read" : req.method === "POST" ? "create" : req.method === "PUT" ? "update" : req.method === "DELETE" ? "delete" : null;
        const perms = (spec.roles.matrix[role] || {})[resource.name] || [];
        if (!op || !perms.includes(op)) return sendJson(res, 403, { error: "Forbidden" });
      }

      if (id === null && req.method === "GET") {
        const { rows, total } = list(db, resource, url.searchParams);
        const projected = rows.map((r) => projectRow(r, resource, db));
        // reproduce the observed list envelope: bare array, { items, total }, or an object with extra
        // sibling metadata (e.g. { info: {...}, results: [] }).
        if (!resource.listWrapper) return sendJson(res, 200, projected);
        const body = { [resource.listWrapper]: projected };
        // reproduce the observed count-key by its REAL name (total vs count); legacy specs (undefined) default to "total"
        const ck = resource.countKey === undefined ? "total" : resource.countKey;
        if (ck) body[ck] = total;
        if (resource.listMeta) for (const [k, v] of Object.entries(resource.listMeta)) body[k] = v;
        // pagination links are DYNAMIC: `previous` is a string only when past the first page (offset>0),
        // else null — matching the observed shape per page. (`next` keeps its observed value.)
        if (resource.pageLinks) {
          const pg = (resource.query || {}).paginate || {};
          const off = pg.offsetParam ? parseInt(url.searchParams.get(pg.offsetParam), 10) || 0 : 0;
          for (const [k, dir] of Object.entries(resource.pageLinks)) if (dir === "prev") body[k] = off > 0 ? "text" : null;
        }
        return sendJson(res, 200, body);
      }

      if (id === null && req.method === "POST") {
        const input = await readBody(req);
        const errors = validate(db, resource, input, null);
        if (Object.keys(errors).length) return sendJson(res, errShape.status || 422, { [errShape.envelope || "errors"]: errors });
        const row = insert(db, resource, buildRow(resource, input, null, new Date().toISOString()));
        return sendJson(res, resource.createStatus || 201, projectRow(row, resource, db)); // real APIs return 200 OR 201
      }

      // no addressable id (bad id, or a resource with no `id` column — some APIs key by url/slug) → 404, not a 400 crash
      const hasPk = resource.fields.some((f) => f.name === resource.primaryKey);
      if (id === null || Number.isNaN(id) || !hasPk) return sendNotFound(res, resource);
      const existing = db.prepare(`SELECT * FROM ${qid(resource.name)} WHERE ${qid(resource.primaryKey)} = ?`).get(id);

      if (req.method === "GET") return existing ? sendJson(res, 200, projectRow(existing, resource, db)) : sendNotFound(res, resource);
      if (req.method === "PUT") {
        if (!existing) return sendNotFound(res, resource);
        const input = await readBody(req);
        const errors = validate(db, resource, input, existing);
        if (Object.keys(errors).length) return sendJson(res, errShape.status || 422, { [errShape.envelope || "errors"]: errors });
        return sendJson(res, 200, projectRow(update(db, resource, id, buildRow(resource, input, existing, new Date().toISOString())), resource, db));
      }
      if (req.method === "DELETE") {
        if (!existing) return sendNotFound(res, resource);
        // cross-resource SIDE-EFFECTS: cascade to child collections FIRST (with foreign_keys ON,
        // deleting the parent while children still reference it would violate the FK), then delete.
        for (const se of resource.sideEffects || []) if (se.on === "delete") db.prepare(`DELETE FROM ${qid(se.child)} WHERE ${qid(se.via)} = ?`).run(id);
        db.prepare(`DELETE FROM ${qid(resource.name)} WHERE ${qid(resource.primaryKey)} = ?`).run(id);
        return sendJson(res, 200, { deleted: id });
      }
      return sendJson(res, 405, { error: "Method not allowed" });
    } catch (e) {
      return sendJson(res, 400, { error: e.message || "Bad request" });
    }
  };
}
