// The deterministic stitcher: given a stylesheet + unit fragments, it writes ONE runnable
// clone/server.js that embeds the CSS once and composes each route from the shell + its
// page/section fragments. This proves the JOIN works end-to-end without any agent: synthetic
// fragments → a booted server serving composed routes, templated routes, and a live API.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { validateFragment, BODY_MARKER } from "../cloner/lib/fragments.js";
import { stitch } from "../cloner/stitch.js";
import { getFreePort } from "../cloner/lib/target.js";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

test("validateFragment enforces the contract", () => {
  assert.deepEqual(validateFragment({ id: "a", kind: "page", route: "/", html: "<div>x</div>" }), []);
  assert.ok(validateFragment({ id: "s", kind: "shell", html: "<header></header>" }).length, "shell without BODY marker fails");
  assert.deepEqual(validateFragment({ id: "s", kind: "shell", html: "<header></header>" + BODY_MARKER }), []);
  assert.ok(validateFragment({ kind: "page", route: "/", html: "<x>" }).length, "missing id fails");
  assert.ok(validateFragment({ id: "p", kind: "page", html: "<x>x</x>" }).length, "page without route fails");
});

const get = (port, p) => new Promise((res, rej) => {
  const req = http.get(`http://localhost:${port}${p}`, (r) => { let b = ""; r.on("data", (c) => (b += c)); r.on("end", () => res({ status: r.statusCode, body: b })); });
  req.on("error", rej); req.setTimeout(3000, () => req.destroy(new Error("timeout")));
});
const waitUp = async (port) => { for (let i = 0; i < 50; i++) { try { await get(port, "/"); return true; } catch { await new Promise((r) => setTimeout(r, 100)); } } return false; };

test("stitch composes shell + per-route fragments + templated routes + api, into one server", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "stitch-"));
  await fs.mkdir(path.join(dir, "clonespec"), { recursive: true });
  await fs.mkdir(path.join(dir, "clone", "units"), { recursive: true });
  // a stylesheet (→ compiled CSS embedded once)
  await fs.writeFile(path.join(dir, "clonespec", "stylesheet.json"), JSON.stringify([{ selector: ".brand", tag: "h1", count: 3, styles: { color: "rgb(10, 20, 30)", fontWeight: "700" } }]));
  // shell + two pages (one exact, one templated) + a section + an api handler
  const unit = (name, obj) => fs.writeFile(path.join(dir, "clone", "units", name), "module.exports = " + obj + ";\n");
  await unit("shell.js", `{ id:"u-shell", kind:"shell", html:"<header class=\\"brand\\">BRAND</header>${BODY_MARKER}<footer>FOOT</footer>" }`);
  // home page is SECTIONED: a wrapper with a SECTIONS marker + two section fragments mount into it
  await unit("home.js", `{ id:"u-home", kind:"page", route:"/", anchor:0, html:"<main id=\\"home\\"><!--SECTIONS--></main>", api:[{ method:"GET", path:"/api/x", handler:(req,res)=>{ res.writeHead(200,{"Content-Type":"application/json"}); res.end(JSON.stringify({ok:true})); } }] }`);
  await unit("item.js", `{ id:"u-item", kind:"page", route:"/item/:id", anchor:0, html:"<main id=\\"item\\">ITEM</main>" }`);
  await unit("home-s0.js", `{ id:"u-home-s0", kind:"section", route:"/", anchor:0, html:"<section id=\\"home\\">HOME</section>" }`);
  await unit("home-s1.js", `{ id:"u-home-s1", kind:"section", route:"/", anchor:1, html:"<section id=\\"more\\">MORE</section>" }`);

  await stitch(dir);
  assert.ok((await fs.readFile(path.join(dir, "clone", "styles.css"), "utf8")).includes(".brand"), "CSS embedded");

  const port = await getFreePort();
  const proc = spawn("node", [path.join(dir, "clone", "server.js")], { env: { ...process.env, PORT: String(port) }, stdio: "ignore" });
  try {
    assert.ok(await waitUp(port), "server booted");
    const home = await get(port, "/");
    assert.match(home.body, /BRAND/); assert.match(home.body, /HOME/); assert.match(home.body, /MORE/); assert.match(home.body, /FOOT/); // shell + both home fragments in order
    assert.match(home.body, /\.brand/); // CSS inlined
    assert.ok(home.body.indexOf("HOME") < home.body.indexOf("MORE"), "anchor order respected");
    const item = await get(port, "/item/42");
    assert.match(item.body, /ITEM/); assert.match(item.body, /BRAND/); // templated route + shared shell
    const api = await get(port, "/api/x");
    assert.equal(api.status, 200); assert.match(api.body, /"ok":true/); // live api handler
  } finally { proc.kill("SIGKILL"); await fs.rm(dir, { recursive: true, force: true }); }
});
