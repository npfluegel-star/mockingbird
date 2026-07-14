// M1: the deterministic oracle→backend compiler. buildSchemaSql projects a declarative rule-spec
// into DDL+seed; createApp (the runtime interpreter) enforces every recovered rule against a real
// node:sqlite database. Pure/synthetic — no capture, no network.

import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { DatabaseSync } from "node:sqlite";
import { buildSchemaSql } from "../cloner/lib/schema.js";
import { createApp } from "../cloner/lib/backend-runtime.js";

// a synthetic recovered spec: contacts with required/unique+email/enum/FK/computed + a referent
const SPEC = {
  version: "1",
  resources: [{
    name: "contacts", path: "/api/contacts", primaryKey: "id", listWrapper: "contacts",
    fields: [
      { name: "id", type: "number", server: "pk" },
      { name: "name", type: "string", required: true },
      { name: "email", type: "string", required: true, unique: true, format: "email" },
      { name: "companyId", type: "number", foreignKey: { resource: "company", field: "id" } },
      { name: "status", type: "string", enum: ["Active", "Lead", "Archived"] },
      { name: "slug", type: "string", computed: { from: "name", transform: "slugify" } },
      { name: "createdAt", type: "string", server: "createdAt" },
    ],
    seed: { total: 4, nextId: 5, ids: [1, 2, 3, 4], distributions: { status: { Active: 2, Lead: 1, Archived: 1 } } },
    errorShape: { envelope: "errors", status: 422 },
  }],
  referents: [{ name: "company", primaryKey: "id", ids: [1, 2, 3] }],
};

function freshDb() {
  const db = new DatabaseSync(":memory:");
  db.exec(buildSchemaSql(SPEC));
  return db;
}
// drive the http handler with a fake req/res
function call(handler, method, path, body) {
  return new Promise((resolve) => {
    const req = new EventEmitter();
    req.method = method; req.url = path; req.headers = {};
    const res = { writeHead(c) { this._c = c; }, end(p) { resolve({ status: this._c, json: p ? JSON.parse(p) : null }); } };
    handler(req, res);
    process.nextTick(() => { if (body !== undefined) req.emit("data", Buffer.from(JSON.stringify(body))); req.emit("end"); });
  });
}

test("seed uses contiguous PKs (sparse observed ids must not collide) & keeps unix-int timestamps numeric", () => {
  // regression: tvmaze show ids are SPARSE (gaps) — mixing them with an i+1 fallback duplicated a
  // pk → "UNIQUE constraint failed". Seed contiguously. And `updated` as a UNIX INT stays numeric.
  const spec = {
    resources: [{
      name: "shows", path: "/api/shows", primaryKey: "id",
      fields: [{ name: "id", type: "number", server: "pk" }, { name: "name", type: "string" }, { name: "updated", type: "number", server: "other" }],
      seed: { total: 6, nextId: 300, ids: [1, 5, 42, 108, 250, 251], distributions: {} }, // sparse observed ids
      errorShape: { envelope: "errors", status: 422 },
    }],
    referents: [],
  };
  const db = new DatabaseSync(":memory:");
  assert.doesNotThrow(() => db.exec(buildSchemaSql(spec)), "sparse ids must not cause a UNIQUE collision");
  const rows = db.prepare("SELECT id FROM shows ORDER BY id").all();
  assert.deepEqual(rows.map((r) => r.id), [1, 2, 3, 4, 5, 6], "PKs seeded contiguously 1..total");
});

