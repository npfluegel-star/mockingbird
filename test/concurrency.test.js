// FAST CAPTURE: concurrent recovery must be DETERMINISTIC — parallel runApiPlan produces byte-
// identical results (in plan order) to sequential, and dependent chains (capture + {var}) stay ordered.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { runApiPlan } from "../cloner/lib/apirunner.js";
import { mapLimit } from "../cloner/lib/pool.js";

let server, base;
const store = { n: 0 };
before(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    res.setHeader("Content-Type", "application/json");
    if (req.method === "POST") { store.n++; return res.end(JSON.stringify({ id: store.n })); }
    res.end(JSON.stringify({ path: url.pathname }));
  });
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
});
after(() => server.close());

test("mapLimit preserves result order + honors the concurrency bound", async () => {
  let inFlight = 0, peak = 0;
  const out = await mapLimit([1, 2, 3, 4, 5, 6, 7, 8], 3, async (x) => {
    inFlight++; peak = Math.max(peak, inFlight);
    await new Promise((r) => setTimeout(r, 5)); inFlight--; return x * 10;
  });
  assert.deepEqual(out, [10, 20, 30, 40, 50, 60, 70, 80], "results in input order");
  assert.ok(peak <= 3, `at most 3 in flight (saw ${peak})`);
});

test("parallel runApiPlan == sequential for an independent read plan (deterministic)", async () => {
  const plan = Array.from({ length: 12 }, (_, i) => ({ name: `r${i}:list`, method: "GET", path: `/api/r${i}` }));
  const seq = await runApiPlan(base, plan, { concurrency: 1 });
  const par = await runApiPlan(base, plan, { concurrency: 8 });
  assert.equal(JSON.stringify(par), JSON.stringify(seq), "parallel result byte-identical to sequential, in plan order");
});

test("dependent chain (capture + {var}) stays correctly ordered even at high concurrency", async () => {
  const plan = [
    { name: "x:create", method: "POST", path: "/api/x", mutates: true, body: { a: 1 }, capture: { newId: "id" } },
    { name: "x:read", method: "GET", path: "/api/x/{newId}" }, // depends on the captured id
    { name: "y:list", method: "GET", path: "/api/y" }, // independent
  ];
  const res = await runApiPlan(base, plan, { concurrency: 8 });
  assert.match(res[1].path, /\/api\/x\/\d+$/, "the {newId} was resolved from the create's captured id (chain ordered)");
  assert.equal(res[2].name, "y:list", "results stay in plan order");
});
