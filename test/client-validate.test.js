// DEEP MODE (D1): behavioral validation prober. Unit-tests the pure intelligence — turning a client
// validation MESSAGE (or native validity flags) into a recovered rule. (Playwright driving is proven
// live against a JS-only-validation fixture separately.)

import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyMessage, recordToField, serverRulesFrom422 } from "../cloner/lib/client-validate.js";

test("classifyMessage maps validation prose → rule kind", () => {
  assert.deepEqual(classifyMessage("Name is required"), { required: true });
  assert.deepEqual(classifyMessage("This field is required."), { required: true });
  assert.equal(classifyMessage("Please enter a valid email address").format, "email");
  assert.equal(classifyMessage("Enter a valid URL").format, "url");
  assert.equal(classifyMessage("Must be at least 8 characters").minLength, 8);
  assert.equal(classifyMessage("Password must be at most 20 characters long").maxLength, 20);
  assert.equal(classifyMessage("Must be at least 18", { type: "number" }).min, 18);
  assert.equal(classifyMessage("Value must be at most 120", { type: "number" }).max, 120);
  assert.equal(classifyMessage("Must be one of the allowed values").enumHint, true);
  assert.equal(classifyMessage("Invalid format").formatHint, true);
});

test("classifyMessage distinguishes length (chars) from numeric range", () => {
  // same "at least N" phrasing — 'characters' → length; numeric field → range
  assert.equal(classifyMessage("At least 3 characters", { type: "string" }).minLength, 3);
  assert.equal(classifyMessage("At least 3", { type: "number" }).min, 3);
  assert.equal(classifyMessage("At least 3", { type: "number" }).minLength, undefined);
});

test("recordToField fuses native validity flags into a rule spec", () => {
  const f = recordToField({ name: "email", type: "string", inputType: "email", validity: { valueMissing: true, typeMismatch: true }, messages: [] });
  assert.equal(f.required, true, "valueMissing → required");
  assert.equal(f.format, "email", "typeMismatch on an email input → email format");

  const g = recordToField({ name: "age", type: "number", validity: { rangeUnderflow: true }, min: "18", messages: [] });
  assert.equal(g.min, 18, "rangeUnderflow + min attr → min rule");
});

test("serverRulesFrom422 recovers SERVER-only rules from a rejected-submit 422 body", () => {
  const resp = { status: 422, url: "/api/accounts", method: "POST", responseBody: { errors: { name: "Name is required", email: "Please enter a valid email address" } } };
  const form = serverRulesFrom422(resp, { resource: "accounts", path: "/api/accounts" });
  const by = Object.fromEntries(form.fields.map((f) => [f.name, f]));
  assert.equal(by.name.required, true, "required recovered from the 422 message");
  assert.equal(by.email.format, "email", "email format recovered from the 422 message");
  assert.equal(serverRulesFrom422({ status: 201 }), null, "a 2xx (accepted) is not a rule source");
});

test("serverRulesFrom422 parses NestJS/class-validator array-of-strings (real-framework format)", () => {
  const resp = { status: 400, url: "/products", method: "POST", responseBody: { statusCode: 400, error: "Bad Request", message: ["title should not be empty", "price must not be less than 0", "email must be an email", "name must be longer than or equal to 3 characters", "each value in images must be a URL address"] } };
  const form = serverRulesFrom422(resp, { resource: "products", path: "/products" });
  const by = Object.fromEntries(form.fields.map((f) => [f.name, f]));
  assert.equal(by.title.required, true, "'should not be empty' → required");
  assert.equal(by.price.min, 0, "'must not be less than 0' → numeric min (not length)");
  assert.equal(by.email.format, "email", "'must be an email' → email format");
  assert.equal(by.name.minLength, 3, "'longer than or equal to 3 characters' → minLength (length keyword)");
  assert.equal(by.images.format, "url", "'each value in images must be a URL' → images (not 'each') + url format");
  assert.ok(!by.each, "the class-validator 'each' prefix is not mistaken for a field");
});

test("recordToField recovers rules from custom inline-error TEXT (no HTML attrs)", () => {
  // a react-hook-form style field: no HTML constraint attributes, only rendered messages
  const f = recordToField({ name: "password", type: "string", validity: {}, messages: ["Password is required", "Must be at least 8 characters"] });
  assert.equal(f.required, true);
  assert.equal(f.minLength, 8);
});
