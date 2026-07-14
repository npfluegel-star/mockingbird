// LEG 3 — contract snapshot + diff: classify every change between two recovered contracts as
// BREAKING (a working client could now fail) or SAFE (backward-compatible). A drift CI gate.

import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDeepSpec } from "../cloner/lib/deep-map.js";
import { compileSpec } from "../cloner/compile-backend.js";
import { snapshotContract, diffContracts } from "../cloner/lib/contract.js";

function contractOf(forms) {
  const { clonespec, suite } = buildDeepSpec(forms, { target: "api" });
  return snapshotContract(compileSpec(clonespec, suite));
}
const BASE = [{ resource: "widgets", path: "/api/widgets", fields: [
  { name: "name", type: "string", required: true, maxLength: 100 },
  { name: "status", type: "string", enum: ["draft", "active"] },
  { name: "size", type: "number", max: 10 },
] }];
const has = (list, kind) => list.some((c) => c.kind === kind);

test("identical contracts diff clean", () => {
  const d = diffContracts(contractOf(BASE), contractOf(BASE));
  assert.equal(d.summary.total, 0, "no changes");
});

test("BREAKING: removed field, new required field, narrowed enum, tightened rule, type change", () => {
  const next = [{ resource: "widgets", path: "/api/widgets", fields: [
    // name: string→number (type change) + maxLength 100→50 (tightened)
    { name: "name", type: "number", required: true, maxLength: 50 },
    // status: enum draft/active → active only (narrowed)
    { name: "status", type: "string", enum: ["active"] },
    // size REMOVED
    // sku: new REQUIRED field
    { name: "sku", type: "string", required: true },
  ] }];
  const d = diffContracts(contractOf(BASE), contractOf(next));
  assert.ok(has(d.breaking, "type-changed"), "type change is breaking");
  assert.ok(has(d.breaking, "maxLength-lowered"), "lower maxLength is breaking");
  assert.ok(has(d.breaking, "enum-narrowed"), "removing an enum value is breaking");
  assert.ok(has(d.breaking, "field-removed"), "removed field is breaking");
  assert.ok(has(d.breaking, "field-added") && d.breaking.find((c) => c.field === "sku"), "new required field is breaking");
  assert.equal(d.summary.safe, 0, "none of these are safe");
});

test("SAFE: new optional field, widened enum, loosened rule", () => {
  const next = [{ resource: "widgets", path: "/api/widgets", fields: [
    { name: "name", type: "string", required: false, maxLength: 100 }, // required → optional (loosened)
    { name: "status", type: "string", enum: ["draft", "active", "archived"] }, // widened
    { name: "size", type: "number", max: 10 },
    { name: "color", type: "string" }, // new OPTIONAL field
  ] }];
  const d = diffContracts(contractOf(BASE), contractOf(next));
  assert.ok(has(d.safe, "now-optional"), "required→optional is safe");
  assert.ok(has(d.safe, "enum-widened"), "adding an enum value is safe");
  assert.ok(has(d.safe, "field-added"), "new optional field is safe");
  assert.equal(d.summary.breaking, 0, "no breaking changes");
});

test("resource-level: removed endpoint is breaking, added endpoint is safe", () => {
  const withExtra = [...BASE, { resource: "gadgets", path: "/api/gadgets", fields: [{ name: "label", type: "string" }] }];
  const added = diffContracts(contractOf(BASE), contractOf(withExtra));
  assert.ok(has(added.safe, "resource-added") && added.summary.breaking === 0, "added endpoint is safe");
  const removed = diffContracts(contractOf(withExtra), contractOf(BASE));
  assert.ok(has(removed.breaking, "resource-removed"), "removed endpoint is breaking");
});
