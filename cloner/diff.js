#!/usr/bin/env node
// mockingbird DIFF — compare two contract snapshots (or clone-api specs) and report every change as
// BREAKING or SAFE. Exits 1 when there are breaking changes → drop it in CI to gate API drift.
//
//   node cloner/diff.js old.json new.json
//   node cloner/diff.js --old <clone-api-or-contract> --new <clone-api-or-contract> [--json]

import fs from "node:fs";
import path from "node:path";
import { diffContracts, formatDiff } from "./lib/contract.js";

function loadContract(p) {
  const stat = fs.existsSync(p) ? fs.statSync(p) : null;
  if (stat && stat.isDirectory()) { const rp = fs.existsSync(path.join(p, "rules.json")) ? path.join(p, "rules.json") : path.join(p, "clone-api", "rules.json"); return JSON.parse(fs.readFileSync(rp, "utf8")); }
  return JSON.parse(fs.readFileSync(p, "utf8")); // a contract.json snapshot OR a rules.json
}

function parse(argv) {
  const a = { old: null, new: null, json: false };
  const pos = [];
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (k === "--old") a.old = argv[++i];
    else if (k === "--new") a.new = argv[++i];
    else if (k === "--json") a.json = true;
    else pos.push(k);
  }
  if (!a.old && pos[0]) a.old = pos[0];
  if (!a.new && pos[1]) a.new = pos[1];
  return a;
}

const a = parse(process.argv);
if (!a.old || !a.new) { console.error("usage: diff.js <old> <new>   (each: a contract.json snapshot, a rules.json, or a clone-api dir)"); process.exit(2); }
const diff = diffContracts(loadContract(a.old), loadContract(a.new));
if (a.json) process.stdout.write(JSON.stringify(diff, null, 2) + "\n");
else console.log(formatDiff(diff));
process.exit(diff.summary.breaking > 0 ? 1 : 0); // CI gate: nonzero on breaking drift
