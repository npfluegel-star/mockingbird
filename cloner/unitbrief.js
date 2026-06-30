// Emit a BOUNDED build brief for ONE unit (shell or page). Unlike ONESHOT.md, it contains NO
// CSS (the design system is global — embedded once by the deterministic stitcher) and only this
// unit's skeleton — so even a huge site decomposes into tiny per-unit briefs no agent struggles
// with. The agent writes clone/units/<id>.js exporting the fragment contract.

import { BODY_MARKER } from "./lib/fragments.js";

export function unitBrief(unit) {
  const L = [];
  L.push(`# Build ONE unit fragment: \`${unit.id}\` (${unit.kind}${unit.route ? ` — route \`${unit.route}\`` : ""})`);
  L.push("");
  L.push("You are building a SINGLE fragment of a larger site that is assembled by a deterministic");
  L.push("stitcher. Read THIS brief alone. Write exactly one CommonJS file:");
  L.push("");
  L.push("```js");
  L.push(`module.exports = {`);
  L.push(`  id: ${JSON.stringify(unit.id)},`);
  L.push(`  kind: ${JSON.stringify(unit.kind)},`);
  if (unit.kind !== "shell") {
    L.push(`  route: ${JSON.stringify(unit.route)},`);
    L.push(`  anchor: ${unit.anchor || 0},`);
  }
  L.push(`  html: "…the fragment HTML (see skeleton below)…",`);
  if (unit.apiCalls && unit.apiCalls.length) L.push(`  api: [ { method, path, handler: (req,res,url)=>{…} } ],  // see API calls below`);
  L.push(`};`);
  L.push("```");
  L.push("");
  L.push("## Rules");
  L.push("- `html` MUST reproduce the skeleton below EXACTLY — same tags, class lists, element");
  L.push("  counts, and any `repeat ×N` counts. This is what the structural grader checks.");
  L.push("- The site CSS is GLOBAL and already embedded by the stitcher. Do NOT include any");
  L.push("  `<style>` or CSS — just use the exact class names from the skeleton (they're styled).");
  if (unit.kind === "shell") {
    L.push(`- This is the SHELL (shared header/nav/footer on every route). Include the literal`);
    L.push(`  marker \`${BODY_MARKER}\` where per-page content mounts — keep it in DOM order.`);
  } else {
    L.push("- This is ONE route's unique body. Produce just that fragment (no header/footer — the");
    L.push("  shell provides those). It mounts into the shell's BODY marker.");
  }
  L.push("- Regenerate all text as placeholder content (the site's text is not graded).");
  L.push("- `html` must be a single JS string (escape quotes); keep it valid HTML.");
  L.push("");
  L.push("## Skeleton (reproduce this structure exactly; `{{text}}`/`{{href}}` = placeholder)");
  L.push("```html");
  L.push(unit.skeleton || "");
  L.push("```");
  if (unit.apiCalls && unit.apiCalls.length) {
    L.push("");
    L.push("## API calls this unit's screen fires — provide matching handlers in `api[]`");
    L.push("(return the recovered response SHAPE with placeholder values; in-memory, reset on start)");
    for (const c of unit.apiCalls) L.push(`- ${c}`);
  }
  return L.join("\n");
}
