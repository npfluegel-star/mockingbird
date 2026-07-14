// MULTI-AGENT CAPTURE WORKFLOW (for the Workflow tool — NOT a normal node module; agent()/parallel()/
// phase() are Workflow-runtime globals). Produces a BRANDED, VERIFIED running clone by fanning out the
// independent streams in parallel: contract recovery (fast code) ‖ brand-theme (agent) ‖ demo-script
// (agent) ‖ adversarial verify (agent). Wall-clock = the slowest stream, not the sum — so the "little
// more complex" orchestration is "so much faster" in a live demo.
//
// Invoke (opt-in only): Workflow({ scriptPath: "cloner/capture-workflow.js", args: {
//   name: "GitLab", flags: "--base https://gitlab.com/api --graphql /graphql --max-resources 60",
//   out: "/Users/you/mb-scratch/demo-gl" } })

export const meta = {
  name: "capture-clone",
  description: "Capture a target into a branded, verified running clone (recover ‖ theme ‖ script ‖ verify in parallel)",
  phases: [
    { title: "Recover", detail: "run the fast full-clone capture (code)" },
    { title: "Polish", detail: "brand-theme + demo-script, in parallel" },
    { title: "Verify", detail: "adversarially confirm reads + enforcement + persistence" },
  ],
};

const RECOVER = { type: "object", required: ["resources", "dir"], properties: { resources: { type: "number" }, samplePaths: { type: "array", items: { type: "string" } }, dir: { type: "string" } } };
const THEME = { type: "object", required: ["title", "primary", "header", "accent"], properties: { title: { type: "string" }, primary: { type: "string" }, header: { type: "string" }, accent: { type: "string" } } };
const VERDICT = { type: "object", required: ["reads", "enforces", "persists"], properties: { reads: { type: "boolean" }, enforces: { type: "boolean" }, persists: { type: "boolean" }, notes: { type: "string" } } };

const t = args || {};
const name = t.name || "the target";
const out = t.out;

// ── stream 1: contract recovery + compile (fast, deterministic code, run by an agent) ──────────
phase("Recover");
const recovered = await agent(
  `Run the Mockingbird capture, then report the result. From the repo root run exactly:\n` +
  `  node cloner/full-clone.js ${t.flags} --out ${out}\n` +
  `Then read ${out}/clone-api/rules.json and return { resources: <resource count>, samplePaths: [first 6 resource .path values], dir: "${out}" }. Do NOT modify anything else.`,
  { label: "recover", schema: RECOVER },
);

// ── streams 2 + 3 in PARALLEL: brand theme + demo script ───────────────────────────────────────
phase("Polish");
const [theme, script] = await parallel([
  () => agent(
    `Design a brand-matched theme for a clone UI of ${name}. Return JSON { title, primary, header, accent } where the hex colors evoke ${name}'s PUBLIC brand palette (IP-clean cues only — no copied logos/assets). title like "${name} · clone".`,
    { label: "brand-theme", phase: "Polish", schema: THEME },
  ),
  () => agent(
    `Write a tight, rehearsable ~8-step LIVE-DEMO click script for the running clone at ${out}. Read ${out}/DEMO.md and ${out}/clone-api/rules.json first. It must showcase, in order: open + branded nav, browse real-shaped data with search/pagination, a foreign-key relationship dropdown, submitting invalid data → the target's REAL 422 validation, edit + delete, and persistence across a restart. Return polished markdown only.`,
    { label: "demo-script", phase: "Polish" },
  ),
]);

// apply the recovered theme to the UI + save the richer demo script (an agent does the small edits)
await agent(
  `In ${out}: (1) edit ui/index.html — replace the CSS :root --pri with ${theme.primary}, --acc with ${theme.accent}, the header background with ${theme.header}, and the <title>/<header><b> text with "${theme.title}". (2) Overwrite DEMO.md with this exact markdown:\n\n${script}\n\nMake ONLY those edits.`,
  { label: "apply-polish", phase: "Polish" },
);

// ── stream 4: adversarial verify (try to FALSIFY the clone works) ───────────────────────────────
phase("Verify");
const verdict = await agent(
  `Adversarially verify the clone at ${out} — try to prove each claim FALSE. Boot it: PORT=4399 node ${out}/server.js (background), wait ~2s. Then: (a) GET the first resource's path — do the rows have real recovered field shapes (not just {error})? (b) POST {} (empty) to that path — is it rejected 422 enforcing a recovered required field? (c) POST a VALID body, then GET again — did the row count grow (persisted)? Kill the server. Return { reads, enforces, persists, notes } with the honest result; default a claim to false if you can't confirm it.`,
  { label: "verify", schema: VERDICT, effort: "high" },
);

log(`capture-clone: ${recovered?.resources ?? "?"} resources · theme "${theme.title}" · verify reads=${verdict.reads} enforces=${verdict.enforces} persists=${verdict.persists}`);
return { recovered, theme, verdict, deployable: `node ${out}/server.js` };
