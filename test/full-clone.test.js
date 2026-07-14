// STEP B (full clone): the UI scaffolded from the recovered read shape + write rules — a create form
// whose inputs mirror the recovered fields/types/enums, submitting to the fused backend.

import { test } from "node:test";
import assert from "node:assert/strict";
import { scaffoldUI } from "../cloner/full-clone.js";

const RULES = { resources: [{
  name: "contacts", path: "/api/contacts", primaryKey: "id",
  fields: [
    { name: "id", type: "number", server: "pk" },
    { name: "name", type: "string", required: true },
    { name: "email", type: "string", required: true, format: "email" },
    { name: "status", type: "string", enum: ["Active", "Lead"] },
    { name: "age", type: "number", min: 18 },
    { name: "phone", type: "string", writeOnly: true, pattern: "^\\d+$" },
  ],
}] };

test("scaffoldUI generates a UI from the recovered shape + rules (form mirrors input fields)", () => {
  const { html, appjs } = scaffoldUI(RULES);
  assert.match(html, /window\.__RESOURCES__/, "resource metadata embedded for the client UI");
  const res = JSON.parse(html.match(/window\.__RESOURCES__=(\[.*?\])<\/script>/s)[1]);
  const fields = res[0].fields.map((f) => f.name);
  assert.ok(fields.includes("email") && fields.includes("status") && fields.includes("age"), "input fields present");
  assert.ok(!fields.includes("id"), "server-managed id is not an input");
  const email = res[0].fields.find((f) => f.name === "email");
  assert.equal(email.type, "email", "email format → email input type");
  assert.equal(email.required, true);
  assert.deepEqual(res[0].fields.find((f) => f.name === "status").enum, ["Active", "Lead"], "enum → select options");
  assert.equal(res[0].fields.find((f) => f.name === "phone").writeOnly, true, "write-only flag surfaced to the UI");
  assert.match(appjs, /fetch\(r\.path/, "the UI reads each resource from the fused backend");
  assert.match(appjs, /'POST'/, "create submits to the backend (which enforces the rules)");
  assert.match(appjs, /'PUT'/, "full CRUD: edit submits a PUT");
  assert.match(appjs, /data-del/, "full CRUD: rows have a delete action");
});

test("scaffoldUI renders foreign-key fields as dropdowns of the parent resource", () => {
  const rules = { resources: [
    { name: "categories", path: "/api/categories", primaryKey: "id", fields: [{ name: "id", server: "pk" }, { name: "name", type: "string" }] },
    { name: "products", path: "/api/products", primaryKey: "id", fields: [{ name: "id", server: "pk" }, { name: "title", type: "string", required: true }, { name: "categoryId", type: "number", foreignKey: { resource: "categories", field: "id" } }] },
  ] };
  const { html } = scaffoldUI(rules);
  const res = JSON.parse(html.match(/window\.__RESOURCES__=(\[.*?\])<\/script>/s)[1]);
  const products = res.find((r) => r.name === "products");
  const catField = products.fields.find((f) => f.name === "categoryId");
  assert.ok(catField.fk, "FK field carries relationship metadata");
  assert.equal(catField.fk.path, "/api/categories", "FK resolves to the parent resource's path (dropdown source)");
  assert.equal(catField.fk.label, "name", "FK dropdown labels rows by the parent's name field");
});
