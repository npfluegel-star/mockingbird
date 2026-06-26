// Oracle integrity: deterministic content hashes of the golden capture + conformance
// suite, written at emit-spec time and verified before grading. A cub worker once
// hand-edited the golden to make itself pass; this makes any post-hoc change to ground
// truth detectable so conform.sh can refuse to grade against a tampered oracle.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

function sha256(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

export function hashFile(p) {
  return sha256(fs.readFileSync(p));
}

// Deterministic hash over every file in a directory tree (sorted by relative path, with
// the path mixed in so renames/moves are caught too).
export function hashDir(dir) {
  const files = [];
  (function walk(d) {
    for (const name of fs.readdirSync(d).sort()) {
      const fp = path.join(d, name);
      const st = fs.statSync(fp);
      if (st.isDirectory()) walk(fp);
      else files.push(fp);
    }
  })(dir);
  const h = crypto.createHash("sha256");
  for (const f of files.sort()) {
    h.update(path.relative(dir, f));
    h.update("\0");
    h.update(fs.readFileSync(f));
  }
  return h.digest("hex");
}

export function computeOracleHashes(suitePath, goldenDir) {
  return { suiteHash: hashFile(suitePath), goldenHash: hashDir(goldenDir) };
}