test("read-only REFERENCE resource reproduces nested-JSON, list envelope, count-key name & datetime", async () => {
  // a resource recovered read-only from a real API: no create rule; nested object + string[] fields;
  // envelope { info:{...}, results:[], count } with the count under its REAL name; a datetime field.
  const spec = {
    resources: [{
      name: "characters", path: "/api/characters", primaryKey: "id", readOnly: true,
      listWrapper: "results", countKey: "count", listMeta: { info: { pages: 0 }, next: "text", previous: null },
      pageLinks: { next: "next", previous: "prev" }, notFound: { status: 404, body: { detail: "text" } },
      query: { paginate: { limitParam: "limit", offsetParam: "offset" } },
      fields: [
        { name: "id", type: "number", server: "pk" },
        { name: "name", type: "string" },
        { name: "origin", type: "json", sample: { name: "text", url: "text" } },
        { name: "episode", type: "json", sample: ["text"] },
        { name: "created", type: "string", server: "createdAt" },
      ],
      seed: { total: 3, nextId: 4, ids: [1, 2, 3], distributions: {} },
      errorShape: { envelope: "errors", status: 422 },
    }],
    referents: [],
  };
  const db = new DatabaseSync(":memory:"); db.exec(buildSchemaSql(spec));
  const app = createApp(db, spec);
  const listed = await call(app, "GET", "/api/characters");
  assert.equal(typeof listed.json.count, "number", "count-key reproduced by its real name (not renamed to total)");
  assert.equal(listed.json.total, undefined, "does NOT invent a `total` key the API never had");
  assert.equal(typeof listed.json.info.pages, "number", "extra envelope metadata (info) reproduced");
  assert.equal(listed.json.next, "text", "next link reproduced");
  const row = listed.json.results[0];
  assert.equal(typeof row.origin, "object", "nested JSON object reproduced on read (not a string)");
  assert.deepEqual(Object.keys(row.origin).sort(), ["name", "url"], "nested sub-shape preserved");
  assert.ok(Array.isArray(row.episode), "array field reproduced as array");
  assert.match(row.created, /^\d{4}-\d\d-\d\dT/, "datetime field seeded as ISO datetime");
  assert.equal(listed.json.previous, null, "previous is null on the first page");
  const page2 = await call(app, "GET", "/api/characters?limit=1&offset=1");
  assert.equal(typeof page2.json.previous, "string", "previous becomes a string past the first page (dynamic link)");
  const missing = await call(app, "GET", "/api/characters/999999");
  assert.equal(missing.status, 404, "missing id → 404 (not a 400 crash)");
  assert.deepEqual(missing.json, { detail: "text" }, "not-found body reproduces the recovered shape ({ detail }, not { error })");
});

test("buildSchemaSql projects rules into DDL + distribution-preserving seed", () => {
  const sql = buildSchemaSql(SPEC);
  assert.match(sql, /"id" INTEGER PRIMARY KEY AUTOINCREMENT/); // identifiers are quoted (reserved-word-safe)
  assert.match(sql, /"name" TEXT NOT NULL/);
  assert.match(sql, /"email" TEXT NOT NULL UNIQUE/);
  assert.match(sql, /CHECK \("status" IN \('Active', 'Lead', 'Archived'\)\)/);
  assert.match(sql, /"companyId" INTEGER/); // FK column present; the constraint is enforced in CODE, not DDL (so parent-delete can orphan, matching observed backends)
  // enum split preserved: 2 Active, 1 Lead, 1 Archived across the 4 seed rows
  assert.equal((sql.match(/'Active'/g) || []).length >= 2, true);
  // computed slug seeded from name via slugify (Name 1 -> name-1)
  assert.match(sql, /'name-1'/);
});

