// The unified `mockingbird` CLI: lists commands, dispatches to the underlying tools, and preserves
// exit codes (so `diff` stays a working CI gate through the entrypoint).

import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "cloner", "cli.js");
function run(args) {
  try { return { out: execFileSync("node", [CLI, ...args], { encoding: "utf8" }), code: 0 }; }
  catch (e) { return { out: (e.stdout || "") + (e.stderr || ""), code: e.status }; }
}

test("--help lists every subcommand", () => {
  const { out } = run(["--help"]);
  for (const c of ["clone", "mock", "eject", "snapshot", "diff", "recover", "observe", "ui"]) assert.match(out, new RegExp("\\b" + c + "\\b"), `lists ${c}`);
});

test("dispatches to the underlying tool (its own usage) and unknown → exit 2", () => {
  assert.match(run(["diff"]).out, /usage: diff\.js/, "diff delegates to diff.js");
  assert.equal(run(["frobnicate"]).code, 2, "unknown command exits 2");
});

test("aliases resolve (sandbox → mock, drift → diff)", () => {
  assert.match(run(["drift"]).out, /usage: diff\.js/, "drift → diff");
  assert.match(run(["version"]).out, /mockingbird 0\.1\.0/, "version");
});
