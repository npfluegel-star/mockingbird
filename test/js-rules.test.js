// DEEP MODE (D2): statically recover validation RULES from a shipped JS bundle (zod / yup schemas).
// Reads text the browser already received; extracts rules, never re-emits code (IP-clean).

import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { DatabaseSync } from "node:sqlite";
import { extractJsRules, rulesToForms } from "../cloner/lib/js-rules.js";
import { buildDeepSpec } from "../cloner/lib/deep-map.js";
import { compileSpec } from "../cloner/compile-backend.js";
import { buildSchemaSql } from "../cloner/lib/schema.js";
import { createApp } from "../cloner/lib/backend-runtime.js";

const ZOD_SRC = `
const contactSchema = z.object({
  name: z.string().min(2).max(50),
  email: z.string().email(),
  age: z.number().min(18).max(120),
  status: z.enum(["Active", "Lead", "Archived"]),
  website: z.string().url().optional(),
  zip: z.string().regex(/^[0-9]{5}$/),
});`;

const YUP_SRC = `
const schema = yup.object({
  name: yup.string().required().min(2),
  email: yup.string().email().required(),
  role: yup.string().oneOf(["admin", "user"]),
});`;

function call(handler, method, path, body) {
  return new Promise((resolve) => {
    const req = new EventEmitter(); req.method = method; req.url = path; req.headers = {};
    const res = { writeHead(c) { this._c = c; }, end(p) { resolve({ status: this._c, json: p ? JSON.parse(p) : null }); } };
    handler(req, res);
    process.nextTick(() => { if (body !== undefined) req.emit("data", Buffer.from(JSON.stringify(body))); req.emit("end"); });
  });
}

test("extractJsRules recovers a zod schema's rules (required default, email/url/enum/regex/min/max)", () => {
  const [schema] = extractJsRules(ZOD_SRC);
  const by = Object.fromEntries(schema.fields.map((f) => [f.name, f]));
  assert.equal(by.name.required, true, "zod fields default required");
  assert.equal(by.name.minLength, 2); assert.equal(by.name.maxLength, 50);
  assert.equal(by.email.format, "email");
  assert.equal(by.age.type, "number"); assert.equal(by.age.min, 18); assert.equal(by.age.max, 120);
  assert.deepEqual(by.status.enum, ["Active", "Lead", "Archived"]);
  assert.equal(by.website.format, "url"); assert.equal(by.website.required, false, ".optional() → not required");
  assert.equal(by.zip.pattern, "^[0-9]{5}$");
});

test("extractJsRules recovers a yup schema (explicit .required(), .oneOf enum)", () => {
  const [schema] = extractJsRules(YUP_SRC);
  const by = Object.fromEntries(schema.fields.map((f) => [f.name, f]));
  assert.equal(by.name.required, true, "yup requires explicit .required()");
  assert.equal(by.name.minLength, 2);
  assert.equal(by.email.required, true);
  assert.deepEqual(by.role.enum, ["admin", "user"]);
  assert.equal(by.role.required, false, "no .required() → optional");
});

test("a recovered JS schema compiles into an enforcing backend", async () => {
  const forms = rulesToForms(extractJsRules(ZOD_SRC), { resource: "contact", path: "/api/contacts" });
  const { clonespec, suite } = buildDeepSpec(forms, { target: "js-bundle", ruleSources: ["js-bundle"] });
  const rules = compileSpec(clonespec, suite);
  const db = new DatabaseSync(":memory:"); db.exec(buildSchemaSql(rules));
  const app = createApp(db, rules);
  const valid = { name: "Ada", email: "a@x.com", age: 30, status: "Active", website: "https://a.com", zip: "12345" };
  assert.equal((await call(app, "POST", "/api/contacts", valid)).status, 201);
  assert.equal((await call(app, "POST", "/api/contacts", { ...valid, zip: "bad" })).status, 422, "regex enforced");
  assert.equal((await call(app, "POST", "/api/contacts", { ...valid, age: 5 })).status, 422, "range enforced");
  assert.equal((await call(app, "POST", "/api/contacts", { ...valid, status: "Nope" })).status, 422, "enum enforced");
});