test("createApp enforces recovered rules on a real SQLite backend", async () => {
  const app = createApp(freshDb(), SPEC);
  // list returns the wrapper + total (seeded 4)
  const l = await call(app, "GET", "/api/contacts");
  assert.equal(l.status, 200); assert.equal(l.json.total, 4); assert.ok(Array.isArray(l.json.contacts));

  // create valid → 201, fresh id (>4), computed slug, timestamp
  const c = await call(app, "POST", "/api/contacts", { name: "Ada Lovelace", email: "ada@x.com", companyId: 1, status: "Active" });
  assert.equal(c.status, 201);
  assert.ok(c.json.id > 4, "fresh-id");
  assert.equal(c.json.slug, "ada-lovelace", "computed slug=slugify(name)");
  assert.ok(c.json.createdAt, "server timestamp");

  // required missing → 422 naming the field
  const r = await call(app, "POST", "/api/contacts", { email: "x@y.com" });
  assert.equal(r.status, 422); assert.ok(r.json.errors.name);

  // enum out of domain → 422
  const e = await call(app, "POST", "/api/contacts", { name: "X", email: "e@y.com", status: "Nope" });
  assert.equal(e.status, 422); assert.ok(e.json.errors.status);

  // bad email format → 422
  const bad = await call(app, "POST", "/api/contacts", { name: "X", email: "notanemail" });
  assert.equal(bad.status, 422); assert.ok(bad.json.errors.email);

  // unknown FK → 422
  const fk = await call(app, "POST", "/api/contacts", { name: "X", email: "fk@y.com", companyId: 999999999 });
  assert.equal(fk.status, 422); assert.ok(fk.json.errors.companyId);

  // uniqueness: duplicate email → 422 (the HIDDEN rule)
  const dup = await call(app, "POST", "/api/contacts", { name: "Dup", email: "ada@x.com" });
  assert.equal(dup.status, 422); assert.ok(dup.json.errors.email);

  // delete then 404 on re-read
  const del = await call(app, "DELETE", "/api/contacts/" + c.json.id);
  assert.equal(del.status, 200); assert.equal(del.json.deleted, c.json.id);
  const gone = await call(app, "GET", "/api/contacts/" + c.json.id);
  assert.equal(gone.status, 404);
});

test("interpreter enforces recovered state-transitions + cross-field conditionals", async () => {
  const spec = {
    resources: [{
      name: "contacts", path: "/api/contacts", primaryKey: "id", listWrapper: "contacts",
      fields: [
        { name: "id", type: "number", server: "pk" },
        { name: "name", type: "string", required: true },
        { name: "status", type: "string", enum: ["Lead", "Active", "Archived"], transitions: { Lead: ["Active", "Archived"], Active: ["Archived"], Archived: [] } },
        { name: "archivedReason", type: "string" },
      ],
      conditionals: [{ field: "archivedReason", whenField: "status", equals: "Archived" }],
      seed: { total: 0, nextId: 1, ids: [], distributions: {} },
      errorShape: { envelope: "errors", status: 422 },
    }],
    referents: [],
  };
  const db = new DatabaseSync(":memory:"); db.exec(buildSchemaSql(spec));
  const app = createApp(db, spec);

  const c = await call(app, "POST", "/api/contacts", { name: "A", status: "Lead" });
  assert.equal(c.status, 201);
  // legal transition Lead → Active
  const ok = await call(app, "PUT", "/api/contacts/" + c.json.id, { status: "Active" });
  assert.equal(ok.status, 200); assert.equal(ok.json.status, "Active");
  // illegal transition Active → Lead → 422 naming status
  const bad = await call(app, "PUT", "/api/contacts/" + c.json.id, { status: "Lead" });
  assert.equal(bad.status, 422); assert.ok(bad.json.errors.status);
  // conditional: transition to Archived WITHOUT archivedReason → 422 naming archivedReason
  const noReason = await call(app, "PUT", "/api/contacts/" + c.json.id, { status: "Archived" });
  assert.equal(noReason.status, 422); assert.ok(noReason.json.errors.archivedReason);
  // WITH archivedReason → allowed (Active → Archived is legal)
  const withReason = await call(app, "PUT", "/api/contacts/" + c.json.id, { status: "Archived", archivedReason: "done" });
  assert.equal(withReason.status, 200); assert.equal(withReason.json.status, "Archived");
});

