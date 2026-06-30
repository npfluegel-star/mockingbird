// Raw Node HTTP client used by the backend-cracking probe runner. It must JSON-encode object
// bodies, pass string bodies raw (for the malformed-JSON→400 case), and JSON-decode responses
// by content-type — mirroring how the Playwright recorder parses bodies.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { request } from "../cloner/lib/httpclient.js";

let server, base;

before(async () => {
  server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      if (req.url === "/echo" && req.method === "POST") {
        // echo back the parsed body + content-type seen
        let parsed;
        try {
          parsed = JSON.parse(raw);
        } catch {
          res.writeHead(400, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ error: "invalid JSON", rawLen: raw.length }));
        }
        res.writeHead(201, { "Content-Type": "application/json; charset=utf-8" });
        return res.end(JSON.stringify({ id: 5, got: parsed }));
      }
      if (req.url === "/text") {
        res.writeHead(200, { "Content-Type": "text/plain" });
        return res.end("hello");
      }
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "nf" }));
    });
  });
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
});

after(() => server.close());

test("JSON-encodes an object body and JSON-decodes a JSON response", async () => {
  const r = await request(base, { method: "POST", path: "/echo", body: { name: "Probe", n: 2 } });
  assert.equal(r.status, 201);
  assert.equal(r.contentType, "application/json");
  assert.deepEqual(r.body, { id: 5, got: { name: "Probe", n: 2 } });
});

test("passes a STRING body raw (malformed JSON → 400)", async () => {
  const r = await request(base, { method: "POST", path: "/echo", body: "this is not json" });
  assert.equal(r.status, 400);
  assert.equal(r.body.error, "invalid JSON");
  assert.equal(r.body.rawLen, "this is not json".length);
});

test("leaves a non-JSON response body unparsed", async () => {
  const r = await request(base, { method: "GET", path: "/text" });
  assert.equal(r.status, 200);
  assert.equal(r.contentType, "text/plain");
  assert.equal(r.body, "hello");
});

test("captures non-2xx status without throwing", async () => {
  const r = await request(base, { method: "GET", path: "/missing" });
  assert.equal(r.status, 404);
  assert.deepEqual(r.body, { error: "nf" });
});
