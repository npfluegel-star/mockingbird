// Compile a recovered backend spec (rules.json — the declarative oracle projection) into SQLite
// DDL + deterministic synthetic seed rows. Pure (string in → string out), so it's unit-testable
// without a database. The backend analog of the frontend's css.js/compileCss: mechanical
// projection of a declarative spec, no agent.
//
// Seed data is SYNTHETIC and IP-clean — it honors the RECOVERED distributions (counts, ids, enum
// splits) so filter/count probes pass, but contains no real captured content.

import { TRANSFORMS } from "./transforms.js";

// recovered field type → SQLite column affinity
export function sqlType(field) {
  if (field.server === "pk") return "INTEGER";
  const t = String(field.type || "").toLowerCase();
  if (t.startsWith("number") || t === "boolean") return "INTEGER";
  return "TEXT"; // strings, emails, datetimes, and JSON-encoded nested/array values
}

const q = (v) => (v === null || v === undefined ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
// quote an identifier (table/column) so reserved words (order, group, …) and odd names are legal SQL
export const qid = (n) => `"${String(n).replace(/"/g, '""')}"`;

// flatten an enum distribution {Active:2, Lead:1} → ["Active","Active","Lead"] so seed rows
// reproduce the observed split (makes filter-probe counts match, e.g. ?status=Lead → 1).
function distList(dist) {
  const out = [];
  for (const [k, n] of Object.entries(dist || {})) for (let i = 0; i < n; i++) out.push(k);
  return out;
}

// a deterministic, content-free value for a seed cell that satisfies the field's rules
function seedValue(field, res, i, referents) {
  // PK: contiguous & guaranteed-unique. (Observed ids can be SPARSE — mixing them with an i+1
  // fallback collided, e.g. tvmaze show ids with gaps → UNIQUE constraint failed.)
  if (field.server === "pk") return field.type === "string" ? `seed-${i + 1}` : i + 1;
  if (field.server === "createdAt" || field.server === "updatedAt") return "2024-01-15T10:00:00.000Z";
  if (field.computed) return null; // filled after, from its source field
  if (field.type === "json") return field.sample !== undefined ? JSON.stringify(field.sample) : null; // nested shape, stored as JSON text
  if (field.iso === "datetime") return "2024-01-15T10:00:00.000Z"; // ISO-datetime string field (by observed value)
  // realistic seed from a published example (unique string fields get an index suffix to avoid collisions)
  if (field.example !== undefined && !field.enum) return field.unique && typeof field.example === "string" ? `${field.example}-${i + 1}` : field.example;

  if (field.enum) {
    const d = distList((res.seed.distributions || {})[field.name]);
    return d.length ? d[i % d.length] : field.enum[i % field.enum.length];
  }
  if (field.foreignKey) {
    const ref = (referents || []).find((r) => r.name === field.foreignKey.resource);
    const ids = ref && ref.ids && ref.ids.length ? ref.ids : [1];
    return ids[i % ids.length];
  }
  if (String(field.type || "").toLowerCase() === "boolean") return 0; // seed booleans false (not null)
  const n = field.name.toLowerCase();
  // name/format-aware synthetic values (IP-clean placeholders) so recovered reads look realistic
  if (field.format === "email" || /email/.test(n)) return `user${i + 1}@example.com`;
  if (field.format === "url" || /(^|_)(url|uri|link|website|homepage|avatar|image|photo|thumbnail|href)s?$/.test(n) || /url$/.test(n)) return `https://example.com/${(field.name || "item").toLowerCase()}/${i + 1}`;
  if (/name|title|label|subject|headline/.test(n)) return `${cap(field.name)} ${i + 1}`;
  if (/description|body|content|summary|bio|notes?|message|comment|caption|about|excerpt|text$/.test(n)) return `Example ${field.name} ${i + 1} — a short generated ${n.includes("message") ? "message" : "description"}.`;
  if (/(^|_)(phone|tel|mobile)/.test(n)) return `+1555${String(1000000 + i).slice(-7)}`;
  if (/slug/.test(n)) return `${(field.name || "item").toLowerCase()}-${i + 1}`;
  if (/colou?r/.test(n)) return ["#4f46e5", "#059669", "#dc2626", "#d97706"][i % 4];
  if (/uuid|guid/.test(n)) return `00000000-0000-4000-8000-${String(100000000000 + i).slice(-12)}`;
  if (/username|handle|login|nickname/.test(n)) return `user${i + 1}`;
  // seed by OBSERVED nullability: a field seen null in real data seeds null (so the recovered shape
  // matches a golden that returns null); a populated field seeds a TYPED placeholder so its shape
  // (string/number) matches — even when it's optional.
  if (field.nullable && !field.required) return null;
  if (sqlType(field) === "INTEGER") return i + 1;
  return `${field.name}-${i + 1}`;
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

function seedRow(res, i, referents) {
  const row = {};
  for (const f of res.fields) if (!f.computed && f.server !== "aggregate") row[f.name] = seedValue(f, res, i, referents);
  // computed fields derive from their source (so seeded slug === what a create would produce)
  for (const f of res.fields) {
    if (!f.computed) continue;
    const fn = TRANSFORMS[f.computed.transform];
    row[f.name] = fn ? fn(row[f.computed.from]) : null;
  }
  return row;
}

function colDef(field, res) {
  // string/UUID PKs (common in real backends) → TEXT PRIMARY KEY (the app generates the id);
  // numeric PKs → INTEGER AUTOINCREMENT.
  if (field.server === "pk") return field.type === "string" ? `${qid(field.name)} TEXT PRIMARY KEY` : `${qid(field.name)} INTEGER PRIMARY KEY AUTOINCREMENT`;
  const parts = [qid(field.name), sqlType(field)];
  if (field.required) parts.push("NOT NULL");
  if (field.unique) parts.push("UNIQUE");
  if (field.enum && field.enum.length) parts.push(`CHECK (${qid(field.name)} IN (${field.enum.map(q).join(", ")}))`);
  return parts.join(" ");
}

// Build the full schema.sql: referent tables (FK targets) first, then resource tables in the
// given (topologically-sorted) order, each dropped+recreated+seeded so applying the file always
// yields the same seed state (fresh-id / count invariants stay stable across boots).
export function buildSchemaSql(spec) {
  // Drop with FK enforcement OFF so re-applying the file (POST /__reset on a persistent DB) can't
  // fail on drop-order (a referenced parent dropped before its child). Re-enabled at the end.
  const out = ["PRAGMA foreign_keys = OFF;", ""];
  for (const res of spec.resources || []) out.push(`DROP TABLE IF EXISTS ${qid(res.name)};`);
  for (const r of spec.referents || []) out.push(`DROP TABLE IF EXISTS ${qid(r.name)};`);
  out.push("");
  for (const r of spec.referents || []) {
    out.push(`CREATE TABLE ${qid(r.name)} (${qid(r.primaryKey || "id")} INTEGER PRIMARY KEY);`);
    if ((r.ids || []).length) out.push(`INSERT INTO ${qid(r.name)}(${qid(r.primaryKey || "id")}) VALUES ${r.ids.map((id) => `(${id})`).join(", ")};`);
    out.push("");
  }
  for (const res of spec.resources || []) {
    const cols = res.fields.filter((f) => f.server !== "aggregate").map((f) => colDef(f, res)); // aggregate fields are derived on read, not stored
    // NOTE: no table-level FOREIGN KEY constraint. FK existence is enforced in CODE (referentExists
    // on insert/update) and cascades run in CODE; a DB-level FK would additionally BLOCK deleting a
    // referenced parent (SQLite NO ACTION), which most observed backends allow (they orphan). We
    // reproduce the observed delete behavior (orphan, or cascade when recovered), not a stricter one.
    out.push(`CREATE TABLE ${qid(res.name)} (\n  ${cols.join(",\n  ")}\n);`);
    const total = (res.seed && res.seed.total) || 0;
    if (total > 0) {
      // ONE batched multi-row INSERT per table (not one statement per row) — far fewer statements to
      // exec, so an 800-table clone boots in ~seconds instead of tens of seconds.
      const rows = []; for (let i = 0; i < total; i++) rows.push(seedRow(res, i, spec.referents));
      const keys = Object.keys(rows[0]);
      const tuples = rows.map((row) => `(${keys.map((k) => q(row[k])).join(", ")})`).join(",\n  ");
      out.push(`INSERT INTO ${qid(res.name)} (${keys.map(qid).join(", ")}) VALUES\n  ${tuples};`);
    }
    out.push("");
  }
  out.push("PRAGMA foreign_keys = ON;");
  return out.join("\n");
}