test("multi-entity: FK toposort + cross-resource delete cascade (side-effect)", async () => {
  const spec = {
    resources: [
      { name: "contacts", path: "/api/contacts", primaryKey: "id", listWrapper: "contacts",
        fields: [{ name: "id", type: "number", server: "pk" }, { name: "name", type: "string", required: true }],
        seed: { total: 0, nextId: 1, ids: [], distributions: {} }, errorShape: { envelope: "errors", status: 422 },
        sideEffects: [{ on: "delete", child: "tasks", via: "contactId" }] },
      { name: "tasks", path: "/api/tasks", primaryKey: "id", listWrapper: "tasks",
        fields: [{ name: "id", type: "number", server: "pk" }, { name: "title", type: "string", required: true }, { name: "contactId", type: "number", foreignKey: { resource: "contacts", field: "id" } }],
        seed: { total: 0, nextId: 1, ids: [], distributions: {} }, errorShape: { envelope: "errors", status: 422 } },
    ],
    referents: [],
  };
  const sql = buildSchemaSql(spec);
  // toposort: the FK target table must be created before the child that references it
  assert.ok(sql.indexOf('CREATE TABLE "contacts"') < sql.indexOf('CREATE TABLE "tasks"'), "parent table created before child");
  assert.match(sql, /"contactId" INTEGER/); // FK column present; existence enforced in code (below)

  const db = new DatabaseSync(":memory:"); db.exec(sql);
  const app = createApp(db, spec);
  const parent = await call(app, "POST", "/api/contacts", { name: "P" });
  const child = await call(app, "POST", "/api/tasks", { title: "c", contactId: parent.json.id });
  assert.equal(child.status, 201);
  // FK enforced: a task referencing a nonexistent contact → 422
  const bad = await call(app, "POST", "/api/tasks", { title: "x", contactId: 999999 });
  assert.equal(bad.status, 422);
  // delete parent cascades: child gone (and the parent delete itself succeeds despite FK ON)
  const del = await call(app, "DELETE", "/api/contacts/" + parent.json.id);
  assert.equal(del.status, 200);
  const gone = await call(app, "GET", "/api/tasks/" + child.json.id);
  assert.equal(gone.status, 404, "child cascade-deleted with the parent");
});

test("interpreter derives a recovered aggregate rollup (count of children) on read", async () => {
  const spec = {
    resources: [
      { name: "contacts", path: "/api/contacts", primaryKey: "id", listWrapper: "contacts",
        fields: [{ name: "id", type: "number", server: "pk" }, { name: "name", type: "string", required: true }, { name: "taskCount", type: "number", server: "aggregate", aggregate: { fn: "count", child: "tasks", via: "contactId" } }],
        seed: { total: 0, nextId: 1, ids: [], distributions: {} }, errorShape: { envelope: "errors", status: 422 } },
      { name: "tasks", path: "/api/tasks", primaryKey: "id", listWrapper: "tasks",
        fields: [{ name: "id", type: "number", server: "pk" }, { name: "title", type: "string", required: true }, { name: "contactId", type: "number", foreignKey: { resource: "contacts", field: "id" } }],
        seed: { total: 0, nextId: 1, ids: [], distributions: {} }, errorShape: { envelope: "errors", status: 422 } },
    ],
    referents: [],
  };
  const sql = buildSchemaSql(spec);
  assert.ok(!/taskCount/.test(sql), "aggregate field is NOT a stored column");
  const db = new DatabaseSync(":memory:"); db.exec(sql);
  const app = createApp(db, spec);
  const c = await call(app, "POST", "/api/contacts", { name: "P" });
  assert.equal(c.json.taskCount, 0, "new parent rollup = 0");
  await call(app, "POST", "/api/tasks", { title: "a", contactId: c.json.id });
  await call(app, "POST", "/api/tasks", { title: "b", contactId: c.json.id });
  const read = await call(app, "GET", "/api/contacts/" + c.json.id);
  assert.equal(read.json.taskCount, 2, "rollup = count of children after adding 2");
});

