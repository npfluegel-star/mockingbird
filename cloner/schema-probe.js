#!/usr/bin/env node
// DEEP MODE — the jackpot source. Many apps PUBLISH their contract + rules: an OpenAPI/Swagger doc
// or a GraphQL endpoint with introspection ON. Both are READ-ONLY to fetch (introspection is a read
// query, not a mutation) and carry required/enum/format/min/max/length natively. This module fetches
// them (read-only, robots + rate-limit) and maps them into the same "forms" shape deep-map consumes,
// so the recovered rules flow straight into compile-backend.
//
//   node cloner/schema-probe.js --base https://api.example.com [--graphql /graphql]

import fs from "node:fs";
import path from "node:path";
import YAML from "yaml"; // TOOL-SIDE ONLY — recovery, never copied into a generated clone-api/ (deployables stay zero-dep)
import { request } from "./lib/httpclient.js";
import { loadRobots, UA } from "./lib/robots.js";
import { MIN_THROTTLE_MS, writeSafetyManifest } from "./lib/guardrails.js";
import { buildDeepSpec } from "./lib/deep-map.js";
import { resolveExternalRefs, hasExternalRefs } from "./lib/external-refs.js";

// ---- OpenAPI / Swagger → forms ---------------------------------------------------------------
// Resolve a JSON-schema node: follow $ref, and MERGE allOf/oneOf/anyOf composition (union of
// properties + required) — pervasive in real specs (Stripe/GitHub). Depth-guarded so cyclic $refs
// (self-referential schemas) terminate instead of hanging.
const deref = (schema, root, depth = 0) => {
  if (!schema || typeof schema !== "object" || depth > 25) return schema || {};
  if (schema.$ref) { const p = schema.$ref.replace(/^#\//, "").split("/"); let s = root; for (const k of p) s = s && s[k.replace(/~1/g, "/").replace(/~0/g, "~")]; return deref(s || {}, root, depth + 1); }
  const parts = schema.allOf || schema.oneOf || schema.anyOf;
  if (parts && Array.isArray(parts)) {
    const merged = { type: "object", properties: { ...(schema.properties || {}) }, required: [...(schema.required || [])], example: schema.example };
    for (const part of schema.allOf || [parts[0]]) { const r = deref(part, root, depth + 1); Object.assign(merged.properties, r.properties || {}); if (Array.isArray(r.required)) merged.required.push(...r.required); }
    return merged;
  }
  return schema;
};
// one JSON-schema property → a deep-map field constraint spec
function propToField(name, prop, required) {
  const t = prop.type, fmt = prop.format;
  const type = fmt === "email" ? "email" : (fmt === "uri" || fmt === "url") ? "url" : (t === "integer" || t === "number") ? "number" : (fmt === "date" || fmt === "date-time") ? "date" : "string";
  const f = { name, type, required: !!required };
  if (prop.enum && prop.enum.length) f.enum = prop.enum.map(String);
  if (prop.pattern) f.pattern = prop.pattern;
  if (prop.minLength != null) f.minLength = prop.minLength;
  if (prop.maxLength != null) f.maxLength = prop.maxLength;
  if (prop.minimum != null) f.min = prop.minimum;
  if (prop.maximum != null) f.max = prop.maximum;
  // published EXAMPLE value → realistic seed data (docs, not user data); scalars only (IP-clean)
  const ex = prop.example !== undefined ? prop.example : Array.isArray(prop.examples) ? prop.examples[0] : undefined;
  if (ex !== undefined && (typeof ex === "string" || typeof ex === "number" || typeof ex === "boolean")) f.example = ex;
  else if (prop.default !== undefined && typeof prop.default !== "object") f.example = prop.default;
  if (prop.readOnly) f.serverManaged = true; // server-set (id/created_at/…) — returned on read, not an input
  return f;
}
export function openApiToForms(doc) {
  const forms = [];
  const paths = doc.paths || {};
  for (const [p, ops] of Object.entries(paths)) {
    const post = ops.post || ops.put;
    if (!post) continue;
    // OpenAPI 3: requestBody.content[json].schema · Swagger 2.0: a `body` parameter's schema
    let bodySchema;
    if (post.requestBody && post.requestBody.content) { const c = post.requestBody.content; const json = c["application/json"] || c[Object.keys(c)[0]]; bodySchema = json && json.schema; }
    else if (Array.isArray(post.parameters)) { const bp = post.parameters.find((x) => x.in === "body" && x.schema); bodySchema = bp && bp.schema; }
    if (!bodySchema) continue;
    const schema = deref(bodySchema, doc);
    if (!schema.properties) continue;
    const req = new Set(schema.required || []);
    // /pets/{id} → /pets; a path-param COLLECTION ROOT (/{entity_type}) → strip braces to a callable
    // static route (/entity_type) so it isn't an un-matchable literal.
    const collection = ("/" + p.replace(/^\//, "").replace(/\/\{[^}]+\}.*$/, "").replace(/\/$/, "")).replace(/\{([^}]+)\}/g, "$1");
    const fields = Object.entries(schema.properties).filter(([k]) => k !== "id").map(([k, prop]) => propToField(k, deref(prop, doc), req.has(k)));
    forms.push({ resource: collection.split("/").filter(Boolean).pop(), path: collection, fields });
  }
  // fallback: no usable paths → map component schemas directly
  if (!forms.length && doc.components && doc.components.schemas) {
    for (const [name, schema] of Object.entries(doc.components.schemas)) {
      if (!schema.properties) continue;
      const req = new Set(schema.required || []);
      const res = name.toLowerCase();
      forms.push({ resource: res, path: `/api/${res}s`, fields: Object.entries(schema.properties).filter(([k]) => k !== "id").map(([k, prop]) => propToField(k, deref(prop, doc), req.has(k))) });
    }
  }
  return forms;
}

// ---- GraphQL introspection → forms -----------------------------------------------------------
// unwrap NON_NULL / LIST wrappers → { name, kind, nonNull }
function unwrapType(t) {
  let nonNull = false, cur = t;
  while (cur && (cur.kind === "NON_NULL" || cur.kind === "LIST")) { if (cur.kind === "NON_NULL") nonNull = true; cur = cur.ofType; }
  return { name: cur && cur.name, kind: cur && cur.kind, nonNull };
}
export function graphqlToForms(introspection) {
  const schema = introspection.data ? introspection.data.__schema : introspection.__schema || introspection;
  const types = schema.types || [];
  const enums = {}; for (const t of types) if (t.kind === "ENUM") enums[t.name] = (t.enumValues || []).map((v) => v.name);
  const scalarType = (n) => (/int|float|number/i.test(n) ? "number" : /email/i.test(n) ? "email" : /url|uri/i.test(n) ? "url" : /date|time/i.test(n) ? "date" : "string");
  // camelCase/PascalCase → snake_case, so a GraphQL input type reads as a clean resource name
  // (AchievementsAwardInput → achievements_award, not the smushed "achievementsaward").
  const snake = (s) => s.replace(/([a-z0-9])([A-Z])/g, "$1_$2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2").replace(/[^A-Za-z0-9]+/g, "_").toLowerCase().replace(/^_|_$/g, "");
  const forms = [];
  for (const t of types) {
    if (t.kind !== "INPUT_OBJECT" || !t.inputFields || /^__/.test(t.name)) continue;
    const resource = snake(t.name.replace(/Input$/i, "")) || t.name.toLowerCase();
    const fields = t.inputFields.filter((f) => f.name !== "id").map((f) => {
      const u = unwrapType(f.type);
      const field = { name: f.name, required: !!u.nonNull };
      if (u.kind === "ENUM" && enums[u.name]) { field.type = "string"; field.enum = enums[u.name]; }
      else field.type = scalarType(u.name || "String");
      return field;
    });
    forms.push({ resource, path: `/api/${resource}s`, fields });
  }
  return forms;
}

// ---- read-only fetch of a published schema ---------------------------------------------------
const OPENAPI_PATHS = ["/openapi.json", "/swagger.json", "/v3/api-docs", "/api-docs", "/api/openapi.json", "/.well-known/openapi.json", "/api-json", "/docs-json", "/swagger/v1/swagger.json", "/swagger.yaml"];
const INTROSPECTION_QUERY = { query: "query{__schema{types{kind name enumValues{name} inputFields{name type{kind name ofType{kind name ofType{kind name}}}}}}}" };

// Minimal block-YAML → object parser for the OpenAPI subset (nested maps, `- ` lists, scalars,
// quoted strings, inline {}/[], `|`/`>` block scalars). Best-effort: no anchors/aliases/multi-doc.
function yamlToObj(text) {
  const rawLines = String(text).split(/\r?\n/);
  const lines = [];
  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    if (/^\s*#/.test(line) || /^\s*$/.test(line)) continue;
    const indent = line.match(/^ */)[0].length;
    let content = line.slice(indent).replace(/\s+#.*$/, "");
    // block scalar (| or >): consume more-indented lines as a single string
    const bs = /^(.*?):\s*[|>][+-]?\s*$/.exec(content);
    if (bs) { let j = i + 1; while (j < rawLines.length && (/^\s*$/.test(rawLines[j]) || rawLines[j].match(/^ */)[0].length > indent)) j++; lines.push({ indent, content: `${bs[1]}: ""` }); i = j - 1; continue; }
    lines.push({ indent, content });
  }
  const scalar = (s) => {
    s = s.trim(); if (s === "" || s === "~" || s === "null") return null; if (s === "true") return true; if (s === "false") return false;
    if (/^-?\d+$/.test(s)) return parseInt(s, 10); if (/^-?\d*\.\d+$/.test(s)) return parseFloat(s);
    if ((s[0] === '"' && s.at(-1) === '"') || (s[0] === "'" && s.at(-1) === "'")) return s.slice(1, -1);
    if ((s[0] === "{" || s[0] === "[")) { try { return JSON.parse(s.replace(/'/g, '"')); } catch { return s; } }
    return s;
  };
  let pos = 0;
  const parseBlock = (minIndent) => {
    if (pos >= lines.length || lines[pos].indent < minIndent) return null;
    const ind = lines[pos].indent;
    const isList = lines[pos].content.startsWith("- ") || lines[pos].content === "-";
    if (isList) {
      const arr = [];
      while (pos < lines.length && lines[pos].indent === ind && (lines[pos].content.startsWith("- ") || lines[pos].content === "-")) {
        const rest = lines[pos].content.replace(/^-\s*/, "");
        if (rest === "") { pos++; arr.push(parseBlock(ind + 1)); }
        else if (/^[^:\s]+:\s*/.test(rest) || /:\s*$/.test(rest)) { lines[pos] = { indent: ind + 2, content: rest }; arr.push(parseBlock(ind + 2)); }
        else { arr.push(scalar(rest)); pos++; }
      }
      return arr;
    }
    const obj = {};
    while (pos < lines.length && lines[pos].indent === ind && !lines[pos].content.startsWith("- ")) {
      const m = /^("(?:[^"]|\\.)*"|'[^']*'|[^:]+?):\s*(.*)$/.exec(lines[pos].content);
      if (!m) { pos++; continue; }
      const key = scalar(m[1]); const val = m[2];
      pos++;
      if (val.trim() === "") { const child = parseBlock(ind + 1); obj[key] = child == null ? null : child; }
      else obj[key] = scalar(val);
    }
    return obj;
  };
  try { return parseBlock(0); } catch { return null; }
}

// JSON first, then the robust `yaml` lib (handles anchors/aliases/block scalars), then the hand-rolled
// yamlToObj as a last-ditch fallback if the lib throws.
const asDoc = (body) => {
  if (body && typeof body === "object") return body;
  if (typeof body !== "string") return null;
  try { return JSON.parse(body); } catch { /* not JSON */ }
  try { const d = YAML.parse(body); if (d && typeof d === "object") return d; } catch { /* not clean YAML */ }
  return yamlToObj(body);
};
const isOpenApi = (d) => d && (d.openapi || d.swagger || d.paths);

// A multi-file spec keeps its operations/schemas in external files; fetch + inline them so the doc is
// self-contained before mapping. No-op (and no cost) for single-file specs.
async function inlineExternal(doc, docUrl, headers = {}) {
  if (doc && hasExternalRefs(doc)) { try { await resolveExternalRefs(doc, docUrl, { parse: asDoc, deref, headers }); } catch { /* best-effort */ } }
  return doc;
}

export async function fetchSchema(base, { headers = {}, graphqlPath = "/graphql", robots, schemaUrl } = {}) {
  const allow = robots ? (p) => robots.allow(p) : () => true;
  // explicit spec URL (specs at non-standard paths, e.g. a raw-hosted OpenAPI)
  if (schemaUrl) {
    const u = new URL(schemaUrl);
    const r = await request(u.origin, { path: u.pathname + u.search, headers: { "User-Agent": UA, ...headers } }).catch(() => null);
    const doc = r && r.status < 400 && asDoc(r.body);
    if (isOpenApi(doc)) return { kind: "openapi", doc: await inlineExternal(doc, u.href, headers), source: schemaUrl };
  }
  for (const p of OPENAPI_PATHS) {
    if (!allow(p)) continue;
    const r = await request(base, { method: "GET", path: p, headers: { "User-Agent": UA, ...headers } }).catch(() => null);
    const doc = r && r.status < 400 && asDoc(r.body);
    if (isOpenApi(doc)) { const u = new URL(p, base.endsWith("/") ? base : base + "/"); return { kind: "openapi", doc: await inlineExternal(doc, u.href, headers), source: p }; }
  }
  // GraphQL introspection is a READ query (not a mutation) — safe.
  if (allow(graphqlPath)) {
    const r = await request(base, { method: "POST", path: graphqlPath, headers: { "User-Agent": UA, "Content-Type": "application/json", ...headers }, body: INTROSPECTION_QUERY }).catch(() => null);
    if (r && r.status < 400 && r.body && r.body.data && r.body.data.__schema) return { kind: "graphql", doc: r.body, source: graphqlPath };
  }
  return null;
}

export { yamlToObj };

export function schemaToForms(found) {
  return found.kind === "openapi" ? openApiToForms(found.doc) : found.kind === "graphql" ? graphqlToForms(found.doc) : [];
}

async function main() {
  const argv = process.argv; let base = null, out = null, graphqlPath = "/graphql";
  for (let i = 2; i < argv.length; i++) { if (argv[i] === "--base") base = argv[++i]; else if (argv[i] === "--out") out = argv[++i]; else if (argv[i] === "--graphql") graphqlPath = argv[++i]; }
  if (!base || !out) { console.error("usage: schema-probe.js --base <url> --out <specDir> [--graphql /path]"); process.exit(2); }
  const host = new URL(base).host;
  const robots = await loadRobots(base, UA);
  const throttleMs = Math.max(MIN_THROTTLE_MS, robots.crawlDelay ? robots.crawlDelay * 1000 : 0);
  writeSafetyManifest(out, { base, host, mode: "read-only-observation", robots, throttleMs, owned: false });
  const found = await fetchSchema(base, { graphqlPath, robots });
  if (!found) { console.log(`no published schema found at ${host} (tried OpenAPI paths + GraphQL introspection)`); process.exit(1); }
  const forms = schemaToForms(found);
  const { clonespec, suite } = buildDeepSpec(forms, { target: base, ruleSources: [found.kind] });
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, "clonespec.json"), JSON.stringify(clonespec, null, 2));
  fs.writeFileSync(path.join(out, "api-suite.json"), JSON.stringify(suite, null, 2));
  console.log(`${found.kind} schema at ${found.source} → ${forms.length} resources, rules recovered → ${out}`);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
