// EJECT + LLM-ENRICH (for the Workflow tool — agent()/parallel()/phase() are runtime globals; the
// script itself has no fs/node API, so agents do the file work + inference). One step: eject a target
// to an editable backend, then fan out per-resource agents to infer the NON-OBSERVABLE business logic
// and fold it into an LLM-enriched LOGIC.md — the "best-guess functional scaffold", automated.
//
// Invoke (opt-in): Workflow({ scriptPath: "cloner/enrich-workflow.js", args: {
//   spec: "/abs/path/to/clone-api",           // OR a recovery flag string, e.g.
//   flags: "--schema-url https://petstore3.swagger.io/api/v3/openapi.json",
//   out: "/abs/path/to/project" } })

export const meta = {
  name: "eject-enrich",
  description: "Eject a target to an editable backend, then LLM-infer the non-observable logic into LOGIC.md",
  phases: [
    { title: "Eject", detail: "generate the editable project (validation + behavior + heuristic LOGIC.md)" },
    { title: "Infer", detail: "one agent per resource infers the non-observable business logic" },
    { title: "Write", detail: "fold the inferences into an enriched LOGIC.md" },
  ],
};

const EJECTED = { type: "object", required: ["resources"], properties: { resources: { type: "array", items: { type: "object", properties: { name: { type: "string" }, path: { type: "string" }, signals: { type: "string" } } } } } };

// args may arrive as an object OR a JSON string depending on the caller — accept both
const t = typeof args === "string" ? (() => { try { return JSON.parse(args); } catch { return {}; } })() : (args || {});
const out = t.out;
if (!out || (!t.spec && !t.flags)) throw new Error(`enrich-workflow needs args { out, and (spec | flags) }. Got: ${JSON.stringify(t).slice(0, 200)}`);
const source = t.spec ? `--spec ${t.spec}` : t.flags;

// ── Eject ────────────────────────────────────────────────────────────────────────────────────────
phase("Eject");
const ejected = await agent(
  `From the mockingbird repo root, run exactly:\n  node cloner/eject.js ${source} --out ${out}\n` +
  `Then read ${out}/clone-api/rules.json if present, else parse ${out}/routes/*.js. Return { resources: [{ name, path, signals }] } where signals is a compact one-line summary of each resource's recovered fields + behavior (transitions/foreignKey/computed/aggregate/sideEffects). Do NOT edit anything.`,
  { label: "eject", schema: EJECTED },
);

const resources = (ejected && ejected.resources) || [];
log(`ejected ${resources.length} resources → ${out}; inferring logic…`);

// ── Infer (one agent per resource, in parallel) ────────────────────────────────────────────────────
phase("Infer");
const inferences = await parallel(resources.map((r) => () =>
  agent(
    `Reverse-engineer the NON-OBSERVABLE business logic of API resource "${r.name}" (path ${r.path}). Recovered signals: ${r.signals}. In 2-4 crisp bullets, infer what create/update/delete probably do server-side that outside probing can't see (forced defaults, transition side-effects, ownership/auth scoping, external calls, cross-resource consistency). Add ONE final bullet "Confidence & gaps" naming your weakest hypotheses. Return ONLY a markdown section starting with "## ${r.name}". Every line is a hypothesis — hedge honestly.`,
    { label: `infer:${r.name}`, phase: "Infer" },
  ).then((md) => ({ name: r.name, md })),
));

// ── Write (fold the LLM inferences into LOGIC.md, preserving the heuristic content) ─────────────────
phase("Write");
const enriched = inferences.filter(Boolean).map((i) => i.md).join("\n\n");
await agent(
  `Edit ${out}/LOGIC.md: append a new section at the end titled "\n\n---\n\n# LLM-inferred logic (hypotheses)\n" followed EXACTLY by this markdown:\n\n${enriched}\n\nMake ONLY that append; leave the existing heuristic content intact.`,
  { label: "write-logic", phase: "Write" },
);

log(`eject-enrich: ${resources.length} resources → ${out}/LOGIC.md (heuristic + LLM-inferred)`);
return { out, resources: resources.map((r) => r.name), logicMd: `${out}/LOGIC.md` };
