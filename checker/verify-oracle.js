#!/usr/bin/env node
// Oracle-integrity gate. Recomputes content hashes of the golden capture + conformance
// suite and compares them to the manifest written at emit-spec time. Exits non-zero (so
// conform.sh refuses to grade) if either changed — a worker cannot edit ground truth to
// make a clone "pass".
//
//   node verify-oracle.js --suite <suite.json> --golden <goldenDir> --manifest <manifest.json>

import fs from "node:fs";
import { computeOracleHashes } from "../cloner/lib/oracle.js";

function parseArgs(argv) {
  const a = { suite: null, golden: null, manifest: null };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--suite") a.suite = argv[++i];
    else if (argv[i] === "--golden") a.golden = argv[++i];
    else if (argv[i] === "--manifest") a.manifest = argv[++i];
  }
  return a;
}

const a = parseArgs(process.argv);
if (!a.suite || !a.golden || !a.manifest) {
  console.error("usage: verify-oracle.js --suite <file> --golden <dir> --manifest <file>");
  process.exit(2);
}
if (!fs.existsSync(a.manifest)) {
  console.error(`✗ oracle manifest missing (${a.manifest}). Re-run emit-spec.js to generate it.`);
  process.exit(2);
}

const m = JSON.parse(fs.readFileSync(a.manifest, "utf8"));
const cur = computeOracleHashes(a.suite, a.golden);
const okSuite = cur.suiteHash === m.suiteHash;
const okGolden = cur.goldenHash === m.goldenHash;

if (okSuite && okGolden) {
  console.log("oracle intact ✓");
  process.exit(0);
}
console.error("✗ ORACLE TAMPERED — refusing to grade against modified ground truth:");
if (!okSuite) console.error("  • conformance-suite.json changed since emit-spec");
if (!okGolden) console.error("  • golden capture changed since emit-spec");
console.error("  The clone must conform to the ORIGINAL oracle. Re-run emit-spec.js to");
console.error("  regenerate it legitimately, or restore the golden/suite — do not edit them to pass.");
process.exit(1);