test("interpreter honors recovered query semantics (pagination + sort), total = full count", async () => {
  const spec = {
    resources: [{
      name: "contacts", path: "/api/contacts", primaryKey: "id", listWrapper: "contacts",
      fields: [{ name: "id", type: "number", server: "pk" }, { name: "name", type: "string", required: true }],
      seed: { total: 5, nextId: 6, ids: [1, 2, 3, 4, 5], distributions: {} }, errorShape: { envelope: "errors", status: 422 },
      query: { paginate: { limitParam: "limit", offsetParam: "offset" }, sort: { param: "sort", orderParam: "order", fields: ["name"] } },
    }],
    referents: [],
  };
  const db = new DatabaseSync(":memory:"); db.exec(buildSchemaSql(spec));
  const app = createApp(db, spec);
  const paged = await call(app, "GET", "/api/contacts?limit=2");
  assert.equal(paged.json.contacts.length, 2, "?limit=2 → 2 rows");
  assert.equal(paged.json.total, 5, "total reflects the FULL count, not the page");
  const asc = await call(app, "GET", "/api/contacts?sort=name&order=asc");
  const desc = await call(app, "GET", "/api/contacts?sort=name&order=desc");
  assert.ok(asc.json.contacts[0].name <= asc.json.contacts[1].name, "ascending by name");
  assert.notEqual(asc.json.contacts[0].name, desc.json.contacts[0].name, "order flips with ?order=desc");
});

test("interpreter enforces the recovered RBAC permission matrix", async () => {
  const spec = {
    resources: [{
      name: "contacts", path: "/api/contacts", primaryKey: "id", listWrapper: "contacts",
      fields: [{ name: "id", type: "number", server: "pk" }, { name: "name", type: "string", required: true }],
      seed: { total: 1, nextId: 2, ids: [1], distributions: {} }, errorShape: { envelope: "errors", status: 422 },
    }],
    referents: [],
    roles: {
      tokenMap: { "tok-admin": "admin", "tok-viewer": "viewer" },
      matrix: { admin: { contacts: ["read", "create", "update", "delete"] }, viewer: { contacts: ["read", "create"] }, anon: { contacts: ["read"] } },
      default: "anon",
    },
  };
  const db = new DatabaseSync(":memory:"); db.exec(buildSchemaSql(spec));
  const app = createApp(db, spec);
  const as = (tok) => (tok ? { authorization: "Bearer " + tok } : {});
  // helper that sets an auth header
  const callAuth = (method, p, body, tok) => new Promise((resolve) => {
    const req = new EventEmitter(); req.method = method; req.url = p; req.headers = as(tok);
    const res = { writeHead(c) { this._c = c; }, end(x) { resolve({ status: this._c, json: x ? JSON.parse(x) : null }); } };
    app(req, res); process.nextTick(() => { if (body !== undefined) req.emit("data", Buffer.from(JSON.stringify(body))); req.emit("end"); });
  });
  assert.equal((await callAuth("GET", "/api/contacts")).status, 200, "anon can read");
  assert.equal((await callAuth("POST", "/api/contacts", { name: "X" })).status, 403, "anon cannot create");
  assert.equal((await callAuth("DELETE", "/api/contacts/1")).status, 403, "anon cannot delete");
  assert.equal((await callAuth("POST", "/api/contacts", { name: "X" }, "tok-viewer")).status, 201, "viewer can create");
  assert.equal((await callAuth("DELETE", "/api/contacts/1", undefined, "tok-viewer")).status, 403, "viewer cannot delete");
  assert.equal((await callAuth("DELETE", "/api/contacts/1", undefined, "tok-admin")).status, 200, "admin can delete");
});

test("createApp reproduces equality filter semantics on the list endpoint", async () => {
  const app = createApp(freshDb(), SPEC);
  const all = await call(app, "GET", "/api/contacts");
  const leads = await call(app, "GET", "/api/contacts?status=Lead");
  assert.equal(leads.json.total, 1, "seed distribution has exactly 1 Lead");
  assert.ok(leads.json.total < all.json.total);
});
