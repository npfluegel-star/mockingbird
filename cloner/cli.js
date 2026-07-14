#!/usr/bin/env node
// mockingbird — one entrypoint for the outside-in recovery toolkit. Dispatches a subcommand to the
// underlying tool (each is also runnable directly). Reuses the CLIs verbatim; adds no logic.
//
//   mockingbird <command> [args]
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// subcommand → { file, blurb }
const COMMANDS = {
  clone:    { file: "full-clone.js",  blurb: "stand up a running, branded clone (UI + reads + enforced writes)" },
  mock:     { file: "mock.js",        blurb: "instant rule-enforcing MOCK/sandbox (scenarios, latency/error injection, stateless)" },
  eject:    { file: "eject.js",       blurb: "generate an EDITABLE backend project (validation + behavior as real code + LOGIC.md)" },
  snapshot: { file: "snapshot.js",    blurb: "freeze a target's CONTRACT to a comparable JSON" },
  diff:     { file: "diff.js",        blurb: "diff two contracts → breaking-vs-safe report (CI gate; exits 1 on breaking)" },
  recover:  { file: "deep-crack.js",  blurb: "recover the write RULES from a target (schema/JS/behavior/invalid-submit)" },
  observe:  { file: "api-observe.js", blurb: "recover the READ surface (shapes, envelopes, pagination) from a live API" },
  ui:       { file: "run.js",         blurb: "clone a page's FRONTEND (structural + styled, IP-clean)" },
};
const ALIASES = { fuse: "clone", sandbox: "mock", drift: "diff", contract: "snapshot" };

function help() {
  const w = Math.max(...Object.keys(COMMANDS).map((c) => c.length));
  console.log(`mockingbird — outside-in recovery toolkit (read-only, IP-clean)

Recover a web system's contract, validation, behavior, and inferred logic from the OUTSIDE —
then run it as a clone, a mock, an editable scaffold, or a drift gate. Never a valid write,
never a login, never a line of their code.

usage: mockingbird <command> [args]

commands:`);
  for (const [name, { blurb }] of Object.entries(COMMANDS)) console.log(`  ${name.padEnd(w)}  ${blurb}`);
  console.log(`
examples:
  mockingbird mock  --schema-url https://petstore3.swagger.io/api/v3/openapi.json --port 4000
  mockingbird clone --base https://gitlab.com/api --graphql /graphql --max-resources 60 --out demo
  mockingbird eject --spec ./demo/clone-api --out ./project      # editable backend + LOGIC.md
  mockingbird snapshot --schema-url <spec> --out v1.json
  mockingbird diff v1.json v2.json                               # breaking-change CI gate

Run any command with no args for its own usage. Full capability list: docs/capabilities.md`);
}

const [, , cmdRaw, ...rest] = process.argv;
const cmd = ALIASES[cmdRaw] || cmdRaw;
if (!cmd || cmd === "help" || cmd === "--help" || cmd === "-h") { help(); process.exit(cmd ? 0 : 1); }
if (cmd === "--version" || cmd === "version") { console.log("mockingbird 0.1.0"); process.exit(0); }
const entry = COMMANDS[cmd];
if (!entry) { console.error(`unknown command: ${cmdRaw}\n`); help(); process.exit(2); }

// delegate to the underlying CLI, passing args through and preserving its exit code
const child = spawn(process.execPath, [path.join(__dirname, entry.file), ...rest], { stdio: "inherit" });
child.on("exit", (code, signal) => { if (signal) process.kill(process.pid, signal); else process.exit(code ?? 0); });
