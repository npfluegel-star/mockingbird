#!/usr/bin/env node
// VERIFIED-SCAFFOLD GENERATOR — the predict→probe→VERIFY capability. Recover the contract, PREDICT the
// hidden behavior (heuristic conventions ∪ optional LLM domain inference), then PROBE each prediction
// against a LIVE instance you control. Emit an editable backend where every hidden behavior is folded
// in as ENFORCED code if the server confirmed it, DROPPED if refuted, or left as a documented
// HYPOTHESIS if unverifiable — plus a VERIFICATION.md provenance report. Inference you can trust,
// because the source system was the judge.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ejectProject } from "./lib/codegen.js";
import { verifyCandidates, dedupeCandidates } from "./lib/verify.js";
import { heuristicPredict } from "./lib/heuristic-predictor.js";

// fold a CONFIRMED behavior into the rules.json shape the codegen enforces; return how it was handled
function foldBehavior(res, b) {
  const field = (res.fields || []).find((f) => f.name === (b.target || b.whenField));
  if (b.type === "uniqueness" && field) { field.unique = true; return { enforced: true, how: "uniqueness constraint" }; }
  if (b.type === "illegal-transition" && field && field.enum) { // synthesize a forward-only lifecycle from the enum order
    field.transitions = {}; for (let i = 0; i < field.enum.length; i++) field.transitions[field.enum[i]] = i + 1 < field.enum.length ? [field.enum[i + 1]] : [];
    return { enforced: true, how: "forward-only state machine" };
  }
  if (["ignored-input", "forced-default", "computed", "server-set"].includes(b.type) && field) {
    if (field.enum) return { enforced: false, how: "forced default on create (state enum) — see its transitions" }; // a state field stays client-mutable via guarded PUT
    field.server = field.server || "other"; return { enforced: true, how: "server-managed (excluded from client input)" };
  }
  if (b.type === "not-returned" && field) { field.writeOnly = true; return { enforced: true, how: "write-only (dropped from responses)" }; }
  if (b.type === "rejected-value") return { enforced: false, how: "hidden business cap — exists but exact limit unknown; add the check" };
  return { enforced: false, how: "documented" };
}

const key = (b) => `${b.resource}.${b.target || b.whenField}:${b.type}`;
function renderVerification(report) {
  const conf = report.filter((r) => r.verdict === "confirmed"), ref = report.filter((r) => r.verdict === "refuted"), inc = report.filter((r) => r.verdict === "inconclusive");
  const L = ["# Verification report", "", "Each predicted hidden behavior was PROBED against the live instance — the server decided its fate.", ""];
  L.push(`## ✓ VERIFIED — folded into the scaffold (${conf.length})`, "The live server confirmed these; the generated code enforces them (or documents the ones it can't auto-enforce).");
  for (const r of conf) L.push(`- **${key(r)}** — ${r.disposition.enforced ? "ENFORCED" : "documented"}: ${r.disposition.how}  \n  _evidence: ${r.evidence}_`);
  L.push("", `## ✗ REFUTED — dropped (${ref.length})`, "Predicted, but the live server contradicted them. Inference alone would have shipped these fabrications.");
  for (const r of ref) L.push(`- ~~${key(r)}~~ — _${r.evidence}_`);
  L.push("", `## ? HYPOTHESIS — unverifiable, left as TODO (${inc.length})`);
  for (const r of inc) L.push(`- ${key(r)} — _${r.evidence}_`);
  const enf = conf.filter((r) => r.disposition.enforced).length, doc = conf.length - enf;
  L.push("", `**Result: ${conf.length} verified (${enf} ENFORCED in code, ${doc} DOCUMENTED-only) · ${ref.length} fabrication(s) dropped · ${inc.length} hypotheses.**`);
  // Completeness bound (audit L8): "nothing false" ≠ "nothing missing". Only PREDICTED behaviors were
  // probed; any real behavior nobody predicted is silently absent from this scaffold.
  L.push("> ⚠ Completeness bound: nothing FALSE shipped, but this is NOT complete — only *predicted*", ">   behaviors were probed. Real behaviors that were never predicted (recall < 1) are absent, and", ">   DOCUMENTED-only items are noted, not enforced. Missing a uniqueness/guard is a real correctness gap.");
  return L.join("\n");
}

// resources: rules.json resources[]; extraCandidates: { resourceName: [predictions] } (e.g. LLM); liveBase: probeable URL
export async function verifyScaffold({ resources, extraCandidates = {}, liveBase, out, target = "verified" }) {
  const report = [];
  for (const res of resources) {
    const cands = dedupeCandidates([...heuristicPredict({ fields: res.fields }), ...(extraCandidates[res.name] || [])]);
    for (const v of await verifyCandidates(cands, res, liveBase)) {
      const disposition = v.verdict === "confirmed" ? foldBehavior(res, v) : { enforced: false, how: "—" };
      report.push({ resource: res.name, ...v, disposition });
    }
  }
  const files = ejectProject({ resources }, { target });
  files["VERIFICATION.md"] = renderVerification(report);
  if (out) { for (const [rel, c] of Object.entries(files)) { const d = path.join(out, rel); fs.mkdirSync(path.dirname(d), { recursive: true }); fs.writeFileSync(d, c); } }
  const confirmed = report.filter((r) => r.verdict === "confirmed").length, refuted = report.filter((r) => r.verdict === "refuted").length;
  return { report, files, summary: { verified: confirmed, dropped: refuted, hypotheses: report.length - confirmed - refuted } };
}

async function main() {
  const a = process.argv.slice(2);
  const get = (k) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
  const specDir = get("--spec"), liveBase = get("--verify-base"), out = get("--out"), predsFile = get("--predictions");
  if (!specDir || !liveBase || !out) { console.error("usage: verify-scaffold.js --spec <clone-api-dir> --verify-base <live-url> --out <dir> [--predictions <llm.json>]"); process.exit(2); }
  const rules = JSON.parse(fs.readFileSync(path.join(specDir, fs.existsSync(path.join(specDir, "rules.json")) ? "rules.json" : "clone-api/rules.json"), "utf8"));
  const extra = predsFile ? JSON.parse(fs.readFileSync(predsFile, "utf8")) : {};
  const { summary } = await verifyScaffold({ resources: rules.resources, extraCandidates: extra, liveBase, out });
  console.log(`verified-scaffold → ${out}  (${summary.verified} verified, ${summary.dropped} dropped, ${summary.hypotheses} hypotheses) — see ${out}/VERIFICATION.md`);
}
const isMain = process.argv[1] && (() => { try { return fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(process.argv[1]); } catch { return false; } })();
if (isMain) main().catch((e) => { console.error(e); process.exit(1); });
